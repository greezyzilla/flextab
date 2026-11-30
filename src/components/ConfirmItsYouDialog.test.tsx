import {
  fireEvent,
  render,
  screen,
  waitFor,
  within
} from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { ApiError } from "~src/services/api"
import { useAuthStore } from "~src/store/useAuthStore"
import { serverError } from "~src/test/serverError"

import { ConfirmItsYouDialog } from "./ConfirmItsYouDialog"

const { sendCode, confirmCode } = vi.hoisted(() => ({
  sendCode: vi.fn(),
  confirmCode: vi.fn()
}))
vi.mock("~src/services/api", async (orig) => ({
  ...(await orig<object>()),
  apiSendConfirmCode: sendCode,
  apiConfirmItsYou: confirmCode
}))

beforeEach(() => {
  vi.clearAllMocks()
  sendCode.mockResolvedValue(undefined)
  confirmCode.mockResolvedValue(undefined)
  useAuthStore.setState({
    user: { id: "u", email: "me@example.com", name: "Me" } as never,
    isAuthenticated: true
  })
})

const open = (onConfirmed = vi.fn(), onOpenChange = vi.fn()) => {
  render(
    <ConfirmItsYouDialog
      open
      onOpenChange={onOpenChange}
      action="Unlink Google"
      onConfirmed={onConfirmed}
    />
  )
  return {
    dialog: screen.getByRole("dialog"),
    field: screen.getByLabelText("Code from the email"),
    onConfirmed,
    onOpenChange
  }
}

describe("ConfirmItsYouDialog", () => {
  it("mails a code, then runs the action once it checks out", async () => {
    const { dialog, field, onConfirmed, onOpenChange } = open()
    await waitFor(() => expect(sendCode).toHaveBeenCalledOnce())
    expect(dialog).toHaveAccessibleName("Confirm it's you")
    expect(dialog).toHaveAccessibleDescription(
      "Enter the code we sent to me@example.com."
    )
    const go = within(dialog).getByRole("button", { name: "Unlink Google" })
    expect(go).toBeDisabled()
    fireEvent.change(field, { target: { value: "482913" } })
    fireEvent.click(go)
    await waitFor(() => expect(onConfirmed).toHaveBeenCalledOnce())
    expect(confirmCode).toHaveBeenCalledWith("482913")
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it.each([
    // The server words the problem; its action decides the link.
    [
      serverError(400, "Too many attempts.", "code_attempts", {
        action: "send_new_code"
      }),
      "Too many attempts.",
      true
    ],
    [
      serverError(
        503,
        "FlexTab is busy. Try again in a moment.",
        "confirm_unavailable"
      ),
      "FlexTab is busy. Try again in a moment.",
      false
    ],
    [
      new ApiError(502, "Bad Gateway"),
      "FlexTab is busy. Try again in a moment.",
      false
    ]
  ])(
    "does not run the action when the code is refused (%s)",
    async (err, text, resend) => {
      confirmCode.mockRejectedValueOnce(err)
      const { field, onConfirmed } = open()
      fireEvent.change(field, { target: { value: "482913" } })
      fireEvent.keyDown(field, { key: "Enter" })
      expect(await screen.findByText(text)).toBeInTheDocument()
      expect(onConfirmed).not.toHaveBeenCalled()
      expect(
        screen.queryByRole("button", { name: "Send a new code" }) !== null
      ).toBe(resend)
    }
  )

  it("says a code was just sent when the address is throttled, and offers a resend when sending failed", async () => {
    sendCode.mockRejectedValueOnce(
      serverError(
        429,
        "Email just sent. Ask again in 40s.",
        "email_throttled",
        { retryAfter: 40 }
      )
    )
    open()
    expect(
      await screen.findByText("Email just sent. Ask again in 40s.")
    ).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Send a new code" })).toBeNull()
  })

  it("offers a resend when the code could not be sent", async () => {
    sendCode.mockRejectedValueOnce(new Error("offline"))
    open()
    expect(
      await screen.findByText("Couldn't send the code.")
    ).toBeInTheDocument()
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
