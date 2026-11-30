import { render as rtlRender, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { TooltipProvider as TestTooltipProvider } from "~src/components/ui/tooltip"

import { SavingTab } from "./SavingTab"

// Settings rows can carry an info tooltip; the app renders them under its root TooltipProvider.
const render = (
  ui: Parameters<typeof rtlRender>[0],
  options?: Parameters<typeof rtlRender>[1]
) => rtlRender(ui, { wrapper: TestTooltipProvider, ...options })

let disk: Record<string, unknown>
beforeEach(() => {
  disk = { flextab_close_after_save: true }
  vi.mocked(chrome.storage.local.get).mockImplementation((async (
    key: string
  ) => (key in disk ? { [key]: disk[key] } : {})) as never)
  vi.mocked(chrome.storage.local.set).mockImplementation((async (
    items: Record<string, unknown>
  ) => {
    Object.assign(disk, items)
  }) as never)
})

describe("Settings › Saving", () => {
  it("shows one switch per way of saving, reads what's stored, and saves a change", async () => {
    const user = userEvent.setup()
    render(<SavingTab />)
    expect(screen.getByText("Saving and closing")).toBeInTheDocument()
    const sw = (name: string) => screen.getByRole("switch", { name })
    await waitFor(() => expect(sw("Close after Save all tabs")).toBeChecked())
    // The window shortcut followed Save all's switch until it has its own.
    expect(sw("Close after saving a window")).toBeChecked()
    expect(sw("Close after dragging a tab in")).not.toBeChecked()
    expect(sw("Close after saving from the popup")).not.toBeChecked()
    await user.click(sw("Close after dragging a tab in"))
    expect(sw("Close after dragging a tab in")).toBeChecked()
    expect(disk.flextab_close_after_drag).toBe(true)
    await user.click(sw("Close after saving a window"))
    expect(disk.flextab_close_after_window).toBe(false)
  })

  it("turns Remember where I last saved off, which forgets the list", async () => {
    const user = userEvent.setup()
    disk.flextab_recent_destinations = [
      { spaceId: "s", projectId: "p", categoryId: "c" }
    ]
    vi.mocked(chrome.storage.local.remove).mockImplementation((async (
      key: string
    ) => {
      delete disk[key]
    }) as never)
    render(<SavingTab />)
    expect(screen.getByText("Where saves go")).toBeInTheDocument()
    const sw = screen.getByRole("switch", {
      name: "Remember where I last saved"
    })
    await waitFor(() => expect(sw).toBeEnabled())
    expect(sw).toBeChecked()
    await user.click(sw)
    expect(sw).not.toBeChecked()
    await waitFor(() => expect(disk.flextab_remember_destinations).toBe(false))
    expect(disk.flextab_recent_destinations).toBeUndefined()
  })
})
