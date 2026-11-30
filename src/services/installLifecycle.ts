/**
 * What runs when the browser installs FlexTab. onInstalled fires for a
 * first install, for every update of FlexTab, and when the browser itself
 * updates; each reason runs only its own steps.
 *
 * First-install-only work goes in the "install" list only, never in the shared
 * one, so an update cannot run it again. Today that is the first workspace,
 * seeded here by the background alone.
 */
export type InstallStep =
  | "deviceId"
  | "seed"
  | "menus"
  | "restoreTabs"
  | "clearUpdateRequired"
  | "initialPush"

/** Idempotent setup every start of a new install or version needs. */
const EVERY_INSTALL: InstallStep[] = ["deviceId", "menus", "initialPush"]

export function installSteps(reason: string): InstallStep[] {
  switch (reason) {
    case "install":
      return ["deviceId", "seed", "menus", "initialPush"]
    case "update":
      // Bring back the pages the update reload dropped, forget a "too old" answer
      // meant for the previous version, then push what was left pending.
      return [
        "deviceId",
        "menus",
        "restoreTabs",
        "clearUpdateRequired",
        "initialPush"
      ]
    default:
      // chrome_update / shared_module_update: FlexTab itself did not change.
      return [...EVERY_INSTALL]
  }
}

export async function runInstallSteps(
  reason: string,
  steps: Record<InstallStep, () => unknown>
): Promise<void> {
  for (const step of installSteps(reason)) {
    try {
      await steps[step]()
    } catch (_) {
      /* one failed step must not stop the rest */
    }
  }
}
