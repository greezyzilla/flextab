import { webcrypto } from "node:crypto"
import { afterEach, beforeEach, expect, it, vi } from "vitest"

import { mockedAsync } from "~src/test/chromeMocks"

let session: Record<string, any>
let local: Record<string, any>
let tabs: Map<number, string>
let nextTab: number
let oauth: typeof import("./oauthLogin")
const api = "https://api.flextabmanager.com"
const code = "c".repeat(43)
const tokens = () => ({
  access_token: "access",
  refresh_token: "refresh",
  expires_at: Date.now() / 1000 + 900
})

beforeEach(async () => {
  vi.resetModules()
  vi.clearAllMocks()
  vi.stubEnv("PLASMO_PUBLIC_API_URL", api)
  vi.stubGlobal("crypto", webcrypto)
  session = {}
  local = { workspace: "private guest work" }
  tabs = new Map()
  nextTab = 1
  mockedAsync<Record<string, unknown>, [string]>(
    chrome.storage.session.get
  ).mockImplementation(async (key) => ({
    [key as string]: structuredClone(session[key as string])
  }))
  vi.mocked(chrome.storage.session.set).mockImplementation(async (data) => {
    Object.assign(session, structuredClone(data))
  })
  mockedAsync<void, [string]>(chrome.storage.session.remove).mockImplementation(
    async (key) => {
      delete session[key as string]
    }
  )
  mockedAsync<Record<string, unknown>, [string]>(
    chrome.storage.local.get
  ).mockImplementation(async (key) => ({
    [key as string]: structuredClone(local[key as string])
  }))
  vi.mocked(chrome.storage.local.set).mockImplementation(async (data) => {
    Object.assign(local, structuredClone(data))
  })
  mockedAsync<void, [string]>(chrome.storage.local.remove).mockImplementation(
    async (key) => {
      delete local[key as string]
    }
  )
  vi.mocked(chrome.tabs.create).mockImplementation(async ({ url }: any) => {
    const id = nextTab++
    tabs.set(id, url)
    return { id } as any
  })
  vi.mocked(chrome.tabs.update).mockImplementation(
    async (id: any, update: any) => {
      tabs.set(id, update.url)
      return { id } as any
    }
  )
  vi.mocked(chrome.tabs.get).mockImplementation(async (id: any) => {
    if (!tabs.has(id)) throw new Error("Tab closed")
    return { id, url: tabs.get(id) } as any
  })
  vi.mocked(chrome.tabs.remove).mockImplementation(async (id: any) => {
    tabs.delete(id)
  })
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => ({ ok: true, json: async () => tokens() }))
  )
  oauth = await import("./oauthLogin")
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

async function attempt(provider = "google") {
  await oauth.startOAuthLogin(provider)
  const pending = structuredClone(session[oauth.OAUTH_PENDING_KEY])
  const callback = `${api}/auth/success#code=${code}&state=${pending.nonce}`
  return { pending, callback }
}

it.each(["google", "github", "gitlab", "discord"])(
  "starts %s with a private verifier and a SHA-256 challenge before navigation",
  async (provider) => {
    const { pending } = await attempt(provider)
    const url = new URL(tabs.get(pending.tabId)!)
    const digest = await webcrypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(pending.verifier)
    )
    expect(url.searchParams.get("code_challenge")).toBe(
      Buffer.from(digest).toString("base64url")
    )
    expect(url.searchParams.get("state")).toBe(pending.nonce)
    expect(url.searchParams.get("code_challenge_method")).toBe("S256")
    expect(url.toString()).not.toContain(pending.verifier)
    expect(pending.verifier).not.toBe(pending.nonce)
    expect(pending.expiresAt).toBeGreaterThan(Date.now())
    expect(
      vi.mocked(chrome.storage.session.set).mock.invocationCallOrder[0]
    ).toBeLessThan(vi.mocked(chrome.tabs.update).mock.invocationCallOrder[0])
    expect(local).toEqual({ workspace: "private guest work" })
  }
)

