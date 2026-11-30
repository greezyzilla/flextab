import type { ReactNode } from "react"
import { useEffect, useId, useRef } from "react"

import {
  AppVersion,
  PANEL_HEADER,
  PANEL_LIST,
  PANEL_ROW,
  PANEL_ROW_FOCUS,
  PANEL_ROW_LABEL,
  PANEL_ROW_TEXT,
  PANEL_TITLE,
  PanelFooter
} from "~src/components/layout/panelChrome"
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue
} from "~src/components/ui/select"
import { useSettingsShapeMirror } from "~src/hooks/useSettingsShapeMirror"
import { goBack, navigate, useRoute } from "~src/lib/route"
import { cn } from "~src/lib/utils"
import { canGroupTabs } from "~src/services/openTab"
import { useAuthStore } from "~src/store/useAuthStore"

import { ProfileTab, SecurityTab } from "./AccountTab"
import { AppearancePreview } from "./AppearancePreview"
import { DisplayTab, LayoutTab, OpeningTab, ThemeTab } from "./AppearanceTab"
import { BackupTab } from "./BackupTab"
import {
  DisplayIcon,
  LayoutIcon,
  PaletteIcon,
  PlanIcon,
  SavingIcon,
  SecurityIcon,
  SpacesIcon,
  SyncIcon,
  UserIcon
} from "./icons"
import { PlanTab } from "./PlanTab"
import { SavingTab } from "./SavingTab"
import { SettingsPage } from "./shared"
import { SpacesTab } from "./SpacesTab"
import { SyncTab } from "./SyncTab"
import { TransactionsTab } from "./TransactionsTab"
import {
  SECTION_LABEL,
  SETTINGS_ROUTE,
  settingsGroupsFor,
  tabFromRoute,
  type SettingsTab
} from "./types"

const ICON: Record<SettingsTab, ReactNode> = {
  spaces: <SpacesIcon />,
  saving: <SavingIcon />,
  backup: <SyncIcon />,
  theme: <PaletteIcon />,
  display: <DisplayIcon />,
  layout: <LayoutIcon />,
  profile: <UserIcon />,
  security: <SecurityIcon />,
  plan: <PlanIcon />
}

/** Theme, Display and Layout show the appearance previewer beside their controls. */
const APPEARANCE: SettingsTab[] = ["theme", "display", "layout"]

