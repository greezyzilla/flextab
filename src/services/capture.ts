// Shared capture service: the one write path for "save these open
// tabs" from the popup, the new tab page and the background service worker
// (keyboard command, right-click menu). It writes straight to the Yjs doc of
// whatever context it runs in and persists before returning, so a caller can
// acknowledge "Saved" only once the write is durable.
import { v7 as uuidv7 } from "uuid"

import {
  ensureCategoryPath,
  ensureSpace,
  ensureUnsortedGroup,
  findUnsorted,
  firstGroupOrder
} from "~src/lib/defaultPath"
import {
  loadRecentDestinations,
  rememberDestination,
  type RecentDestination
} from "~src/lib/recentDestinations"
import { normalizeUrl, savedElsewhere } from "~src/lib/savedUrlIndex"
import * as yjs from "~src/lib/yjsDoc"
import { resolveSaveTargetIds } from "~src/services/resolveSaveTarget"
import {
  defaultSavedGroupName,
  isSavableTabUrl,
  toSavedTabs
} from "~src/services/saveTabsAsGroup"
import type { SavedSpace, SavedTab } from "~src/types"

export type ChromeTabLike = {
  id?: number
  url?: string
  title?: string
  favIconUrl?: string
  pinned?: boolean
  windowId?: number
  index?: number
}

/**
 * Where to capture. Project/category may be empty: missing levels get the
 * default items. An empty space id means the first space, or a new
 * "Personal" one when the workspace has none. Group: an existing one, a new named one, or —
 * when neither is given (or the group is gone) — the category's Unsorted.
 */
export type CaptureDestination = {
  spaceId: string
  projectId: string
  categoryId: string
  groupId?: string
  /** Name for a newly created group. */
  newGroupName?: string
}

/** A closed browser tab, enough to reopen it. `seq` orders closes; tabs closed before it existed have none. */
export type ClosedTab = {
  windowId: number
  index: number
  url: string
  seq?: number
}

/** What a capture did, enough to Undo it or move it (Change). */
export type CaptureReceipt = {
  target: {
    spaceId: string
    projectId: string
    categoryId: string
    groupId: string
  }
  /** Ids of the SavedTabs this capture added. */
  tabIds: string[]
  /** True if this capture created the group (Undo/Change then removes it when empty). */
  createdGroup: boolean
  /** Tabs not added because the same URL is already in the group. */
  duplicates: number
  /** Tabs skipped because they aren't savable web pages. */
  skipped: number
  /** Other places the saved URLs already existed in, as "Space › … › Group". */
  alsoIn?: string[]
  /** Browser tabs closed after saving ("Close after saving"), for Undo to reopen. */
  closed: ClosedTab[]
  /** False if the write is in this context's doc but storage refused it: retry with `persistCapture`. */
  persisted: boolean
  at: number
}

export type CaptureFailure = {
  error: "no-destination" | "nothing-savable"
  skipped: number
}

export function isCaptureFailure(
  r: CaptureReceipt | CaptureFailure
): r is CaptureFailure {
  return "error" in r
}

function findCategory(
  spaces: SavedSpace[],
  d: { spaceId: string; projectId: string; categoryId: string }
) {
  return spaces
    .find((s) => s.id === d.spaceId)
    ?.projects.find((p) => p.id === d.projectId)
    ?.categories.find((c) => c.id === d.categoryId)
}

/**
 * Save `tabs` into the destination. Unsavable pages are skipped; with
 * `dedupe`, URLs already in the target group are not added again (a receipt
 * with no tabIds and `duplicates > 0` means "already saved there").
 */
