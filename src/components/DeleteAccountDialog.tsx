import { useEffect, useState } from "react"

import { ConfirmCode } from "~src/components/ConfirmCode"
import {
  Modal,
  ModalBody,
  ModalCheckbox,
  ModalFooter,
  ModalHeader,
  ModalLink
} from "~src/components/ui/modal"
import { TextLink } from "~src/components/ui/text-link"
import { useConfirmCode } from "~src/hooks/useConfirmCode"
import { navigate } from "~src/lib/route"
import {
  ApiError,
  apiGetBillingStatus,
  problemText,
  type BillingStatus
} from "~src/services/api"
import { exportWorkspace } from "~src/services/exportWorkspace"
import { useAuthStore } from "~src/store/useAuthStore"

type LocalData = "keep" | "remove"

const formatDate = (iso: string) =>
  new Date(iso).toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
    year: "numeric"
  })

/**
 * Delete account. The person opening this has already decided, so it says one
 * thing: enter the code just mailed to the account to delete it for good. The
 * code proves it's them, not only someone holding their session (the server
 * refuses the delete without it). Tabs on this device stay unless they tick
 * the one option; only then is a backup offered. Paid time that ends is said
 * only when there is any (title, one line, field, one tick, two buttons).
 */
export function DeleteAccountDialog({
  open,
  onOpenChange
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const user = useAuthStore((s) => s.user)
  const deleteAccount = useAuthStore((s) => s.deleteAccount)
  const [localData, setLocalData] = useState<LocalData>("keep")
  const [billing, setBilling] = useState<BillingStatus | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<{ text: string; toPlan?: boolean } | null>(
    null
  )

  useEffect(() => {
    if (!open) return
    setLocalData("keep")
    setError(null)
    setBilling(null)
    apiGetBillingStatus()
      .then(setBilling)
      .catch(() => setBilling(null))
  }, [open])

  const email = user?.email ?? ""
  const code = useConfirmCode(open)
  // Paid time that ends with the account (iPaymu has no refund path here).
  const paidUntil =
    billing?.active && billing.plan !== "free" && billing.ends_at
      ? billing.ends_at
      : null

  const confirm = async () => {
    if (!code.ready || busy || !email) return
    setBusy(true)
    setError(null)
    try {
      if (!(await code.confirm())) return
      await deleteAccount(email, { localData })
      onOpenChange(false)
      navigate("/")
    } catch (err) {
      // The server words the problem; its code and action decide where it shows.
      if (err instanceof ApiError && err.code === "confirm_required") {
        code.setProblem({
          text: problemText(err, "The code expired."),
          resend: true
        })
      } else {
        setError({
          text: problemText(
            err,
            "Your account was not deleted. Please try again."
          ),
          toPlan: err instanceof ApiError && err.action === "open_plan"
        })
      }
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      kind="alert"
      size="m"
      open={open}
      onOpenChange={(v) => {
        if (!busy) onOpenChange(v)
      }}>
      <ModalHeader
        title="Delete your account?"
        description={
          <>
            Enter the code we sent to <span className="text-fg">{email}</span>{" "}
            to delete it for good.
          </>
        }
      />
      <ModalBody>
        {paidUntil && (
          <p
            role="note"
            className="rounded-lg border border-amber-500/25 bg-amber-500/10 px-3 py-2.5 text-warning-body/90 text-xs leading-relaxed">
            <span className="capitalize">{billing!.plan}</span> until{" "}
            {formatDate(paidUntil)} ends now. Paid time isn&apos;t refunded.
          </p>
        )}

        <div className="flex flex-col gap-3">
          {/* Enter may confirm here: the code is the safeguard (modal standard §8). */}
          <ConfirmCode
            confirm={code}
            disabled={busy}
            onSubmit={() => void confirm()}
          />
          <ModalCheckbox
            checked={localData === "remove"}
            disabled={busy}
            onCheckedChange={(on) => setLocalData(on ? "remove" : "keep")}>
            Also remove tabs from this device
          </ModalCheckbox>
        </div>

        {error && (
          <p role="alert" className="text-sm text-danger">
            {error.text}{" "}
            {error.toPlan && (
              <TextLink
                tone="danger"
                onClick={() => {
                  onOpenChange(false)
                  navigate("/settings/plan")
                }}>
                Open Plan &amp; Usage
              </TextLink>
            )}
          </p>
        )}
      </ModalBody>
      <ModalFooter
        start={
          localData === "remove" ? (
            <ModalLink disabled={busy} onClick={() => exportWorkspace()}>
              Download backup
            </ModalLink>
          ) : undefined
        }
        cancelDisabled={busy}
        primary={{
          label: busy ? "Deleting…" : "Delete account",
          tone: "destructive",
          disabled: !code.ready || busy,
          onClick: () => void confirm()
        }}
      />
    </Modal>
  )
}