it("completes only the expected tab/nonce and consumes duplicate callback paths once", async () => {
  const { pending, callback } = await attempt()
  tabs.set(pending.tabId, callback)
  local.flextab_sync_hydrated = true
  const result = await Promise.all([
    oauth.completeOAuthLogin(pending.tabId, callback),
    oauth.completeOAuthLogin(pending.tabId, callback)
  ])
  expect(result).toEqual([true, false])
  expect(fetch).toHaveBeenCalledTimes(1)
  expect(JSON.parse(vi.mocked(fetch).mock.calls[0][1]!.body as string)).toEqual(
    { code, state: pending.nonce, code_verifier: pending.verifier }
  )
  expect(local.auth_tokens.access_token).toBe("access")
  expect(local.flextab_sync_hydrated).toBeUndefined()
  expect(local.flextab_fresh_login).toBe(true)
  expect(local.workspace).toBe("private guest work")
  expect(session[oauth.OAUTH_PENDING_KEY]).toBeUndefined()
  expect(tabs.has(pending.tabId)).toBe(false)
})

it("retains the attempt across a worker restart", async () => {
  const { pending, callback } = await attempt()
  tabs.set(pending.tabId, callback)
  vi.resetModules()
  oauth = await import("./oauthLogin")
  expect(await oauth.completeOAuthLogin(pending.tabId, callback)).toBe(true)
})

it.each([
  "absent",
  "expired",
  "tab",
  "nonce",
  "origin",
  "path",
  "tokens",
  "mixed",
  "duplicate",
  "navigated"
])(
  "rejects %s callback without changing credentials or workspace",
  async (mode) => {
    const { pending, callback } = await attempt()
    let target = callback,
      id = pending.tabId
    if (mode === "absent") session = {}
    if (mode === "expired")
      session[oauth.OAUTH_PENDING_KEY].expiresAt = Date.now() - 1
    if (mode === "tab") id = 999
    if (mode === "nonce")
      target = callback.replace(pending.nonce, "x".repeat(43))
    if (mode === "origin")
      target = callback.replace(api, "https://attacker.example")
    if (mode === "path")
      target = callback.replace("/auth/success", "/auth/success/extra")
    if (mode === "tokens")
      target = `${api}/auth/success#access_token=attacker&refresh_token=evil&expires_at=9999999999`
    if (mode === "mixed") target += "&access_token=attacker"
    if (mode === "duplicate") target += `&code=${code}`
    tabs.set(id, mode === "navigated" ? "https://elsewhere.example" : target)
    expect(await oauth.completeOAuthLogin(id, target)).toBe(false)
    expect(fetch).not.toHaveBeenCalled()
    expect(local).toEqual({ workspace: "private guest work" })
  }
)

it("invalidates an old login when a new one starts", async () => {
  const old = await attempt()
  const current = await attempt("github")
  expect(old.pending.nonce).not.toBe(current.pending.nonce)
  expect(await oauth.completeOAuthLogin(old.pending.tabId, old.callback)).toBe(
    false
  )
  expect(session[oauth.OAUTH_PENDING_KEY].nonce).toBe(current.pending.nonce)
  expect(fetch).not.toHaveBeenCalled()
})

it("refuses a provider it does not know before opening any tab", async () => {
  for (const provider of ["apple", "", undefined, "GOOGLE"]) {
    await expect(oauth.startOAuthLogin(provider)).rejects.toThrow(
      "Unsupported sign-in provider"
    )
  }
  expect(chrome.tabs.create).not.toHaveBeenCalled()
})

it("refuses to start over an existing session or replace a session established during login", async () => {
  const { pending, callback } = await attempt()
  tabs.set(pending.tabId, callback)
  local.auth_tokens = { access_token: "other-session" }
  await expect(oauth.startOAuthLogin("github")).rejects.toThrow("Sign out")
  expect(await oauth.completeOAuthLogin(pending.tabId, callback)).toBe(false)
  expect(local.auth_tokens).toEqual({ access_token: "other-session" })
  expect(fetch).not.toHaveBeenCalled()
})

it.each(["closed", "navigated", "signed-in"])(
  "does not install tokens if the tab is %s during exchange",
  async (mode) => {
    const { pending, callback } = await attempt()
    tabs.set(pending.tabId, callback)
    vi.mocked(fetch).mockImplementation(async () => {
      if (mode === "closed") tabs.delete(pending.tabId)
      if (mode === "navigated") tabs.set(pending.tabId, "about:blank")
      if (mode === "signed-in")
        local.auth_tokens = { access_token: "other-session" }
      return { ok: true, json: async () => tokens() } as any
    })
    const result = oauth.completeOAuthLogin(pending.tabId, callback)
    if (mode === "closed") await expect(result).rejects.toThrow("Tab closed")
    else expect(await result).toBe(false)
    expect(local.auth_tokens?.access_token).not.toBe("access")
    expect(local.workspace).toBe("private guest work")
  }
)

