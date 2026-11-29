import { beforeEach, describe, expect, it, vi } from "vitest"
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { ConfirmItsYouDialog } from "./ConfirmItsYouDialog"
import { useAuthStore } from "~src/store/useAuthStore"
import { ApiError } from "~src/services/api"

const { sendCode, confirmCode } = vi.hoisted(() => ({ sendCode: vi.fn(), confirmCode: vi.fn() }))
vi.mock("~src/services/api", async (orig) => ({ ...(await orig<object>()), apiSendConfirmCode: sendCode, apiConfirmItsYou: confirmCode }))

beforeEach(() => {
  vi.clearAllMocks()
  sendCode.mockResolvedValue(undefined)
  confirmCode.mockResolvedValue(undefined)
  useAuthStore.setState({ user: { id: "u", email: "me@example.com", name: "Me" } as never, isAuthenticated: true })
})

const open = (onConfirmed = vi.fn(), onOpenChange = vi.fn()) => {
  render(<ConfirmItsYouDialog open onOpenChange={onOpenChange} action="Unlink Google" onConfirmed={onConfirmed} />)
  return { dialog: screen.getByRole("dialog"), field: screen.getByLabelText("Code from the email"), onConfirmed, onOpenChange }
}

describe("ConfirmItsYouDialog", () => {
  it("mails a code, then runs the action once it checks out", async () => {
    const { dialog, field, onConfirmed, onOpenChange } = open()
    await waitFor(() => expect(sendCode).toHaveBeenCalledOnce())
    expect(dialog).toHaveAccessibleName("Confirm it's you")
    expect(dialog).toHaveAccessibleDescription("Enter the code we sent to me@example.com.")
    const go = within(dialog).getByRole("button", { name: "Unlink Google" })
    expect(go).toBeDisabled()
    fireEvent.change(field, { target: { value: "482913" } })
    fireEvent.click(go)
    await waitFor(() => expect(onConfirmed).toHaveBeenCalledOnce())
    expect(confirmCode).toHaveBeenCalledWith("482913")
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it.each([
    [new ApiError(400, "x", "code_attempts"), "Too many attempts.", true],
    [new ApiError(503, "x", "confirm_unavailable"), "FlexTab is busy. Try again in a moment.", false],
  ])("does not run the action when the code is refused (%s)", async (err, text, resend) => {
    confirmCode.mockRejectedValueOnce(err)
    const { field, onConfirmed } = open()
    fireEvent.change(field, { target: { value: "482913" } })
    fireEvent.keyDown(field, { key: "Enter" })
    expect(await screen.findByText(text)).toBeInTheDocument()
    expect(onConfirmed).not.toHaveBeenCalled()
    expect(screen.queryByRole("button", { name: "Send a new code" }) !== null).toBe(resend)
  })

  it("says a code was just sent when the address is throttled, and offers a resend when sending failed", async () => {
    sendCode.mockRejectedValueOnce(new ApiError(429, "slow", "email_throttled", 40))
    open()
    expect(await screen.findByText("A code was just sent. Check your email.")).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Send a new code" })).toBeNull()
  })

  it("offers a resend when the code could not be sent", async () => {
    sendCode.mockRejectedValueOnce(new Error("offline"))
    open()
    expect(await screen.findByText("Couldn't send the code.")).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "Send a new code" }))
    await waitFor(() => expect(sendCode).toHaveBeenCalledTimes(2))
  })

  it("closes on Cancel without running the action", async () => {
    const { dialog, onConfirmed, onOpenChange } = open()
    await waitFor(() => expect(sendCode).toHaveBeenCalledOnce())
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }))
    expect(onOpenChange).toHaveBeenCalledWith(false)
    expect(onConfirmed).not.toHaveBeenCalled()
  })
})