export async function captureTabs(
  tabs: ChromeTabLike[],
  destination: CaptureDestination,
  opts: { dedupe?: boolean } = {}
): Promise<CaptureReceipt | CaptureFailure> {
  const savable = tabs.filter((t) => isSavableTabUrl(t.url))
  const skipped = tabs.length - savable.length
  if (savable.length === 0) return { error: "nothing-savable", skipped }

  const path = ensureCategoryPath(
    destination.spaceId || ensureSpace(),
    destination
  )
  if (!path) return { error: "no-destination", skipped }
  const { spaceId, projectId, categoryId } = path
  // No group chosen (and no new name) → the category's Unsorted group.
  const before = findCategory(yjs.getSpaces(), path)!
  let wantedGroupId: string | undefined
  let createdUnsorted = false
  if (
    destination.groupId &&
    before.groups.some((g) => g.id === destination.groupId)
  ) {
    wantedGroupId = destination.groupId
  } else if (!destination.newGroupName?.trim()) {
    createdUnsorted = !findUnsorted(before)
    wantedGroupId = ensureUnsortedGroup(path)!
  }
  const category = findCategory(yjs.getSpaces(), path)!
  const existing = wantedGroupId
    ? category.groups.find((g) => g.id === wantedGroupId)
    : undefined
  const already = new Set(
    (existing?.tabs ?? []).map((t) => normalizeUrl(t.url))
  )
  const fresh = opts.dedupe
    ? savable.filter((t) => !already.has(normalizeUrl(t.url!)))
    : savable
  const duplicates = savable.length - fresh.length
  // Before writing, so the copy saved now isn't counted.
  const alsoIn = savedElsewhere(
    yjs.getSpaces(),
    fresh.map((t) => t.url),
    existing?.id
  ).map((l) => l.path)

  const converted = await toSavedTabs(fresh)
  let groupId: string
  if (existing) {
    groupId = existing.id
    const start = existing.tabs.length
    // A just-created Unsorted is empty, so dedupe can't leave it with nothing.
    if (converted.length) {
      yjs.addTabsBatch(
        spaceId,
        projectId,
        categoryId,
        groupId,
        converted.map((t, i) => ({ ...t, order: start + i }))
      )
    }
  } else {
    groupId = uuidv7()
    yjs.addGroup(spaceId, projectId, categoryId, {
      id: groupId,
      name: destination.newGroupName!.trim(),
      tabs: converted,
      order: firstGroupOrder(category.groups)
    })
  }
  const persisted = await persistCapture()
  void rememberDestination({ spaceId, projectId, categoryId, groupId })

  return {
    target: { spaceId, projectId, categoryId, groupId },
    tabIds: converted.map((t) => t.id),
    createdGroup: !existing || createdUnsorted,
    duplicates,
    skipped,
    alsoIn,
    closed: [],
    persisted,
    at: Date.now()
  }
}

/** Flush this context's doc to storage. False on failure (the change stays in memory for a retry). */
export async function persistCapture(): Promise<boolean> {
  try {
    await yjs.persistState()
    return true
  } catch (_) {
    return false
  }
}

/** Take this capture's tabs out of its group (and the group, if it made it and it's now empty). */
function detach(receipt: CaptureReceipt): SavedTab[] {
  const { spaceId, projectId, categoryId, groupId } = receipt.target
  const group = findCategory(yjs.getSpaces(), receipt.target)?.groups.find(
    (g) => g.id === groupId
  )
  if (!group) return []
  const ids = new Set(receipt.tabIds)
  const taken = group.tabs.filter((t) => ids.has(t.id))
  for (const t of taken)
    yjs.removeTab(spaceId, projectId, categoryId, groupId, t.id)
  if (receipt.createdGroup && group.tabs.length === taken.length) {
    yjs.removeGroup(spaceId, projectId, categoryId, groupId)
  }
  return taken
}

/**
 * Undo: remove what was saved and reopen any tabs that were closed. The tabs come
 * back first: a storage write that fails or stalls must never leave a
 * closed tab closed. The removal is already in the doc, so a later write keeps it.
 */
export async function undoCapture(receipt: CaptureReceipt): Promise<void> {
  detach(receipt)
  await reopenTabs(receipt.closed)
  await yjs.persistState()
}

/** Change: move this capture's tabs to another destination. */
export async function moveCapture(
  receipt: CaptureReceipt,
  destination: CaptureDestination
): Promise<CaptureReceipt | CaptureFailure> {
  if (!yjs.getSpaces().some((s) => s.id === destination.spaceId))
    return { error: "no-destination", skipped: 0 }
  const taken = detach(receipt)
  const moved = await captureTabs(
    taken.map((t) => ({ url: t.url, title: t.title, favIconUrl: t.favicon })),
    destination
  )
  if (isCaptureFailure(moved)) return moved
  return {
    ...moved,
    duplicates: receipt.duplicates,
    skipped: receipt.skipped,
    closed: receipt.closed
  }
}

/**
 * Close saved browser tabs ("Close after saving"). Pinned tabs and pages that
 * can't be saved (incl. FlexTab's own pages) are never closed. A window that
 * would be left empty gets a new tab first, so closing never closes a window.
 */
