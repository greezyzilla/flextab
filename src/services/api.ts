import { v7 as uuidv7 } from "uuid"

import { http } from "~src/utils/http"

import { noteServerResponse } from "./serverReachable"
import { clearResolutionPush, pendingResolutionPush } from "./syncPolicy"

const API_BASE_URL =
  process.env.PLASMO_PUBLIC_API_URL || "http://localhost:3000"

interface TokenData {
  access_token: string
  refresh_token: string
  expires_at: number
}

let tokenData: TokenData | null = null
let refreshPromise: Promise<TokenData | null> | null = null

// Stable per-install device id, sent as X-Client-ID so the backend can keep a
// passive registry of devices that have used the account.
const DEVICE_ID_KEY = "flextab_device_id"
let deviceId: string | null = null
let deviceIdPromise: Promise<string> | null = null

export async function getDeviceId(): Promise<string> {
  if (deviceId) return deviceId
  // Deduplicate concurrent first-run calls so a single install resolves to one
  // id (otherwise parallel requests each generate one → duplicate device rows).
  if (!deviceIdPromise) {
    deviceIdPromise = (async () => {
      try {
        const result = await chrome.storage.local.get(DEVICE_ID_KEY)
        if (
          typeof result[DEVICE_ID_KEY] === "string" &&
          result[DEVICE_ID_KEY]
        ) {
          deviceId = result[DEVICE_ID_KEY]
          return deviceId
        }
      } catch (_) {
        /* no extension context */
      }

      const id = uuidv7()
      try {
        await chrome.storage.local.set({ [DEVICE_ID_KEY]: id })
      } catch (_) {
        /* ok */
      }
      deviceId = id
      return id
    })().finally(() => {
      deviceIdPromise = null
    })
  }
  return deviceIdPromise
}

export async function loadTokens(): Promise<TokenData | null> {
  try {
    const result = await chrome.storage.local.get<{ auth_tokens?: TokenData }>(
      "auth_tokens"
    )
    tokenData = result.auth_tokens ?? null
  } catch (_) {
    tokenData = null
  }
  return tokenData
}

export async function saveTokens(tokens: TokenData): Promise<void> {
  tokenData = tokens
  try {
    await chrome.storage.local.set({ auth_tokens: tokens })
  } catch (_) {
    /* no extension context */
  }
}

/**
 * Resolves once this context's token refresh, if any, has settled and stored its
 * result. The server rotates refresh tokens strictly, so an update reload in the
 * middle of a refresh would lose the new pair and sign the user out.
 */
export function waitForTokenRefresh(): Promise<void> {
  return refreshPromise
    ? refreshPromise.then(
        () => {},
        () => {}
      )
    : Promise.resolve()
}

export async function clearTokens(): Promise<void> {
  tokenData = null
  try {
    await chrome.storage.local.remove("auth_tokens")
  } catch (_) {
    /* no extension context */
  }
}

// When auth dies without the user asking for it (401 / failed refresh), leave a
// note so the onboarding screen can say "session expired" instead of silently
// dumping the user back to the sign-in page. Explicit logout does NOT set this.
export const SESSION_EXPIRED_KEY = "flextab_session_expired"

async function flagSessionExpired(): Promise<void> {
  try {
    await chrome.storage.local.set({ [SESSION_EXPIRED_KEY]: true })
  } catch (_) {
    /* ok */
  }
}

function isTokenExpired(): boolean {
  if (!tokenData) return true
  // Refresh 60s before expiry
  return Date.now() / 1000 >= tokenData.expires_at - 60
}

// The background worker is the one context that refreshes the session. The
// server rotates refresh tokens strictly: the old token stops working the moment
// a refresh reaches it. A popup closes itself right after a save, and a new tab
// can be closed at any time; a refresh sent from either can rotate the token on
// the server and then lose the reply, leaving nothing stored that still works,
// so the next refresh anywhere is refused and the device is signed out. The
// worker outlives those pages: pages ask it and wait, it stores the new pair.
const REFRESH_MESSAGE = "flextab:refresh-tokens"
let refreshOwner = false

type RefreshReply =
  | { status: "ok"; tokens: TokenData }
  | { status: "expired" }
  | { status: "unavailable" }

