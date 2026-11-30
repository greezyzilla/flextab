import { cva, type VariantProps } from "class-variance-authority"
import { Plus } from "lucide-react"
import * as React from "react"

import { Icon, type IconSize } from "~src/components/ui/icon"
import { inlineEditFrame } from "~src/components/ui/input"
import { cn } from "~src/lib/utils"

/**
 * A "create here" slot: it opens a name field instead of selecting,
 * so it differs from the rows around it by shape, not colour — a dashed outline (the app's "empty
 * slot / add here" language, like the rail's Add space), muted text, a + and an ellipsis (more input
 * follows). Its geometry matches the row that replaces it, so naming moves nothing. `size` is the
 * surface it sits on:
 *   sidebar — the project list (13px; the + in the project icon column).
 *   dialog  — a picker in a dialog (12px).
 *   panel   — the popup panel (15px, 36px tall, 10px corners).
 */
const createSlotVariants = cva(
  "flex w-full items-center border border-dashed border-ink/15 text-left text-fg-subtle outline-none transition-colors hover:border-ink/35 hover:bg-ink/[0.03] hover:text-fg",
  {
    variants: {
      size: {
        // The tree rows' density padding minus the 1px border, so the slot is as tall as a row.
        sidebar:
          "gap-2 rounded-md py-[calc(var(--density-py-row,0.375rem)_-_1px)] pl-[27px] pr-[7px] font-sans text-item focus-visible:ring-1 focus-visible:ring-ring",
        dialog:
          "gap-2 rounded-md px-[7px] py-[3px] text-xs focus-visible:ring-1 focus-visible:ring-ring",
        panel:
          "min-h-9 gap-3 rounded-popup-item px-[7px] text-popup focus-visible:ring-2 focus-visible:ring-ring"
      }
    },
    defaultVariants: { size: "dialog" }
  }
)

const ICON: Record<
  NonNullable<VariantProps<typeof createSlotVariants>["size"]>,
  IconSize
> = { sidebar: "sm", dialog: "sm", panel: "md" }

export interface CreateSlotProps
  extends
    React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof createSlotVariants> {
  /** What it creates, without the ellipsis ("New project"). */
  children: React.ReactNode
  /** The + takes the icon size of the items it creates (a category's is smaller than a project's). */
  iconSize?: IconSize
}

const CreateSlot = React.forwardRef<HTMLButtonElement, CreateSlotProps>(
  ({ className, size, iconSize, children, ...props }, ref) => (
    <button
      ref={ref}
      type="button"
      className={cn(createSlotVariants({ size }), className)}
      {...props}>
      <Icon icon={Plus} size={iconSize ?? ICON[size ?? "dialog"]} />
      <span className="truncate">{children}…</span>
    </button>
  )
)
CreateSlot.displayName = "CreateSlot"

/**
 * The name field that takes a panel slot's place while you type (the popup picker's "New
 * category…"): the slot's own box (36px, 10px corners, 7px inside the 1px edge) drawn as the
 * inline edit frame, so opening it moves nothing. Children: the level icon, then the field.
 */
const CreateSlotField = ({ children }: { children: React.ReactNode }) => (
  <div
    className={`flex min-h-9 items-center gap-3 border border-transparent px-[7px] text-popup text-fg ${inlineEditFrame} rounded-popup-item`}>
    {children}
  </div>
)

export { CreateSlot, CreateSlotField, createSlotVariants }