export async function closeSavedTabs(
  tabs: ChromeTabLike[]
): Promise<ClosedTab[]> {
  const closable = tabs.filter(
    (t) => t.id !== undefined && !t.pinned && isSavableTabUrl(t.url)
  )
  if (!closable.length) return []
  const byWindow = new Map<number, ChromeTabLike[]>()
  for (const t of closable) {
    const w = t.windowId ?? -1
    byWindow.set(w, [...(byWindow.get(w) ?? []), t])
  }
  for (const [windowId, closing] of byWindow) {
    if (windowId < 0) continue
    const all = await chrome.tabs.query({ windowId })
    if (all.length <= closing.length)
      await chrome.tabs.create({ windowId, active: true })
  }
  await chrome.tabs.remove(closable.map((t) => t.id!))
  // Logged right to left: each index stays true for the tabs left at that step.
  const logged = [...closable]
    .sort((a, b) => (b.index ?? 0) - (a.index ?? 0))
    .map((t) =>
      recordClosed({
        windowId: t.windowId ?? -1,
        index: t.index ?? 0,
        url: t.url!
      })
    )
  return closable.map((t) =>
    logged.find(
      (c) =>
        c.url === t.url &&
        c.index === (t.index ?? 0) &&
        c.windowId === (t.windowId ?? -1)
    )!
  )
}

// ---------------------------------------------------------------------------
// Undo of closes
// ---------------------------------------------------------------------------
//
// Closing a window's tabs one by one closes the window with the last one, so
// every Undo then finds the original window gone. Each tab only knows its
// index at the moment it closed (the second of two tabs is index 0 once the
// first is gone), so the original order is rebuilt from the order of closes.
// The first Undo opens a window in place of the gone one; later ones join it at
// their original place. Kept for this page's life only (not across restarts).

let closeSeq = 0
const closeLog = new Map<number, { seq: number; index: number }[]>()
/** Closes that an Undo has already brought back. */
const reopenedSeqs = new Set<number>()

/** Log a close so a later Undo can put the tab back in order. Call once per tab, in the order they closed. */
export function recordClosed(t: Omit<ClosedTab, "seq">): ClosedTab {
  const closed = { ...t, seq: ++closeSeq }
  if (t.windowId >= 0)
    closeLog.set(t.windowId, [
      ...(closeLog.get(t.windowId) ?? []),
      { seq: closed.seq, index: t.index }
    ])
  return closed
}

/** The left-to-right order of the tabs closed from a window: replay its closes backwards. */
function closedOrder(log: { seq: number; index: number }[]): number[] {
  const order: number[] = []
  for (let i = log.length - 1; i >= 0; i--)
    order.splice(Math.min(log[i].index, order.length), 0, log[i].seq)
  return order
}

/** Where a closed tab stood among the tabs closed from its window. */
function originalRank(t: ClosedTab): number {
  const log = closeLog.get(t.windowId)
  if (t.seq === undefined || !log) return t.index
  const rank = closedOrder(log).indexOf(t.seq)
  return rank < 0 ? t.index : rank
}

/**
 * Where a tab goes back into its window when that window still exists. Its index is
 * from the moment it closed: tabs on its left that closed after it and are still
 * closed have left since, tabs on its left that closed before it and are back again
 * have returned since. Without a log entry the recorded index stands.
 */
function liveIndex(t: ClosedTab): number {
  const log = closeLog.get(t.windowId)
  if (t.seq === undefined || !log) return t.index
  const order = closedOrder(log)
  const mine = order.indexOf(t.seq)
  if (mine < 0) return t.index
  let index = t.index
  for (const seq of order.slice(0, mine)) {
    if (seq > t.seq && !reopenedSeqs.has(seq)) index--
    else if (seq < t.seq && reopenedSeqs.has(seq)) index++
  }
  return Math.max(0, index)
}

/** A gone window and the window Undo opened in its place, with the ranks of the tabs it holds back. */
const reopenedWindows = new Map<number, { id: number; ranks: number[] }>()

async function createTab(
  windowId: number,
  index: number,
  url: string
): Promise<boolean> {
  try {
    await chrome.tabs.create({ windowId, index, url, active: false })
    return true
  } catch (_) {
    return false
  }
}

