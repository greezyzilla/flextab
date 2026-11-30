import { renderHook, waitFor } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { useAuthStore } from "~src/store/useAuthStore"
import { useSyncStore } from "~src/store/useSyncStore"

import { useBackgroundNotices } from "./useBackgroundNotices"

const { toastError } = vi.hoisted(() => ({ toastError: vi.fn() }))
vi.mock("sonner", () => ({
  toast: Object.assign(vi.fn(), { error: toastError, success: vi.fn() })
}))
vi.mock("~src/store/usePlanStore", () => ({
  usePlanStore: { getState: () => ({ load: vi.fn(async () => {}) }) }
}))

const notice = {
  message: "total tab limit reached (190/150) on the free plan",
  at: 1,
  limit: "max_tabs_total",
  cap: 150,
  got: 190
}
type Listener = (
  changes: Record<string, chrome.storage.StorageChange>,
  area: string
) => void
const listener = (): Listener =>
  vi
    .mocked(chrome.storage.onChanged.addListener)
    .mock.calls.at(-1)![0] as unknown as Listener

beforeEach(() => {
  vi.clearAllMocks()
  useAuthStore.setState({ isAuthenticated: true })
  useSyncStore.setState({ limit: null, status: "online" })
})

describe("useBackgroundNotices: plan limit", () => {
  it("restores a stored limit as a lasting state without toasting again or deleting it", async () => {
    vi.mocked(chrome.storage.local.get).mockResolvedValueOnce({
      flextab_limit_notice: notice
    } as never)
    renderHook(() => useBackgroundNotices())
    await waitFor(() => expect(useSyncStore.getState().limit).toEqual(notice))
    expect(toastError).not.toHaveBeenCalled()
    expect(chrome.storage.local.remove).not.toHaveBeenCalledWith(
      "flextab_limit_notice"
    )
  })

  it("toasts once when sync becomes paused and clears when a push lands", async () => {
    vi.mocked(chrome.storage.local.get).mockResolvedValueOnce({} as never)
    renderHook(() => useBackgroundNotices())
    await waitFor(() =>
      expect(chrome.storage.onChanged.addListener).toHaveBeenCalled()
    )
    listener()({ flextab_limit_notice: { newValue: notice } }, "local")
    expect(useSyncStore.getState().limit).toEqual(notice)
    expect(toastError).toHaveBeenCalledTimes(1)
    expect(toastError).toHaveBeenCalledWith(
      "Sync paused",
      expect.objectContaining({
        description:
          "190 of 150 tabs. Remove 40 to sync again, or upgrade. Your tabs are still saved on this device.",
        action: expect.objectContaining({ label: "See plan" })
      })
    )
    // Repeated rejections while paused stay quiet.
    listener()(
      { flextab_limit_notice: { newValue: { ...notice, at: 2 } } },
      "local"
    )
    expect(toastError).toHaveBeenCalledTimes(1)
    listener()({ flextab_limit_notice: { oldValue: notice } }, "local")
    expect(useSyncStore.getState().limit).toBeNull()
  })
})

describe("useBackgroundNotices: upload state", () => {
  it("shows Sync error only for a failed upload, never for one that is only pending", async () => {
    vi.mocked(chrome.storage.local.get).mockResolvedValueOnce({
      flextab_push_pending: true
    } as never)
    renderHook(() => useBackgroundNotices())
    await waitFor(() =>
      expect(chrome.storage.onChanged.addListener).toHaveBeenCalled()
    )
    listener()({ flextab_push_pending: { newValue: true } }, "local")
    expect(useSyncStore.getState().status).toBe("online")
    listener()({ flextab_push_failed: { newValue: true } }, "local")
    expect(useSyncStore.getState().status).toBe("error")
    listener()({ flextab_push_failed: { oldValue: true } }, "local")
    expect(useSyncStore.getState().status).toBe("online")
  })

  it("restores a stored failure on open", async () => {
    vi.mocked(chrome.storage.local.get).mockResolvedValueOnce({
      flextab_push_failed: true
    } as never)
    renderHook(() => useBackgroundNotices())
    await waitFor(() => expect(useSyncStore.getState().status).toBe("error"))
  })
})

describe("useBackgroundNotices: session expired", () => {
  it("toasts on the workspace, but not over the sign-in dialog that already says it", async () => {
    vi.mocked(chrome.storage.local.get).mockResolvedValueOnce({} as never)
    renderHook(() => useBackgroundNotices())
    await waitFor(() =>
      expect(chrome.storage.onChanged.addListener).toHaveBeenCalled()
    )
    window.history.replaceState(null, "", "#/signin")
    listener()({ flextab_session_expired: { newValue: true } }, "local")
    expect(toastError).not.toHaveBeenCalled()
    expect(chrome.storage.local.remove).not.toHaveBeenCalledWith(
      "flextab_session_expired"
    )
    window.history.replaceState(null, "", "#/")
    listener()({ flextab_session_expired: { newValue: true } }, "local")
    expect(toastError).toHaveBeenCalledWith(
      "Your session expired",
      expect.anything()
    )
  })
})

describe("useBackgroundNotices: a checkout coming back", () => {
  it("says the payment is being checked, never that it was received", async () => {
    const { toast } = await import("sonner")
    vi.mocked(chrome.storage.local.get).mockResolvedValueOnce({
      flextab_billing_result: { outcome: "success", at: 1 }
    } as never)
    renderHook(() => useBackgroundNotices())
    await waitFor(() =>
      expect(toast).toHaveBeenCalledWith("Checking your payment…", {
        id: "billing-result",
        description: "Your plan updates once the payment is confirmed."
      })
    )
    expect(toast.success).not.toHaveBeenCalled()
    expect(chrome.storage.local.remove).toHaveBeenCalledWith(
      "flextab_billing_result"
    )
  })

  it("says a cancelled checkout was cancelled", async () => {
    const { toast } = await import("sonner")
    vi.mocked(chrome.storage.local.get).mockResolvedValueOnce({
      flextab_billing_result: { outcome: "cancel", at: 1 }
    } as never)
    renderHook(() => useBackgroundNotices())
    await waitFor(() =>
      expect(toast).toHaveBeenCalledWith("Checkout cancelled")
    )
  })
})