it.each(["network", "http", "invalid-tokens", "storage"])(
  "fails closed on %s failure and requires a new attempt",
  async (mode) => {
    const { pending, callback } = await attempt()
    tabs.set(pending.tabId, callback)
    if (mode === "network")
      vi.mocked(fetch).mockRejectedValue(new Error("offline"))
    if (mode === "http")
      vi.mocked(fetch).mockResolvedValue({ ok: false } as any)
    if (mode === "invalid-tokens")
      vi.mocked(fetch).mockResolvedValue({
        ok: true,
        json: async () => ({ ...tokens(), expires_at: "9999999999" })
      } as any)
    if (mode === "storage")
      vi.mocked(chrome.storage.local.set).mockRejectedValueOnce(
        new Error("disk unavailable")
      )
    await expect(
      oauth.completeOAuthLogin(pending.tabId, callback)
    ).rejects.toThrow()
    expect(local.auth_tokens).toBeUndefined()
    expect(session[oauth.OAUTH_PENDING_KEY]).toBeUndefined()
    expect(await oauth.completeOAuthLogin(pending.tabId, callback)).toBe(false)
  }
)

it("does not exchange when pending storage cannot be consumed", async () => {
  const { pending, callback } = await attempt()
  tabs.set(pending.tabId, callback)
  vi.mocked(chrome.storage.session.remove).mockRejectedValueOnce(
    new Error("storage unavailable")
  )
  await expect(
    oauth.completeOAuthLogin(pending.tabId, callback)
  ).rejects.toThrow()
  expect(fetch).not.toHaveBeenCalled()
  expect(local.auth_tokens).toBeUndefined()
})

it("cancels a closed login tab without canceling a different pending tab", async () => {
  const { pending } = await attempt()
  await oauth.cancelOAuthTab(pending.tabId + 1)
  expect(session[oauth.OAUTH_PENDING_KEY]).toBeDefined()
  await oauth.cancelOAuthTab(pending.tabId)
  expect(session[oauth.OAUTH_PENDING_KEY]).toBeUndefined()
})

it("starts a login from any new tab route, and only from the extension's own pages", async () => {
  oauth.registerOAuthMessages()
  const listener = vi.mocked(chrome.runtime.onMessage.addListener).mock
    .calls[0][0]
  const respond = vi.fn()
  for (const url of [
    chrome.runtime.getURL("newtab.html.evil#/signin"),
    chrome.runtime.getURL("other.html#newtab.html"),
    `${api}/newtab.html#/signin`
  ])
    expect(
      listener(
        { type: oauth.OAUTH_START, provider: "google" },
        { id: chrome.runtime.id, url },
        respond
      )
    ).toBeUndefined()
  expect(chrome.tabs.create).not.toHaveBeenCalled()
  const started = new Promise<any>((resolve) =>
    listener(
      { type: oauth.OAUTH_START, provider: "google" },
      {
        id: chrome.runtime.id,
        url: chrome.runtime.getURL("newtab.html#/signin")
      },
      resolve
    )
  )
  expect(await started).toEqual({ ok: true })
  expect(session[oauth.OAUTH_PENDING_KEY]).toBeDefined()
})

it("authenticates message senders and accepts only top-frame callback messages", async () => {
  oauth.registerOAuthMessages()
  const listener = vi.mocked(chrome.runtime.onMessage.addListener).mock
    .calls[0][0]
  const respond = vi.fn()
  const webSender = {
    id: chrome.runtime.id,
    url: `${api}/auth/success`,
    frameId: 0,
    tab: { id: 10 }
  } as any
  expect(
    listener(
      { type: oauth.OAUTH_START, provider: "google" },
      webSender,
      respond
    )
  ).toBeUndefined()
  expect(
    listener(
      { type: oauth.OAUTH_START, provider: "google" },
      { id: "other", url: chrome.runtime.getURL("newtab.html") },
      respond
    )
  ).toBeUndefined()
  expect(
    listener(
      { type: oauth.OAUTH_CALLBACK },
      { ...webSender, frameId: 1 },
      respond
    )
  ).toBeUndefined()
  expect(chrome.tabs.create).not.toHaveBeenCalled()
  const started = new Promise<any>((resolve) =>
    listener(
      { type: oauth.OAUTH_START, provider: "google" },
      { id: chrome.runtime.id, url: chrome.runtime.getURL("newtab.html") },
      resolve
    )
  )
  expect(await started).toEqual({ ok: true })
  const pending = session[oauth.OAUTH_PENDING_KEY]
  const callback = `${api}/auth/success#code=${code}&state=${pending.nonce}`
  tabs.set(pending.tabId, callback)
  const completed = new Promise<any>((resolve) =>
    listener(
      { type: oauth.OAUTH_CALLBACK, url: "https://ignored-attacker-input" },
      { ...webSender, url: callback, tab: { id: pending.tabId } },
      resolve
    )
  )
  expect(await completed).toEqual({ ok: true })
  expect(local.auth_tokens.access_token).toBe("access")
})