function validPair(t: unknown): t is TokenData {
  const x = t as TokenData | null
  return (
    !!x &&
    typeof x.access_token === "string" &&
    !!x.access_token &&
    typeof x.refresh_token === "string" &&
    !!x.refresh_token &&
    typeof x.expires_at === "number" &&
    Number.isFinite(x.expires_at) &&
    x.expires_at > Date.now() / 1000
  )
}

/** The worker's answer to a page whose token needs refreshing. Never rejects. */
async function refreshForPage(attempted: unknown): Promise<RefreshReply> {
  await loadTokens()
  if (!tokenData?.refresh_token) return { status: "expired" }
  // Another context already rotated the pair the page holds: hand it over.
  if (tokenData.refresh_token !== attempted && !isTokenExpired())
    return { status: "ok", tokens: tokenData }
  if (!refreshPromise) {
    refreshPromise = refreshTokensHere(tokenData.refresh_token).finally(() => {
      refreshPromise = null
    })
  }
  try {
    const tokens = await refreshPromise
    return tokens ? { status: "ok", tokens } : { status: "expired" }
  } catch {
    return { status: "unavailable" }
  }
}

/** Called once by the background worker: it refreshes for every other context. */
export function serveTokenRefresh(): void {
  refreshOwner = true
  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message?.type !== REFRESH_MESSAGE || sender.id !== chrome.runtime.id)
      return
    void refreshForPage(message.attempted).then(sendResponse)
    return true // answers asynchronously
  })
}

async function askWorkerToRefresh(
  attempted: string
): Promise<RefreshReply | null> {
  try {
    const reply = await chrome.runtime.sendMessage({
      type: REFRESH_MESSAGE,
      attempted
    })
    if (reply?.status === "ok" && validPair(reply.tokens))
      return reply as RefreshReply
    if (reply?.status === "expired" || reply?.status === "unavailable")
      return reply as RefreshReply
  } catch (_) {
    /* no worker answered */
  }
  return null
}

async function refreshTokens(): Promise<TokenData | null> {
  if (!tokenData?.refresh_token) return null
  if (!refreshOwner) {
    const reply = await askWorkerToRefresh(tokenData.refresh_token)
    if (reply?.status === "ok") {
      tokenData = reply.tokens
      return reply.tokens
    }
    // The worker already marked the session expired and cleared the stored pair.
    if (reply?.status === "expired") {
      tokenData = null
      return null
    }
    if (reply?.status === "unavailable") throw new RefreshUnavailableError()
    // No worker answered (it should always be there): refresh here instead,
    // with the pair in storage, never an older copy this page held. The server
    // ends a session when a token it already rotated away from comes back.
    let stored: TokenData | undefined
    try {
      stored = (await chrome.storage.local.get("auth_tokens")).auth_tokens as
        TokenData | undefined
    } catch (_) {
      /* keep the held pair */
    }
    if (
      stored?.refresh_token &&
      stored.refresh_token !== tokenData.refresh_token
    ) {
      tokenData = stored
      if (!isTokenExpired()) return tokenData
    }
  }
  return refreshTokensHere(tokenData.refresh_token)
}

