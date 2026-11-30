import { describe, expect, it } from "vitest"

import { versionedZipName } from "./zip-name.mjs"

describe("versionedZipName", () => {
  const base = {
    channel: "dev",
    version: "0.2.0",
    commit: "6175506",
    dirty: false,
    target: "chrome-mv3"
  }

  it("names a clean chrome build by channel, version and commit", () => {
    expect(versionedZipName(base)).toBe("flextab-dev-0.2.0-6175506.zip")
  })

  it("marks a build made with uncommitted changes", () => {
    expect(versionedZipName({ ...base, dirty: true })).toBe(
      "flextab-dev-0.2.0-6175506-dirty.zip"
    )
  })

  it("names the browser for non-chrome targets so they do not collide", () => {
    expect(
      versionedZipName({ ...base, channel: "stable", target: "firefox-mv3" })
    ).toBe("flextab-stable-0.2.0-6175506-firefox.zip")
  })
})