it("starts a new login when the previous attempt's tab is already gone", async () => {
  const old = await attempt()
  vi.mocked(chrome.tabs.remove).mockRejectedValueOnce(
    new Error("No tab with id")
  )
  const current = await attempt("github")
  expect(chrome.tabs.remove).toHaveBeenCalledWith(old.pending.tabId)
  expect(session[oauth.OAUTH_PENDING_KEY].nonce).toBe(current.pending.nonce)
})

it("refuses to start when the browser opens a tab without an id, keeping nothing pending", async () => {
  vi.mocked(chrome.tabs.create).mockResolvedValueOnce({} as any)
  await expect(oauth.startOAuthLogin("google")).rejects.toThrow(
    "Could not open sign-in tab"
  )
  expect(session[oauth.OAUTH_PENDING_KEY]).toBeUndefined()
})

it.each(["storage", "navigation"])(
  "closes the sign-in tab and forgets the attempt when %s fails while starting",
  async (mode) => {
    if (mode === "storage")
      vi.mocked(chrome.storage.session.set).mockRejectedValueOnce(
        new Error("session storage full")
      )
    if (mode === "navigation")
      vi.mocked(chrome.tabs.update).mockRejectedValueOnce(
        new Error("tab closed")
      )
    // Closing the half-open tab may fail too (the user already closed it): the start error still wins.
    vi.mocked(chrome.tabs.remove).mockRejectedValueOnce(
      new Error("No tab with id")
    )
    await expect(oauth.startOAuthLogin("google")).rejects.toThrow(
      mode === "storage" ? "session storage full" : "tab closed"
    )
    expect(session[oauth.OAUTH_PENDING_KEY]).toBeUndefined()
    expect(chrome.tabs.remove).toHaveBeenCalledWith(1)
  }
)

it("gives up on an exchange that hangs, and requires a new attempt", async () => {
  const { pending, callback } = await attempt()
  tabs.set(pending.tabId, callback)
  vi.useFakeTimers()
  try {
    vi.mocked(fetch).mockImplementation(
      ((_: string, init: RequestInit) =>
        new Promise((_, reject) => {
          init.signal!.addEventListener("abort", () =>
            reject(new DOMException("aborted", "AbortError"))
          )
        })) as never
    )
    const result = oauth.completeOAuthLogin(pending.tabId, callback)
    const settled = expect(result).rejects.toThrow("aborted")
    await vi.advanceTimersByTimeAsync(10_000)
    await settled
  } finally {
    vi.useRealTimers()
  }
  expect(local.auth_tokens).toBeUndefined()
  expect(await oauth.completeOAuthLogin(pending.tabId, callback)).toBe(false)
})

it("signs in even when the finished sign-in tab can no longer be closed", async () => {
  const { pending, callback } = await attempt()
  tabs.set(pending.tabId, callback)
  vi.mocked(chrome.tabs.remove).mockRejectedValueOnce(
    new Error("No tab with id")
  )
  expect(await oauth.completeOAuthLogin(pending.tabId, callback)).toBe(true)
  expect(local.auth_tokens.access_token).toBe("access")
})

it("answers other extension messages not at all, and refuses a start from a sender without a page", async () => {
  oauth.registerOAuthMessages()
  const listener = vi.mocked(chrome.runtime.onMessage.addListener).mock
    .calls[0][0]
  const respond = vi.fn()
  expect(
    listener(
      { type: "flextab.something.else" },
      { id: chrome.runtime.id },
      respond
    )
  ).toBeUndefined()
  expect(
    listener(undefined, { id: chrome.runtime.id }, respond)
  ).toBeUndefined()
  expect(
    listener(
      { type: oauth.OAUTH_START, provider: "google" },
      { id: chrome.runtime.id },
      respond
    )
  ).toBeUndefined()
  expect(respond).not.toHaveBeenCalled()
  expect(chrome.tabs.create).not.toHaveBeenCalled()
})

