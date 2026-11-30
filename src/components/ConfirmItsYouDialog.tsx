import { useState } from "react"

import { ConfirmCode } from "~src/components/ConfirmCode"
import {
  Modal,
  ModalBody,
  ModalFooter,
  ModalHeader
} from "~src/components/ui/modal"
import { useConfirmCode } from "~src/hooks/useConfirmCode"
import { useAuthStore } from "~src/store/useAuthStore"

/**
 * Confirm it's you before an action that cannot be undone, when the server
 * asked for it (403 confirm_required). Opening mails a code to the account;
 * once it checks out, the action runs (title, one line, field, two buttons).
 */
export function ConfirmItsYouDialog({
  open,
  onOpenChange,
  action,
  onConfirmed
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** The primary button: what happens once confirmed, e.g. "Unlink Google". */
  action: string
  onConfirmed: () => void
}) {
  const email = useAuthStore((s) => s.user?.email ?? "")
  const code = useConfirmCode(open)
  const [busy, setBusy] = useState(false)

  const submit = async () => {
    if (!code.ready || busy) return
    setBusy(true)
    try {
      if (await code.confirm()) {
        onOpenChange(false)
        onConfirmed()
      }
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      kind="dialog"
      size="s"
      open={open}
      onOpenChange={(v) => {
        if (!busy) onOpenChange(v)
      }}>
      <ModalHeader
        title="Confirm it's you"
        description={
          <>
            Enter the code we sent to <span className="text-fg">{email}</span>.
          </>
        }
      />
      <ModalBody>
        <ConfirmCode
          confirm={code}
          disabled={busy}
          onSubmit={() => void submit()}
        />
      </ModalBody>
      <ModalFooter
        cancelDisabled={busy}
        primary={{
          label: busy ? "Confirming…" : action,
          disabled: !code.ready || busy,
          onClick: () => void submit()
        }}
      />
    </Modal>
  )
}
