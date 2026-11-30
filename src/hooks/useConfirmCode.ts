import { useCallback, useEffect, useState } from "react"

import {
  apiConfirmItsYou,
  ApiError,
  apiSendConfirmCode,
  problemText
} from "~src/services/api"

/** What went wrong, short enough for a dialog's one status line, and whether a new code helps. */
export interface ConfirmProblem {
  text: string
  resend: boolean
}

// The server words every problem; the link to a new code shows where it offers
// one (action send_new_code), or after a send that failed for another reason
// than the per-address wait.
function sendProblem(err: unknown): ConfirmProblem {
  const throttled = err instanceof ApiError && err.code === "email_throttled"
  return {
    text: problemText(err, "Couldn't send the code."),
    resend: !throttled
  }
}

function confirmProblem(err: unknown): ConfirmProblem {
  return {
    text: problemText(err, "FlexTab is busy. Try again in a moment."),
    resend: err instanceof ApiError && err.action === "send_new_code"
  }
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
    try {
      await apiSendConfirmCode()
    } catch (err) {
      setProblem(sendProblem(err))
    } finally {
      setSending(false)
    }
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
    try {
      await apiConfirmItsYou(digits)
      return true
    } catch (err) {
      setProblem(confirmProblem(err))
      return false
    }
  }

  return {
    code,
    setCode,
    digits,
    ready: digits.length === 6,
    problem,
    setProblem,
    sending,
    send,
    confirm
  }
}