it("tells the page when a start it asked for fails", async () => {
  oauth.registerOAuthMessages()
  const listener = vi.mocked(chrome.runtime.onMessage.addListener).mock
    .calls[0][0]
  const answer = await new Promise<any>((resolve) =>
    listener(
      { type: oauth.OAUTH_START, provider: "apple" },
      { id: chrome.runtime.id, url: chrome.runtime.getURL("popup.html") },
      resolve
    )
  )
  expect(answer).toEqual({
    ok: false,
    error: "Sign-in could not finish. Start sign-in again."
  })
})

it("forgets the attempt when its tab is closed, and survives storage failing while it does", async () => {
  oauth.registerOAuthMessages()
  const onRemoved = vi.mocked(chrome.tabs.onRemoved.addListener).mock
    .calls[0][0] as (tabId: number) => void
  const { pending } = await attempt()
  onRemoved(pending.tabId)
  await vi.waitFor(() =>
    expect(session[oauth.OAUTH_PENDING_KEY]).toBeUndefined()
  )
  await attempt()
  vi.mocked(chrome.storage.session.get).mockRejectedValueOnce(
    new Error("storage unavailable")
  )
  onRemoved(999)
  await new Promise((r) => setTimeout(r, 0))
  expect(session[oauth.OAUTH_PENDING_KEY]).toBeDefined()
})

// --- Linking a provider (TASK-143): the same verifier protocol as sign-in ---

/** The API answers the bind start with a consent URL, the redeem with the outcome. */
function bindServer(
  redeem: { status: number; body?: unknown; unreachable?: boolean } = {
    status: 200,
    body: { provider: "google" }
  }
) {
  vi.mocked(fetch).mockImplementation(async (input: any) => {
    const path = new URL(String(input)).pathname
    if (path === "/api/auth/oauth/bind" && redeem.unreachable)
      throw new TypeError("Failed to fetch")
    if (path === "/api/auth/oauth/bind")
      return {
        ok: redeem.status < 400,
        status: redeem.status,
        json: async () => redeem.body ?? {}
      } as any
    if (path.endsWith("/bind"))
      return {
        ok: true,
        status: 200,
        json: async () => ({ url: "https://accounts.example/consent" })
      } as any
    return { ok: false, status: 404, json: async () => ({}) } as any
  })
}

async function linkAttempt(provider = "google") {
  local.auth_tokens = tokens()
  await oauth.startOAuthBind(provider)
  const pending = structuredClone(session[oauth.OAUTH_BIND_PENDING_KEY])
  const callback = `${api}/auth/success#bind_code=${code}&state=${pending.nonce}`
  tabs.set(pending.tabId, callback)
  return { pending, callback }
}

it("starts a link with its own verifier and S256 challenge, never in the URL", async () => {
  bindServer()
  const { pending } = await linkAttempt("github")
  const start = new URL(String(vi.mocked(fetch).mock.calls[0][0]))
  expect(start.pathname).toBe("/api/auth/github/bind")
  const digest = await webcrypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(pending.verifier)
  )
  expect(start.searchParams.get("code_challenge")).toBe(
    Buffer.from(digest).toString("base64url")
  )
  expect(start.searchParams.get("code_challenge_method")).toBe("S256")
  expect(start.searchParams.get("state")).toBe(pending.nonce)
  expect(String(vi.mocked(fetch).mock.calls[0][0])).not.toContain(
    pending.verifier
  )
  expect((vi.mocked(fetch).mock.calls[0][1] as any).headers.Authorization).toBe(
    "Bearer access"
  )
  expect(vi.mocked(chrome.tabs.update).mock.calls[0][1]).toEqual({
    url: "https://accounts.example/consent"
  })
})