/** Reopen closed tabs in their window, or in the window an earlier Undo opened for it, or in a new one. */
export async function reopenTabs(closed: ClosedTab[]): Promise<void> {
  if (!closed.length) return
  const lost = new Map<number, { rank: number; url: string }[]>()
  const back = (t: ClosedTab) => {
    if (t.seq !== undefined) reopenedSeqs.add(t.seq)
  }
  for (const t of [...closed].sort(
    (a, b) => originalRank(a) - originalRank(b)
  )) {
    if (await createTab(t.windowId, liveIndex(t), t.url)) {
      back(t)
      continue
    }
    const rank = originalRank(t)
    const instead = reopenedWindows.get(t.windowId)
    if (
      instead &&
      (await createTab(
        instead.id,
        instead.ranks.filter((r) => r < rank).length,
        t.url
      ))
    ) {
      instead.ranks.push(rank)
      back(t)
      continue
    }
    lost.set(t.windowId, [
      ...(lost.get(t.windowId) ?? []),
      { rank, url: t.url }
    ])
    back(t)
  }
  // One new window per window that is gone, so tabs that shared a window share one again, in order.
  for (const [windowId, tabs] of lost) {
    tabs.sort((a, b) => a.rank - b.rank)
    const opened = await chrome.windows.create({ url: tabs.map((t) => t.url) })
    if (windowId >= 0 && opened?.id !== undefined)
      reopenedWindows.set(windowId, {
        id: opened.id,
        ranks: tabs.map((t) => t.rank)
      })
  }
}

// ---------------------------------------------------------------------------
// Defaults and per-device settings
// ---------------------------------------------------------------------------

/**
 * Why a destination was suggested, so the popup can say it the way a person
 * would ("Last saved to"), not present a guess as a decision:
 * - recentGroup: the group you last saved into (wherever it lives now);
 * - recentCategory: that group is gone; the category you last saved into;
 * - current: nothing remembered; where FlexTab was last open;
 * - first: nothing remembered or open; the first category (or a new space).
 */
export type DestinationSource =
  "recentGroup" | "recentCategory" | "current" | "first"

/**
 * Where a quick capture goes, and why: the last group saved into (if it
 * still exists, wherever it moved), else the last category saved into and its
 * Unsorted, else the preferred/first space's category (created by default if
 * missing) and its Unsorted. With no space at all the ids are empty and the
 * save itself creates the default space.
 */
export function suggestDestination(
  spaces: SavedSpace[],
  recent: RecentDestination[],
  preferred: {
    spaceId?: string | null
    projectId?: string | null
    categoryId?: string | null
  } = {}
): { destination: CaptureDestination; from: DestinationSource } {
  // The newest remembered group that still exists, wherever it lives now (a
  // moved group keeps its id). Only when none does: the newest remembered
  // category that exists, which then means its Unsorted.
  for (const r of recent) {
    const found = r.groupId ? findGroup(spaces, r.groupId) : null
    if (found) return { destination: found, from: "recentGroup" }
  }
  for (const r of recent) {
    if (findCategory(spaces, r))
      return {
        destination: {
          spaceId: r.spaceId,
          projectId: r.projectId,
          categoryId: r.categoryId,
          groupId: undefined
        },
        from: "recentCategory"
      }
  }
  const target = resolveSaveTargetIds(spaces, preferred)
  const current =
    !!preferred.categoryId && target.categoryId === preferred.categoryId
  return {
    destination: { ...target, groupId: undefined },
    from: current ? "current" : "first"
  }
}

export function defaultDestination(
  spaces: SavedSpace[],
  recent: RecentDestination[],
  preferred: {
    spaceId?: string | null
    projectId?: string | null
    categoryId?: string | null
  } = {}
): CaptureDestination {
  return suggestDestination(spaces, recent, preferred).destination
}

function findGroup(
  spaces: SavedSpace[],
  groupId: string
): CaptureDestination | null {
  for (const s of spaces)
    for (const p of s.projects)
      for (const c of p.categories) {
        if (c.groups.some((g) => g.id === groupId))
          return { spaceId: s.id, projectId: p.id, categoryId: c.id, groupId }
      }
  return null
}

export async function loadDefaultDestination(
  preferred?: Parameters<typeof defaultDestination>[2]
): Promise<CaptureDestination> {
  return defaultDestination(
    yjs.getSpaces(),
    await loadRecentDestinations(),
    preferred
  )
}

export async function loadSuggestedDestination(
  preferred?: Parameters<typeof defaultDestination>[2]
): Promise<ReturnType<typeof suggestDestination>> {
  return suggestDestination(
    yjs.getSpaces(),
    await loadRecentDestinations(),
    preferred
  )
}

/** Name for a window's worth of tabs, without seconds. */
export function windowGroupName(): string {
  return defaultSavedGroupName("Window")
}

export const CLOSE_AFTER_SAVE_KEY = "flextab_close_after_save"

