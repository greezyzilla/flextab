// A checkout this extension started (TASK-148, pentest 2026-11-29 finding 19).
// The provider sends the payer back to the API's /billing/success or
// /billing/cancel page, and any page can link there too: the background worker
// only reads such a return while this marker says the user started a checkout
// here recently. Even then the return is not proof of payment; the plan only
// counts once GET /api/plan shows it (Settings > Plan polls for that).

export const CHECKOUT_PENDING_KEY = "flextab_checkout_pending"
/** How long after "Upgrade" a return page is accepted (a payment page left open a while). */
export const CHECKOUT_PENDING_TTL_MS = 2 * 60 * 60 * 1000

/** Records that the user just opened a checkout from this extension. */
export async function markCheckoutStarted(now = Date.now()): Promise<void> {
  await chrome.storage.local.set({ [CHECKOUT_PENDING_KEY]: { at: now } })
}

/**
 * Uses up the marker: true when a checkout was started here within the TTL.
 * A return without one (a link from anywhere else) answers false.
 */
export async function takeCheckoutStarted(now = Date.now()): Promise<boolean> {
  const stored = (await chrome.storage.local.get(CHECKOUT_PENDING_KEY))[
    CHECKOUT_PENDING_KEY
  ]
  if (stored === undefined) return false
  await chrome.storage.local.remove(CHECKOUT_PENDING_KEY)
  const at =
    stored && typeof stored === "object"
      ? (stored as { at?: unknown }).at
      : undefined
  return (
    typeof at === "number" && at <= now && now - at <= CHECKOUT_PENDING_TTL_MS
  )
}