/** Left navigation column: the workspace panel's frame, so nothing moves between them. */
export function SettingsNav() {
  const signedIn = useAuthStore((s) => s.isAuthenticated)
  const active = tabFromRoute(useRoute(), signedIn)
  return (
    <nav
      aria-label="Settings"
      className="hidden md:flex w-64 h-full flex-col bg-black-900 shrink-0 font-sans">
      <div className={PANEL_HEADER}>
        <h1 className={PANEL_TITLE}>Settings</h1>
      </div>
      {/* Topics are pages (one route each), so this is navigation with
          aria-current, not tabs. Grouped under headings, every
          topic one click away. */}
      <div className={cn(PANEL_LIST, "flex flex-col gap-6")}>
        {settingsGroupsFor(signedIn).map((group) => {
          const topics = group.topics
          const headingId = `settings-nav-${group.heading.replace(/\W+/g, "-").toLowerCase()}`
          return (
            <div key={group.heading} className="flex flex-col">
              <div
                id={headingId}
                className="px-4 pb-1.5 text-fg-subtle text-caption font-medium font-sans uppercase tracking-wider">
                {group.heading}
              </div>
              <ul aria-labelledby={headingId} className="flex flex-col">
                {topics.map((id) => (
                  <li
                    key={id}
                    className={cn(
                      PANEL_ROW,
                      PANEL_ROW_FOCUS,
                      active === id
                        ? "text-fg"
                        : "text-fg-muted hover:text-fg hover:bg-ink/[0.04]"
                    )}
                    style={
                      active === id
                        ? { backgroundColor: "var(--accent-subtle)" }
                        : undefined
                    }>
                    <a
                      href={`#${SETTINGS_ROUTE}/${id}`}
                      data-row-label=""
                      aria-current={active === id ? "page" : undefined}
                      className={cn(PANEL_ROW_LABEL, "w-full px-1")}>
                      <span className="text-fg-subtle">{ICON[id]}</span>
                      <span className={PANEL_ROW_TEXT}>
                        {SECTION_LABEL[id]}
                      </span>
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          )
        })}
      </div>
      <PanelFooter start={<AppVersion />} />
    </nav>
  )
}

function SectionContent({ tab }: { tab: SettingsTab }) {
  switch (tab) {
    case "spaces":
      return <SpacesTab />
    // Opening holds one browser feature; without tab groups it is left out.
    case "saving":
      return (
        <SettingsPage>
          <SavingTab />
          {canGroupTabs() && <OpeningTab />}
        </SettingsPage>
      )
    case "theme":
      return <ThemeTab />
    case "display":
      return <DisplayTab />
    case "layout":
      return <LayoutTab />
    case "backup":
      return (
        <SettingsPage>
          <SyncTab />
          <BackupTab />
        </SettingsPage>
      )
    case "plan":
      return (
        <SettingsPage>
          <PlanTab />
          <TransactionsTab />
        </SettingsPage>
      )
    case "profile":
      return <ProfileTab />
    case "security":
      return <SecurityTab />
  }
}

/** Main content column — same structure as ContentPanel (header + scroll). */
export function SettingsContent() {
  const signedIn = useAuthStore((s) => s.isAuthenticated)
  const tab = tabFromRoute(useRoute(), signedIn)
  const sectionSelectId = useId()
  // The loading shell's copy of this page's shape: the controls column and the previewer.
  const columnRef = useRef<HTMLDivElement>(null)
  const previewRef = useRef<HTMLDivElement>(null)
  useSettingsShapeMirror(tab, signedIn, columnRef, previewRef)

  useEffect(() => {
    // An Escape already handled (a modal or menu closing, which Radix marks with
    // preventDefault) must not also leave Settings.
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented) goBack()
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [])

  return (
    <div className="flex-1 flex flex-col h-full overflow-hidden min-h-0 min-w-0">
      {/* The page's own name is its biggest text: the same 24px as the panel's
          "Settings" and on its baseline. The header holds only that, on every
          page (one Settings, one header). */}
      <div className="min-h-16 px-4 py-3 sm:px-6 md:px-8 flex flex-col md:flex-row md:items-center md:justify-between justify-center gap-1.5 border-b border-line shrink-0">
        <h2 className="hidden md:block text-fg text-2xl font-sans truncate">
          {SECTION_LABEL[tab]}
        </h2>
        <label
          htmlFor={sectionSelectId}
          className="md:hidden text-fg-muted text-xs font-sans">
          Settings section
        </label>
        <div className="md:hidden">
          <Select
            value={tab}
            onValueChange={(value) => navigate(`${SETTINGS_ROUTE}/${value}`)}>
            <SelectTrigger id={sectionSelectId}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {settingsGroupsFor(signedIn).map((group) => (
                <SelectGroup key={group.heading}>
                  <SelectLabel>{group.heading}</SelectLabel>
                  {group.topics.map((id) => (
                    <SelectItem key={id} value={id}>
                      {SECTION_LABEL[id]}
                    </SelectItem>
                  ))}
                </SelectGroup>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>
      <div className="flex-1 min-h-0 overflow-y-auto px-4 py-5 sm:px-6 md:px-8 md:py-7">
        {APPEARANCE.includes(tab) ? (
          // The previewer sits on the right and stays in view while the controls scroll.
          // Side by side needs the controls (40rem), a 2rem gap and a previewer of 24rem (capped there,
          // so it never outgrows the controls on wide screens): 1440px of window. Narrower, the previewer
          // is not shown at all (user: "preview ga seharusnya muncul di semua size"): above or below the
          // controls it only pushed them off the first screen or out of sight of the change it shows.
          <div className="flex flex-col preview:flex-row preview:items-start gap-6 preview:gap-8">
            <div
              ref={columnRef}
              className="max-w-[40rem] min-w-0 break-words preview:w-full preview:shrink-0">
              <SectionContent tab={tab} />
            </div>
            {/* The previewer takes all the width the controls leave, up to 24rem, so wide windows fit
                more grid columns without it outgrowing the controls. */}
            <div
              ref={previewRef}
              className="hidden preview:block preview:max-w-[24rem] preview:sticky preview:top-0 preview:flex-1 preview:min-w-0">
              <AppearancePreview />
            </div>
          </div>
        ) : (
          <div ref={columnRef} className="max-w-[40rem] min-w-0 break-words">
            <SectionContent tab={tab} />
          </div>
        )}
      </div>
    </div>
  )
}