it("links only on its own tab and nonce, redeems once, and reports the outcome after the server answered", async () => {
  bindServer()
  const { pending, callback } = await linkAttempt()
  expect(await oauth.completeOAuthBind(pending.tabId + 1, callback)).toBe(false)
  expect(
    await oauth.completeOAuthBind(
      pending.tabId,
      callback.replace(pending.nonce, "n".repeat(43))
    )
  ).toBe(false)
  expect(local[oauth.BIND_RESULT_KEY]).toBeUndefined()
  const result = await Promise.all([
    oauth.completeOAuthBind(pending.tabId, callback),
    oauth.completeOAuthBind(pending.tabId, callback)
  ])
  expect(result).toEqual([true, false])
  const redeems = vi
    .mocked(fetch)
    .mock.calls.filter(([u]) => String(u).endsWith("/api/auth/oauth/bind"))
  expect(redeems).toHaveLength(1)
  expect(JSON.parse(redeems[0][1]!.body as string)).toEqual({
    code,
    state: pending.nonce,
    code_verifier: pending.verifier
  })
  expect(local[oauth.BIND_RESULT_KEY]).toMatchObject({
    provider: "google",
    error: null
  })
  expect(session[oauth.OAUTH_BIND_PENDING_KEY]).toBeUndefined()
  expect(tabs.has(pending.tabId)).toBe(false)
})

it("reports a refused link with the server's own words and code, and a stand-in when it gave none", async () => {
  bindServer({
    status: 409,
    body: {
      code: "identity_taken",
      error: "That account is already linked to a different FlexTab account."
    }
  })
  let link = await linkAttempt()
  expect(await oauth.completeOAuthBind(link.pending.tabId, link.callback)).toBe(
    false
  )
  expect(local[oauth.BIND_RESULT_KEY]).toMatchObject({
    error: "identity_taken",
    message: "That account is already linked to a different FlexTab account."
  })
  bindServer({ status: 400 })
  link = await linkAttempt()
  expect(await oauth.completeOAuthBind(link.pending.tabId, link.callback)).toBe(
    false
  )
  expect(local[oauth.BIND_RESULT_KEY]).toMatchObject({
    error: "failed",
    message: "Linking failed."
  })
  bindServer({ status: 0, unreachable: true })
  link = await linkAttempt()
  expect(await oauth.completeOAuthBind(link.pending.tabId, link.callback)).toBe(
    false
  )
  expect(local[oauth.BIND_RESULT_KEY]).toMatchObject({
    error: "failed",
    message: "Can't reach FlexTab. Check your connection."
  })
})

it("ignores a success page nobody here started: no redeem, no notice (a crafted link)", async () => {
  bindServer()
  local.auth_tokens = tokens()
  tabs.set(5, `${api}/auth/success#bind_code=${code}&state=${"s".repeat(43)}`)
  expect(await oauth.completeOAuthBind(5, tabs.get(5)!)).toBe(false)
  for (const url of [
    `${api}/auth/success#bound=google`,
    `${api}/auth/success#bind_code=short&state=x`,
    `https://evil.example/auth/success#bind_code=${code}&state=${"s".repeat(43)}`
  ])
    expect(await oauth.completeOAuthBind(5, url)).toBe(false)
  expect(fetch).not.toHaveBeenCalled()
  expect(local[oauth.BIND_RESULT_KEY]).toBeUndefined()
})

it("refuses to link while signed out, for an unknown provider, or when the server gives no consent URL", async () => {
  bindServer()
  await expect(oauth.startOAuthBind("google")).rejects.toThrow(
    "Sign in before linking an account"
  )
  await expect(oauth.startOAuthBind("apple")).rejects.toThrow(
    "Unsupported provider"
  )
  local.auth_tokens = tokens()
  vi.mocked(fetch).mockResolvedValueOnce({
    ok: true,
    status: 200,
    json: async () => ({ url: "javascript:alert(1)" })
  } as any)
  await expect(oauth.startOAuthBind("google")).rejects.toThrow(
    "Could not start linking"
  )
  vi.mocked(chrome.tabs.create).mockResolvedValueOnce({} as any)
  await expect(oauth.startOAuthBind("google")).rejects.toThrow(
    "Could not open the linking tab"
  )
  vi.mocked(chrome.tabs.update).mockRejectedValueOnce(new Error("tab gone"))
  vi.mocked(chrome.tabs.remove).mockRejectedValueOnce(
    new Error("No tab with id")
  )
  await expect(oauth.startOAuthBind("google")).rejects.toThrow("tab gone")
  expect(session[oauth.OAUTH_BIND_PENDING_KEY]).toBeUndefined()
})