async function refreshTokensHere(
  attemptedRefreshToken: string
): Promise<TokenData | null> {
  try {
    const res = await http(`${API_BASE_URL}/api/auth/refresh`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ refresh_token: attemptedRefreshToken })
    })
    noteServerResponse(res.status)

    if (res.ok) {
      const newTokens: TokenData = await res.json()
      if (!validPair(newTokens)) throw new RefreshUnavailableError()
      await saveTokens(newTokens)
      return newTokens
    }

    if (res.status === 401) {
      // Refresh-token rotation revokes the previous token the instant any
      // context uses it. The background worker and a newtab/options page are
      // separate JS contexts that each hold their own copy of the same
      // refresh token, so both can legitimately fire this near the same
      // 15-minute boundary — the loser gets a 401 for a token that was valid
      // when it was sent, not actually expired. Before declaring the session
      // dead, check storage for a token a sibling context may have already
      // rotated in; adopt it instead of wiping a session that's still alive.
      // One short retry covers the tight window where the winner's write
      // hasn't landed in storage yet.
      for (const delayMs of [0, 250]) {
        if (delayMs) await new Promise((r) => setTimeout(r, delayMs))
        // A storage read error cannot prove no sibling rotated the token.
        // Preserve the cached session and let the caller retry instead of logout.
        const stored = await chrome.storage.local.get("auth_tokens")
        const latest = stored.auth_tokens as TokenData | undefined
        if (
          latest &&
          latest.refresh_token !== attemptedRefreshToken &&
          latest.access_token &&
          latest.expires_at > Date.now() / 1000
        ) {
          tokenData = latest
          return latest
        }
      }
      await flagSessionExpired()
      await clearTokens()
      return null
    }

    // Do not turn a refresh outage into an anonymous protected request. Only
    // an explicit 401 above expires the session; other failures are retryable.
    throw new RefreshUnavailableError()
  } catch (error) {
    if (error instanceof RefreshUnavailableError) throw error
    throw new RefreshUnavailableError()
  }
}

async function getValidToken(): Promise<string | null> {
  if (!tokenData) {
    await loadTokens()
  }
  if (!tokenData) return null

  if (!isTokenExpired()) {
    return tokenData.access_token
  }

  // Deduplicate concurrent refresh calls
  if (!refreshPromise) {
    refreshPromise = refreshTokens().finally(() => {
      refreshPromise = null
    })
  }

  const refreshed = await refreshPromise
  if (!refreshed) throw new ApiError(401, "Session expired")
  return refreshed.access_token
}

export async function apiFetch<T = unknown>(
  path: string,
  options: RequestInit = {}
): Promise<T> {
  const token = await getValidToken()

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "X-Client-ID": await getDeviceId(),
    ...(options.headers as Record<string, string>)
  }

  if (token) {
    headers["Authorization"] = `Bearer ${token}`
  }

  const res = await http(`${API_BASE_URL}${path}`, {
    ...options,
    headers
  })
  noteServerResponse(res.status)

  if (res.status === 401) {
    // Token invalid — clear and let the UI handle re-auth
    await flagSessionExpired()
    await clearTokens()
    throw new ApiError(401, "Unauthorized")
  }

  if (!res.ok) throw await errorFrom(res)

  return res.json()
}

/**
 * A failed request. The server words every message a person reads (TASK-155):
 * `message` is its sentence when `fromServer`, shown as is; `code` is for
 * behaviour only, never for wording; `action` is a follow-up the UI may offer.
 */
export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    /** The server's machine-readable reason (e.g. "invalid_code"), when it gives one. */
    public code?: string,
    /** Seconds the server asks to wait before trying again (429). */
    public retryAfter?: number,
    /** A follow-up the server offers: "finish_signup", "send_new_code", "open_plan", "sign_in", "update". */
    public action?: string,
    /** True when message is the server's own sentence, not a stand-in. */
    public fromServer = false
  ) {
    super(message)
    this.name = "ApiError"
  }
}

/** The ApiError a failed answer carries, with the server's own words when it gave any. */
export async function errorFrom(res: Response): Promise<ApiError> {
  const data: unknown = await res.json().catch(() => null)
  const body = (data && typeof data === "object" ? data : {}) as Record<
    string,
    unknown
  >
  const text = typeof body.error === "string" ? body.error.trim() : ""
  const retry = Number(body.retry_after ?? res.headers?.get?.("Retry-After"))
  return new ApiError(
    res.status,
    text || res.statusText,
    typeof body.code === "string" ? body.code : undefined,
    Number.isFinite(retry) && retry > 0 ? retry : undefined,
    typeof body.action === "string" ? body.action : undefined,
    text !== ""
  )
}

/** The sentence to show for a failed request: the server's own when it gave
 *  one, "can't reach" when no answer came, else the caller's fallback. */
export function problemText(err: unknown, fallback: string): string {
  if (err instanceof ApiError && err.fromServer) return err.message
  if (err instanceof TypeError)
    return "Can't reach FlexTab. Check your connection."
  return fallback
}

