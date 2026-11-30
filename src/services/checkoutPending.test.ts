import { beforeEach, describe, expect, it, vi } from "vitest"

import {
  CHECKOUT_PENDING_KEY,
  CHECKOUT_PENDING_TTL_MS,
  markCheckoutStarted,
  takeCheckoutStarted
} from "./checkoutPending"

let disk: Record<string, unknown> = {}
beforeEach(() => {
  vi.clearAllMocks()
  disk = {}
  vi.mocked(chrome.storage.local.set).mockImplementation((async (
    items: Record<string, unknown>
  ) => {
    Object.assign(disk, items)
  }) as never)
  vi.mocked(chrome.storage.local.get).mockImplementation((async (
    key: string
  ) => (key in disk ? { [key]: disk[key] } : {})) as never)
  vi.mocked(chrome.storage.local.remove).mockImplementation((async (
    key: string
  ) => {
    delete disk[key]
  }) as never)
})

describe("checkoutPending: only a checkout started here is read back", () => {
  it("accepts one return within the window after a checkout started here, then none", async () => {
    await markCheckoutStarted(1_000)
    expect(await takeCheckoutStarted(1_000 + CHECKOUT_PENDING_TTL_MS)).toBe(
      true
    )
    expect(disk[CHECKOUT_PENDING_KEY]).toBeUndefined()
    expect(await takeCheckoutStarted(2_000)).toBe(false)
  })

  it("refuses a return with no checkout started here", async () => {
    expect(await takeCheckoutStarted()).toBe(false)
    expect(chrome.storage.local.remove).not.toHaveBeenCalled()
  })

  it.each([
    ["too old", { at: 1_000 }, 1_001 + CHECKOUT_PENDING_TTL_MS],
    ["from the future", { at: 5_000 }, 1_000],
    ["not a marker", "yes", 1_000],
    ["without a time", { at: "now" }, 1_000],
    ["null", null, 1_000]
  ])("drops a marker that is %s", async (_case, stored, now) => {
    disk[CHECKOUT_PENDING_KEY] = stored
    expect(await takeCheckoutStarted(now as number)).toBe(false)
    expect(disk[CHECKOUT_PENDING_KEY]).toBeUndefined()
  })
})
