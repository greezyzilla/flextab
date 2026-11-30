import { describe, expect, it } from "vitest"

import { waitText } from "./waitText"

describe("waitText", () => {
  it.each([
    [0, "0s"],
    [42, "42s"],
    [60, "60s"],
    [119, "119s"],
    [120, "2 min"],
    [121, "3 min"],
    [3599, "60 min"],
    [3600, "1 h"],
    [3601, "2 h"],
    [86399, "24 h"]
  ])("%is reads as %s", (secs, want) => {
    expect(waitText(secs)).toBe(want)
  })
})