/**
 * Settings › Saving › Saving and closing: one switch per way of saving, each
 * off until the person turns it on.
 * - drag: an open tab dragged into the workspace, and the Save button on an open tab;
 * - window: "Save this window as a group", and the window shortcut / right-click;
 * - saveAll: Save all tabs (the key the Save all dialog has always used);
 * - popup: anything saved from the toolbar popup, and the page shortcut / right-click.
 * The page you save from the popup closes when the popup closes, so its Undo still works.
 */
export type CloseAfter = "drag" | "window" | "saveAll" | "popup"

const CLOSE_AFTER_KEYS: Record<CloseAfter, string> = {
  drag: "flextab_close_after_drag",
  window: "flextab_close_after_window",
  saveAll: CLOSE_AFTER_SAVE_KEY,
  popup: "flextab_close_after_popup"
}

export async function loadCloseAfter(kind: CloseAfter): Promise<boolean> {
  try {
    const key = CLOSE_AFTER_KEYS[kind]
    const stored = await chrome.storage.local.get(key)
    if (typeof stored[key] === "boolean") return stored[key]
    // The window shortcut used to follow the Save all switch: keep that choice until set here.
    if (kind === "window")
      return (
        (await chrome.storage.local.get(CLOSE_AFTER_SAVE_KEY))[
          CLOSE_AFTER_SAVE_KEY
        ] === true
      )
    return false
  } catch (_) {
    return false
  }
}

export async function saveCloseAfter(
  kind: CloseAfter,
  value: boolean
): Promise<void> {
  try {
    await chrome.storage.local.set({ [CLOSE_AFTER_KEYS[kind]]: value })
  } catch (_) {
    /* per-device convenience */
  }
}

/**
 * A link the right-click menu couldn't place without asking: the
 * popup opens on it instead of the current page. Session-only, short-lived.
 */
export const POPUP_SUBJECT_KEY = "flextab_popup_subject"
export const POPUP_SUBJECT_TTL_MS = 30_000

/** The port the popup uses to close the page it saved when the popup closes (backgroundCapture). */
export const POPUP_CLOSE_PORT = "flextab-close-on-popup-close"

/** Save all tabs' switch (the dialog and Settings show the same one). */
export const loadCloseAfterSave = (): Promise<boolean> =>
  loadCloseAfter("saveAll")
export const saveCloseAfterSave = (value: boolean): Promise<void> =>
  saveCloseAfter("saveAll", value)

/** Last background capture (shortcut / right-click), so the popup can offer Undo. */
export const LAST_CAPTURE_KEY = "flextab_last_capture"

export async function storeLastCapture(
  receipt: CaptureReceipt | null
): Promise<void> {
  try {
    if (receipt) await chrome.storage.local.set({ [LAST_CAPTURE_KEY]: receipt })
    else await chrome.storage.local.remove(LAST_CAPTURE_KEY)
  } catch (_) {
    /* convenience only */
  }
}

export async function loadLastCapture(
  maxAgeMs = 5 * 60_000
): Promise<CaptureReceipt | null> {
  try {
    const r = (await chrome.storage.local.get(LAST_CAPTURE_KEY))[
      LAST_CAPTURE_KEY
    ] as CaptureReceipt | undefined
    return r && typeof r.at === "number" && Date.now() - r.at <= maxAgeMs
      ? r
      : null
  } catch (_) {
    return null
  }
}

// ---------------------------------------------------------------------------
// Background service worker: keep its doc in step with storage
// ---------------------------------------------------------------------------

let workerHydrated = false

/**
 * Bring this context's doc up to date with storage right before a capture.
 * First call hydrates; later calls apply the stored state with the same
 * merge/replace rule as the page bridge (`page` merges, `snapshot` replaces),
 * so a long-lived worker never double-applies a snapshot. Used by the
 * background worker, which keeps no permanent storage listener.
 */
export async function syncDocFromStorage(): Promise<boolean> {
  try {
    if (!workerHydrated) {
      const loaded = await yjs.loadPersistedState()
      workerHydrated = loaded
      return loaded
    }
    const stored = (await chrome.storage.local.get(yjs.PERSIST_KEY))[
      yjs.PERSIST_KEY
    ]
    const update = yjs.readPersistedUpdate(stored)
    if (!update) return false
    yjs.applyExternalPersistUpdate(update.data, update.origin)
    return true
  } catch (_) {
    return false
  }
}

/** Test seam: forget worker hydration. */
export function resetWorkerHydration(): void {
  workerHydrated = false
}