/** Refresh failed without proving the saved session invalid. */
export class RefreshUnavailableError extends ApiError {
  readonly retryable = true
  constructor() {
    super(503, "Could not refresh your session. Please try again.")
    this.name = "RefreshUnavailableError"
  }
}

export function getAuthUrl(): string {
  return `${API_BASE_URL}/api/auth/google`
}

/** OAuth sign-in URL for a provider (open in a tab). */
export function getOAuthUrl(provider: string): string {
  return `${API_BASE_URL}/api/auth/${provider}`
}

/** The OAuth providers the server actually has configured — so the UI only
 *  offers sign-in/link options that work. Public (no auth). */
export async function apiGetAuthProviders(): Promise<string[]> {
  const res = await apiFetch<{ providers: string[] }>("/api/auth/providers")
  return res.providers ?? []
}

/** Every way to sign in that works right now: OAuth providers, and whether email sign-up is on. */
export async function apiGetSignInOptions(): Promise<{
  providers: string[]
  emailSignup: boolean
}> {
  const res = await apiFetch<{ providers?: string[]; email_signup?: boolean }>(
    "/api/auth/providers"
  )
  return {
    providers: res.providers ?? [],
    emailSignup: res.email_signup === true
  }
}

/** POST to a public auth endpoint; failures keep the server's code and wait time. */
async function publicAuthPost<T>(path: string, body: unknown): Promise<T> {
  const res = await http(`${API_BASE_URL}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body)
  })
  if (!res.ok) throw await errorFrom(res)
  return (await res.json().catch(() => ({}))) as T
}

/** Email sign-up: the account waits for the link sent to the address. */
export function apiRegister(
  email: string,
  password: string
): Promise<{ status: string }> {
  return publicAuthPost("/api/auth/register", { email, password })
}

/** Finishes an email sign-up with the code from its email and the password it
 *  was made with (a stranger's sign-up with the same address cannot be finished
 *  with this one's password). Answers with tokens: it signs in. */
export function apiVerifySignupCode(
  email: string,
  password: string,
  code: string
): Promise<TokenData> {
  return publicAuthPost("/api/auth/verification/code", {
    email,
    password,
    code
  })
}

/** A new code for an email sign-up still waiting for one, finished with this
 *  password (never a resend of whichever attempt is newest: it may be a
 *  stranger's). An address with no waiting sign-up gets nothing. */
export function apiResendVerification(
  email: string,
  password: string
): Promise<{ status: string }> {
  return publicAuthPost("/api/auth/verification/resend", { email, password })
}

/** A password reset link (or, for a sign-up still waiting, a note that it is unfinished). */
export function apiForgotPassword(email: string): Promise<{ status: string }> {
  return publicAuthPost("/api/auth/password/forgot", { email })
}

export type SyncPushResult =
  | { status: "ok"; revision: number }
  | { status: "conflict"; revision: number; spaces: unknown[] }
  | {
      status: "limit"
      message: string
      limit?: string
      cap?: number
      got?: number
    }
  | { status: "paused" }
  | { status: "error" }

/**
 * Push the full structured snapshot with optimistic concurrency. The server
 * applies it only if base_revision matches its current revision; otherwise it
 * returns 409 with the up-to-date revision so the caller can reconcile + retry.
 */
export async function pushSync(
  spaces: unknown[],
  baseRevision: number | null,
  canPush?: () => Promise<boolean>
): Promise<SyncPushResult> {
  let res: Response
  let resolutionMark: number | null = null
  try {
    const token = await getValidToken()
    if (!token) return { status: "error" }
    resolutionMark = await pendingResolutionPush()
    const body = JSON.stringify(
      resolutionMark === null
        ? { spaces, base_revision: baseRevision }
        : { spaces, base_revision: baseRevision, resolution: true }
    )
    // Match the API's transport ceiling (internal/plan.MaxSyncBodyBytes).
    // An early server rejection can reset an in-flight upload before fetch
    // receives the 413. Count UTF-8 bytes, including the JSON envelope.
    if (new TextEncoder().encode(body).byteLength > 8 * 1024 * 1024) {
      return {
        status: "limit",
        message: "Sync payload is too large. Reduce it to 8 MiB or less."
      }
    }
    const deviceId = await getDeviceId()
    // Recheck after token refresh/device lookup: the user may have paused sync
    // while those awaited operations were in flight.
    if (canPush && !(await canPush())) return { status: "paused" }
    res = await http(`${API_BASE_URL}/api/sync`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        "X-Client-ID": deviceId,
        Authorization: `Bearer ${token}`
      },
      body
    })
  } catch (_) {
    return { status: "error" }
  }
  noteServerResponse(res.status)

  // This version is below the server's minimum: http() recorded it,
  // and the push waits for the update with its pending flag kept.
  if (res.status === 426) return { status: "paused" }

  if (res.status === 409) {
    const body = (await res.json().catch(() => ({}))) ?? {}
    return {
      status: "conflict",
      revision:
        typeof body.revision === "number" ? body.revision : (baseRevision ?? 0),
      spaces: Array.isArray(body.spaces) ? body.spaces : []
    }
  }
  if (res.status === 413) {
    // Transport/ingress limits are terminal for this payload, just like plan
    // limits. Proxies may return HTML instead of the API's structured JSON.
    const body = (await res.json().catch(() => ({}))) ?? {}
    return {
      status: "limit",
      message:
        typeof body.error === "string" && body.error.trim()
          ? body.error
          : "Sync payload is too large for the server. Reduce the workspace size and try again."
    }
  }
  if (res.status === 403) {
    // Plan limit hit — the push can't land until the user prunes or upgrades.
    const body = (await res.json().catch(() => ({}))) ?? {}
    if (body.code === "plan_limit_exceeded") {
      return {
        status: "limit",
        message:
          typeof body.error === "string" ? body.error : "Plan limit reached",
        // Which cap and by how much, so the UI can say exactly what to remove.
        limit: typeof body.limit === "string" ? body.limit : undefined,
        cap: typeof body.cap === "number" ? body.cap : undefined,
        got: typeof body.got === "number" ? body.got : undefined
      }
    }
    return { status: "error" }
  }
  if (!res.ok) return { status: "error" }

  if (resolutionMark !== null) await clearResolutionPush(resolutionMark)
  const body = (await res.json().catch(() => ({}))) ?? {}
  return {
    status: "ok",
    revision:
      typeof body.revision === "number"
        ? body.revision
        : (baseRevision ?? 0) + 1
  }
}

/** Fetch the server's current sync revision (lightweight — no data payload). */
export async function fetchSyncRevision(): Promise<number | null> {
  try {
    const data = await apiFetch<{ revision: number }>("/api/sync/revision")
    return typeof data.revision === "number" ? data.revision : null
  } catch (_) {
    return null
  }
}

export async function apiLogin(
  email: string,
  password: string
): Promise<TokenData> {
  const res = await http(`${API_BASE_URL}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password })
  })
  if (!res.ok) throw await errorFrom(res)
  return res.json()
}

