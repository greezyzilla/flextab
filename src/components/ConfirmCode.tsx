import { OtpInput } from "~src/components/ui/input"
import { TextLink } from "~src/components/ui/text-link"
import type { useConfirmCode } from "~src/hooks/useConfirmCode"

/**
 * The code field of a "confirm it's you" step, and its one status line: what
 * went wrong, with "Send a new code" when a new one helps. The line is
 * always there, so a problem appearing never shifts the dialog. Enter submits when
 * six digits are in, since the code is the safeguard.
 */
export function ConfirmCode({
  confirm,
  disabled,
  onSubmit
}: {
  confirm: ReturnType<typeof useConfirmCode>
  disabled?: boolean
  onSubmit: () => void
}) {
  const { code, setCode, ready, problem, sending, send } = confirm
  return (
    <div className="flex flex-col gap-2">
      <OtpInput
        id="confirm-code"
        aria-label="Code from the email"
        value={code}
        onValueChange={setCode}
        disabled={disabled}
        onKeyDown={(e) => {
          if (e.key === "Enter" && ready) onSubmit()
        }}
      />
      {/* One reserved line, so a problem never moves what is below it. */}
      <p role="alert" className="h-5 truncate text-sm leading-5 text-danger">
        {problem && (
          <>
            {problem.text}{" "}
            {problem.resend && (
              <TextLink
                tone="danger"
                disabled={sending}
                onClick={() => void send()}>
                {sending ? "Sending…" : "Send a new code"}
              </TextLink>
            )}
          </>
        )}
      </p>
    </div>
  )
}
