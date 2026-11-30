import { execFileSync } from "node:child_process"

/**
 * The versioned name a build zip is also kept under, so a later build never
 * replaces an earlier one: flextab-<channel>-<version>-<commit>[-dirty][-<browser>].zip.
 * Chrome is the default browser and is left out of the name.
 */
export function versionedZipName({ channel, version, commit, dirty, target }) {
  const browser = target.split("-")[0]
  const parts = ["flextab", channel, version, commit]
  if (dirty) parts.push("dirty")
  if (browser !== "chrome") parts.push(browser)
  return `${parts.join("-")}.zip`
}

/** The checkout's short commit and whether it has uncommitted changes. */
export function gitState(cwd) {
  const git = (...args) =>
    execFileSync("git", args, { cwd, encoding: "utf8" }).trim()
  return {
    commit: git("rev-parse", "--short", "HEAD"),
    dirty: git("status", "--porcelain") !== ""
  }
}