/**
 * Best-effort server-side revocation of the refresh token on logout, so a
 * leaked copy stops working immediately instead of living out its 7 days.
 */
export async function apiLogout(): Promise<void> {
  const tokens = tokenData ?? (await loadTokens())
  if (!tokens?.refresh_token) return
  try {
    await http(`${API_BASE_URL}/api/auth/logout`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ refresh_token: tokens.refresh_token })
    })
  } catch (_) {
    /* offline — the token still expires on its own */
  }
}

/**
 * Delete the signed-in account and its cloud data. The server checks
 * the typed email too. 409 means a renewing subscription must be cancelled first.
 */
/**
 * Mails the account a 6-digit code that confirms it's the person. Deleting the
 * account and unlinking a sign-in method answer 403 confirm_required until
 * the session confirms with it (apiConfirmItsYou).
 */
export async function apiSendConfirmCode(): Promise<void> {
  await apiFetch("/api/me/confirm/code", { method: "POST" })
}

/** Confirms this session with the mailed code, for 10 minutes. */
export async function apiConfirmItsYou(code: string): Promise<void> {
  await apiFetch("/api/me/confirm", {
    method: "POST",
    body: JSON.stringify({ code })
  })
}

export async function apiDeleteAccount(email: string): Promise<void> {
  await apiFetch("/api/me", {
    method: "DELETE",
    body: JSON.stringify({ email })
  })
}

