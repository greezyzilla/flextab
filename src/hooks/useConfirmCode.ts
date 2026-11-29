import { useCallback, useEffect, useState } from "react"
import { ApiError, apiConfirmItsYou, apiSendConfirmCode } from "~src/services/api"

/** What went wrong, short enough for a dialog's one status line, and whether a new code helps. */
export interface ConfirmProblem { text: string; resend: boolean }

function sendProblem(err: unknown): ConfirmProblem {
  if (err instanceof ApiError && err.code === "email_throttled") return { text: "A code was just sent. Check your email.", resend: false }
  return { text: "Couldn't send the code.", resend: true }
}

function confirmProblem(err: unknown): ConfirmProblem {
  if (err instanceof ApiError) {
    if (err.code === "invalid_code") return { text: "Incorrect code.", resend: true }
    if (err.code === "code_attempts") return { text: "Too many attempts.", resend: true }
  }
  return { text: "FlexTab is busy. Try again in a moment.", resend: false }
}

/**
 * The "confirm it's you" step before an action that cannot be undone. Opening
 * mails a code to the account; confirm() checks it, which lets this session
 * delete the account or unlink a sign-in for 10 minutes.
 */
export function useConfirmCode(open: boolean) {
  const [code, setCode] = useState("")
  const [problem, setProblem] = useState<ConfirmProblem | null>(null)
  const [sending, setSending] = useState(false)

  const send = useCallback(async () => {
    setSending(true)
    setProblem(null)
    try { await apiSendConfirmCode() } catch (err) { setProblem(sendProblem(err)) } finally { setSending(false) }
  }, [])

  useEffect(() => {
    if (!open) return
    setCode("")
    void send()
  }, [open, send])

  const digits = code.replace(/\D/g, "").slice(0, 6)

  /** True once this session is confirmed; otherwise the problem is set. */
  const confirm = async (): Promise<boolean> => {
    setProblem(null)
    try { await apiConfirmItsYou(digits); return true } catch (err) { setProblem(confirmProblem(err)); return false }
  }

  return { code, setCode, digits, ready: digits.length === 6, problem, setProblem, sending, send, confirm }
}