it("replaces an older link attempt, expires a stale one, and waits for the tab to show the callback", async () => {
  bindServer()
  const old = await linkAttempt()
  const current = await linkAttempt("github")
  expect(chrome.tabs.remove).toHaveBeenCalledWith(old.pending.tabId)
  expect(await oauth.completeOAuthBind(old.pending.tabId, old.callback)).toBe(
    false
  )
  tabs.set(current.pending.tabId, "about:blank")
  expect(
    await oauth.completeOAuthBind(current.pending.tabId, current.callback)
  ).toBe(false)
  expect(session[oauth.OAUTH_BIND_PENDING_KEY]).toBeDefined()
  session[oauth.OAUTH_BIND_PENDING_KEY].expiresAt = Date.now() - 1
  tabs.set(current.pending.tabId, current.callback)
  expect(
    await oauth.completeOAuthBind(current.pending.tabId, current.callback)
  ).toBe(false)
  expect(session[oauth.OAUTH_BIND_PENDING_KEY]).toBeUndefined()
})

it("routes link starts from extension pages and link callbacks from the top frame", async () => {
  bindServer()
  local.auth_tokens = tokens()
  oauth.registerOAuthMessages()
  const listener = vi.mocked(chrome.runtime.onMessage.addListener).mock
    .calls[0][0]
  expect(
    listener(
      { type: oauth.OAUTH_BIND_START, provider: "google" },
      { id: chrome.runtime.id, url: `${api}/auth/success` },
      vi.fn()
    )
  ).toBeUndefined()
  const started = new Promise<any>((resolve) =>
    listener(
      { type: oauth.OAUTH_BIND_START, provider: "google" },
      {
        id: chrome.runtime.id,
        url: chrome.runtime.getURL("newtab.html#/settings/account")
      },
      resolve
    )
  )
  expect(await started).toEqual({ ok: true })
  const pending = session[oauth.OAUTH_BIND_PENDING_KEY]
  const callback = `${api}/auth/success#bind_code=${code}&state=${pending.nonce}`
  tabs.set(pending.tabId, callback)
  const done = new Promise<any>((resolve) =>
    listener(
      { type: oauth.OAUTH_CALLBACK },
      {
        id: chrome.runtime.id,
        url: callback,
        frameId: 0,
        tab: { id: pending.tabId }
      } as any,
      resolve
    )
  )
  expect(await done).toEqual({ ok: true })
  expect(local[oauth.BIND_RESULT_KEY]).toMatchObject({ error: null })
  expect(local.auth_tokens.access_token).toBe("access")
  expect(oauth.isBindCallback("not a url")).toBe(false)
})

it("forgets a link attempt when its tab is closed", async () => {
  bindServer()
  oauth.registerOAuthMessages()
  const onRemoved = vi.mocked(chrome.tabs.onRemoved.addListener).mock
    .calls[0][0] as (tabId: number) => void
  const { pending } = await linkAttempt()
  onRemoved(pending.tabId + 7)
  await new Promise((r) => setTimeout(r, 0))
  expect(session[oauth.OAUTH_BIND_PENDING_KEY]).toBeDefined()
  onRemoved(pending.tabId)
  await vi.waitFor(() =>
    expect(session[oauth.OAUTH_BIND_PENDING_KEY]).toBeUndefined()
  )
})

it("links even when tabs it closes are already gone, and keeps the attempt when storage fails on a close", async () => {
  bindServer()
  oauth.registerOAuthMessages()
  const onRemoved = vi.mocked(chrome.tabs.onRemoved.addListener).mock
    .calls[0][0] as (tabId: number) => void
  await linkAttempt()
  vi.mocked(chrome.tabs.remove).mockRejectedValueOnce(
    new Error("No tab with id")
  )
  const { pending, callback } = await linkAttempt()
  vi.mocked(chrome.tabs.remove).mockRejectedValueOnce(
    new Error("No tab with id")
  )
  expect(await oauth.completeOAuthBind(pending.tabId, callback)).toBe(true)
  await linkAttempt()
  vi.mocked(chrome.storage.session.get)
    .mockRejectedValueOnce(new Error("storage unavailable"))
    .mockRejectedValueOnce(new Error("storage unavailable"))
  onRemoved(999)
  await new Promise((r) => setTimeout(r, 0))
  expect(session[oauth.OAUTH_BIND_PENDING_KEY]).toBeDefined()
})