export async function apiChangePassword(
  currentPassword: string,
  newPassword: string
): Promise<void> {
  await apiFetch("/api/auth/password", {
    method: "PUT",
    body: JSON.stringify({
      current_password: currentPassword,
      new_password: newPassword
    })
  })
}

export interface LinkedIdentity {
  provider: string
  email: string
  linked_at: string
}

/** Update editable profile fields (currently just the display name). */
export async function apiUpdateProfile(name: string): Promise<void> {
  await apiFetch("/api/me", { method: "PATCH", body: JSON.stringify({ name }) })
}

/** List the account's linked sign-in providers + whether a password is set. */
export async function apiListIdentities(): Promise<{
  identities: LinkedIdentity[]
  has_password: boolean
}> {
  return apiFetch<{ identities: LinkedIdentity[]; has_password: boolean }>(
    "/api/me/identities"
  )
}

/** Unlink a provider. Throws ApiError 409 (code "last_login_method") if it's the
 *  account's only remaining sign-in method. */
export async function apiUnbindIdentity(provider: string): Promise<void> {
  await apiFetch(`/api/me/identities/${provider}`, { method: "DELETE" })
}

export interface PlanLimits {
  max_tabs_total: number
  max_tree_bytes: number
  max_snapshots: number
}

export interface PlanUsage {
  total_tabs: number
  tree_bytes: number
  snapshots: number
}

export interface PlanStatus {
  plan: string
  limits: PlanLimits
  /** Every tier's limits, so the plan cards compare them whichever plan the user is on. */
  free_limits?: PlanLimits
  plus_limits?: PlanLimits
  /** The current plan was granted by an admin, not bought; granted_until is null when it has no end date. */
  granted?: boolean
  granted_until?: string | null
  pro_limits?: PlanLimits
  usage: PlanUsage
}

/** Fetch the account's plan, its limits, and current usage (for the Plan & Usage UI). */
export async function apiGetPlan(): Promise<PlanStatus> {
  return apiFetch<PlanStatus>("/api/plan")
}

/**
 * Get a checkout URL for upgrading to the given plan ("plus" or "pro",
 * defaults to "pro" for back-compat). Throws ApiError 503 when billing isn't
 * configured or billing state cannot be read, and 409 when already subscribed.
 */
export async function apiGetCheckoutUrl(
  plan: "plus" | "pro" = "pro"
): Promise<string> {
  const data = await apiFetch<{ url: string }>("/api/billing/checkout", {
    method: "POST",
    body: JSON.stringify({ plan })
  })
  return data.url
}

export interface BillingStatus {
  plan: string
  active: boolean
  status?: string // active, on_trial, cancelled, …
  provider?: string // "lemonsqueezy" | "ipaymu"
  card_brand?: string
  card_last_four?: string
  renews_at?: string | null
  ends_at?: string | null
  portal_url?: string // provider's customer portal (manage/cancel); empty for iPaymu
  checkout_available?: boolean // a payment gateway is configured on the server; absent on older servers
}

/** Subscription details for the Plan & Usage billing card. */
export async function apiGetBillingStatus(): Promise<BillingStatus> {
  return apiFetch<BillingStatus>("/api/billing/status")
}

export interface Transaction {
  id: string
  provider: string
  provider_id: string
  plan: string
  type: string // created | updated | cancelled
  status: string
  amount_idr: number // 0 when the provider didn't report a reliable figure
  created_at: string
}

/** The current user's own billing history, newest first (append-only ledger —
 * survives renewals, unlike BillingStatus which is just the current state). */
export async function apiGetTransactions(): Promise<Transaction[]> {
  const data = await apiFetch<{ transactions: Transaction[] }>(
    "/api/billing/transactions"
  )
  return data.transactions ?? []
}

export async function apiGetSettings(): Promise<Record<string, unknown>> {
  return apiFetch<Record<string, unknown>>("/api/settings")
}

export async function apiPutSettings(
  settings: Record<string, unknown>
): Promise<void> {
  await apiFetch("/api/settings", {
    method: "PUT",
    body: JSON.stringify(settings)
  })
}

export { API_BASE_URL }
export type { TokenData }
