import { useDndContext } from "@dnd-kit/core"
import { GripVertical } from "lucide-react"

import { Icon } from "~src/components/ui/icon"
import { groupColorFill, groupTintSurface } from "~src/lib/groupColors"
import { openTabRowText } from "~src/lib/openTabText"
import { resolveOverGroupId } from "~src/services/dragDrop"
import { useSavedSpacesStore } from "~src/store/useSavedSpacesStore"
import { useSettingsStore } from "~src/store/useSettingsStore"
import { useSortPreview } from "~src/store/useSortPreview"
import type { GroupColor, SavedGroup, SavedSpace, SavedTab } from "~src/types"

import { FaviconImg } from "../FaviconImg"
import { CategoryIcon, ProjectIcon, spaceAvatarColors } from "../levelIcons"
import { MiddleText } from "../MiddleText"
import { TabUrl } from "../TabUrl"
import { RAIL_ACTIVE_RING } from "../ui/rail-button"
import { DraggedTabGroup } from "./DraggedTabGroup"

interface DragOverlayContentProps {
  activeId: string | number | null
  draggedGroup: SavedGroup | null
  draggedTab: chrome.tabs.Tab | null
  draggedSavedTab: SavedTab | null
  /** A dragged space, project or category: its kind and name. */
  draggedContainer?: {
    kind: "space" | "project" | "category"
    spaceId?: string
    name: string
  } | null
}

function groupColorOf(
  spaces: SavedSpace[],
  groupId: string | null
): GroupColor | undefined {
  if (!groupId) return undefined
  for (const s of spaces)
    for (const p of s.projects)
      for (const c of p.categories)
        for (const g of c.groups) if (g.id === groupId) return g.color
  return undefined
}

export function DragOverlayContent({
  activeId,
  draggedGroup,
  draggedTab,
  draggedSavedTab,
  draggedContainer
}: DragOverlayContentProps) {
  // A dragged tab takes the colour of the group it is over, as a tab
  // dragged into a Chrome tab group takes that group's colour: the card shows
  // where it will land. Over an uncoloured group it stays neutral + accent.
  const { over } = useDndContext()
  const spaces = useSavedSpacesStore((s) => s.savedSpaces)
  // Shown in another group already: over its own slot there, the tint follows that group.
  const preview = useSortPreview((s) => s.preview)
  const overGroupId =
    preview?.kind === "tab"
      ? preview.to
      : over
        ? resolveOverGroupId(spaces, String(over.id))
        : null
  const overColor =
    draggedGroup || !over ? undefined : groupColorOf(spaces, overGroupId)

  // A project or category travels as its sidebar row: icon and name, on the
  // same card a dragged tab uses, sized to the sidebar it is dragged from. It
  // rides below-right of the pointer (the overlay starts at the small icon
  // handle), so the rail space or row under the pointer stays visible with
  // its drop highlight.
  // A rail space travels as a copy of its own avatar, at its size,
  // lifted with a shadow, as dragged items look in the UI references. The
  // avatar's fill is translucent, so the copy sits on the page colour.
  if (activeId && draggedContainer?.kind === "space") {
    const space = spaces.find((s) => s.id === draggedContainer.spaceId)
    const active =
      useSavedSpacesStore.getState().activeSpaceId === draggedContainer.spaceId
    return (
      <div
        data-dragged-space={draggedContainer.spaceId}
        className="h-10 w-10 rounded-full bg-black-900 shadow-lg cursor-grabbing">
        <div
          className={`flex h-10 w-10 items-center justify-center rounded-full font-sans text-xs font-normal ${active ? RAIL_ACTIVE_RING : ""}`}
          style={spaceAvatarColors(space, active)}>
          {(
            space?.abbreviation ||
            (space?.name ?? draggedContainer.name).slice(0, 2)
          ).toUpperCase()}
        </div>
      </div>
    )
  }

  if (activeId && draggedContainer) {
    const Icon =
      draggedContainer.kind === "project" ? ProjectIcon : CategoryIcon
    return (
      <div className="flex w-56 translate-x-9 translate-y-3.5 items-center gap-2 rounded-md border border-[var(--accent)] bg-black-800 px-3 py-2 text-fg shadow-lg cursor-grabbing">
        <Icon className="text-fg-subtle" />
        <span
          className={`truncate font-sans text-item ${draggedContainer.kind === "project" ? "font-medium" : ""}`}>
          {draggedContainer.name}
        </span>
      </div>
    )
  }

  if (activeId && draggedGroup) {
    return <DraggedTabGroup group={draggedGroup} />
  }

  if (activeId && (draggedTab || draggedSavedTab)) {
    return (
      <div
        className={`flex gap-3 items-center w-full rounded-md px-3 py-2 text-left shadow-lg border transition-colors ${overColor ? "" : "bg-black-800 hover:bg-black-700 border-[var(--accent)]"}`}
        style={
          overColor
            ? {
                borderColor: groupColorFill(overColor),
                backgroundColor: groupTintSurface(overColor, {
                  base: "var(--color-black-800)",
                  strength: 2
                })
              }
            : undefined
        }>
        <div className="opacity-100 cursor-grabbing p-1 rounded">
          <Icon icon={GripVertical} size="xs" className="text-fg-subtle" />
        </div>

        {draggedTab && (
          <>
            <FaviconImg
              src={draggedTab.favIconUrl}
              pageUrl={draggedTab.url}
              alt={draggedTab.title}
            />
            <OpenTabText tab={draggedTab} />
          </>
        )}

        {draggedSavedTab && (
          <>
            <FaviconImg
              src={draggedSavedTab.favicon}
              pageUrl={draggedSavedTab.url}
              alt={draggedSavedTab.title}
            />
            <SavedTabText tab={draggedSavedTab} />
          </>
        )}
      </div>
    )
  }

  return null
}

/** An open tab's name and address as its Opened Tabs row prints them. */
function OpenTabText({ tab }: { tab: chrome.tabs.Tab }) {
  const { name, address } = openTabRowText(tab)
  return (
    <div className="flex flex-col flex-1 min-w-0">
      <span className="text-fg text-xs font-sans truncate">{name}</span>
      {address && <TabUrl url={address} />}
    </div>
  )
}

/** A saved tab's title and address as its row prints them, with the user's Title and Link cut. */
function SavedTabText({ tab }: { tab: SavedTab }) {
  const titleCut = useSettingsStore((s) => s.titleCut)
  const linkCut = useSettingsStore((s) => s.linkCut)
  const linkCutScope = useSettingsStore((s) => s.linkCutScope)
  return (
    <div className="flex flex-col flex-1 min-w-0">
      <MiddleText
        text={tab.title}
        className="text-fg text-xs font-sans"
        startShare={titleCut / 100}
      />
      <TabUrl url={tab.url} pathShare={linkCut / 100} scope={linkCutScope} />
    </div>
  )
}
