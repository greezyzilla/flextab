import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { useAuthStore } from "~src/store/useAuthStore"
import { serverError } from "~src/test/serverError"

import { DeleteAccountDialog } from "./DeleteAccountDialog"

const { billing, exportWorkspace, sendCode, confirmCode } = vi.hoisted(() => ({
  billing: vi.fn(),
  exportWorkspace: vi.fn(),
  sendCode: vi.fn(),
  confirmCode: vi.fn()
}))
vi.mock("~src/services/api", async (orig) => ({
  ...(await orig<object>()),
  apiGetBillingStatus: billing,
  apiSendConfirmCode: sendCode,
  apiConfirmItsYou: confirmCode
}))
vi.mock("~src/services/exportWorkspace", () => ({ exportWorkspace }))

const deleteAccount = vi.fn()
const codeField = () => screen.getByLabelText("Code from the email")
beforeEach(() => {
  vi.clearAllMocks()
  window.location.hash = "#/settings/account"
  billing.mockResolvedValue({ plan: "free", active: false })
  sendCode.mockResolvedValue(undefined)
  confirmCode.mockResolvedValue(undefined)
  useAuthStore.setState({
    user: { id: "u", email: "Me@Example.com", name: "Me" } as never,
    isAuthenticated: true,
    deleteAccount
  })
})

describe("DeleteAccountDialog", () => {
  it("mails a code on open and deletes only once it checks out, keeping this device's tabs by default (one line, field, one tick)", async () => {
    const onOpenChange = vi.fn()
    deleteAccount.mockResolvedValue(undefined)
    render(<DeleteAccountDialog open onOpenChange={onOpenChange} />)
    await waitFor(() => expect(sendCode).toHaveBeenCalledOnce())
    expect(screen.getByRole("alertdialog")).toHaveAccessibleDescription(
      "Enter the code we sent to Me@Example.com to delete it for good."
    )
    const button = screen.getByRole("button", { name: "Delete account" })
    expect(button).toBeDisabled()
    expect(
      screen.getByRole("checkbox", {
        name: "Also remove tabs from this device"
      })
    ).not.toBeChecked()
    // A backup is offered only once local tabs would go.
    expect(screen.queryByRole("button", { name: "Download backup" })).toBeNull()
    fireEvent.change(codeField(), { target: { value: "48291" } })
    expect(button).toBeDisabled()
    // A pasted code with a space fills it.
    fireEvent.change(codeField(), { target: { value: "482 913" } })
    expect(codeField()).toHaveValue("482913")
    expect(button).toBeEnabled()
    fireEvent.click(button)
    await waitFor(() =>
      expect(deleteAccount).toHaveBeenCalledWith("Me@Example.com", {
        localData: "keep"
      })
    )
    expect(confirmCode).toHaveBeenCalledWith("482913")
    expect(confirmCode.mock.invocationCallOrder[0]).toBeLessThan(
      deleteAccount.mock.invocationCallOrder[0]
    )
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))
    expect(window.location.hash).toBe("#/")
  })

  it("keeps the account on a wrong code and offers a new one", async () => {
    confirmCode.mockRejectedValueOnce(
      serverError(400, "Incorrect code.", "invalid_code", {
        action: "send_new_code"
      })
    )
    render(<DeleteAccountDialog open onOpenChange={vi.fn()} />)
    fireEvent.change(codeField(), { target: { value: "111111" } })
    fireEvent.click(screen.getByRole("button", { name: "Delete account" }))
    expect(await screen.findByText("Incorrect code.")).toBeInTheDocument()
    expect(deleteAccount).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole("button", { name: "Send a new code" }))
    await waitFor(() => expect(sendCode).toHaveBeenCalledTimes(2))
  })

  it("says paid time ends, and points to Plan when a renewing subscription blocks it", async () => {
    billing.mockResolvedValue({
      plan: "pro",
      active: true,
      ends_at: "2026-12-12T00:00:00Z"
    })
    deleteAccount.mockRejectedValue(
      serverError(
        409,
        "Your subscription renews. Cancel it first, then delete your account.",
        "subscription_renewing",
        { action: "open_plan" }
      )
    )
    const onOpenChange = vi.fn()
    render(<DeleteAccountDialog open onOpenChange={onOpenChange} />)
    expect(await screen.findByRole("note")).toHaveTextContent(
      /until .* ends now\. Paid time isn't refunded\./
    )
    fireEvent.click(
      screen.getByRole("checkbox", {
        name: "Also remove tabs from this device"
      })
    )
    fireEvent.click(screen.getByRole("button", { name: "Download backup" }))
    expect(exportWorkspace).toHaveBeenCalled()
    fireEvent.change(codeField(), { target: { value: "482913" } })
    fireEvent.keyDown(codeField(), { key: "Enter" })
    expect(await screen.findByText(/Cancel it first/)).toBeInTheDocument()
    expect(deleteAccount).toHaveBeenCalledWith("Me@Example.com", {
      localData: "remove"
    })
    fireEvent.click(screen.getByRole("button", { name: "Open Plan & Usage" }))
    expect(window.location.hash).toBe("#/settings/plan")
  })

  it("asks for a new code when the confirmation ran out before the delete", async () => {
    deleteAccount.mockRejectedValue(
      serverError(403, "Confirm it's you again.", "confirm_required", {
        action: "send_new_code"
      })
    )
    render(<DeleteAccountDialog open onOpenChange={vi.fn()} />)
    fireEvent.change(codeField(), { target: { value: "482913" } })
    fireEvent.click(screen.getByRole("button", { name: "Delete account" }))
    expect(
      await screen.findByText("Confirm it's you again.")
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Send a new code" })
    ).toBeInTheDocument()
  })

  it("reports any other failure without closing", async () => {
    deleteAccount.mockRejectedValue(new Error("offline"))
    render(<DeleteAccountDialog open onOpenChange={vi.fn()} />)
    fireEvent.change(codeField(), { target: { value: "482913" } })
    fireEvent.click(screen.getByRole("button", { name: "Delete account" }))
    expect(
      await screen.findByText(/Your account was not deleted\./)
    ).toBeInTheDocument()
  })
})
