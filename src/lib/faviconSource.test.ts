import { afterEach, describe, expect, it, vi } from "vitest"

import { faviconSource } from "./faviconSource"

const asFirefox = () => {
  ;(chrome.runtime as { getBrowserInfo?: unknown }).getBrowserInfo = vi.fn()
}
afterEach(() => {
  delete (chrome.runtime as { getBrowserInfo?: unknown }).getBrowserInfo
})

// Every address form the pentest reached (findings 6 and 18), plus a tracker.
const hostile = [
  "http://127.0.0.1:18080/f.ico",
  "http://localhost/f.ico",
  "http://[::1]/f.ico",
  "http://router.localhost/f.ico",
  "http://192.168.0.1/cgi-bin/luci/;stok=/admin/dns?host=evil",
  "http://10.0.1.13:18443/",
  "http://169.254.169.254/latest",
  "http://[::ffff:127.0.0.1]/",
  "http://2130706433/",
  "https://tracker.example/fav-track?victim=171"
]

describe("faviconSource: a favicon URL from tab data is never requested", () => {
  it("shows an image data URL as it is and nothing else that is not the web", () => {
    expect(faviconSource("data:image/webp;base64,AAA")).toBe(
      "data:image/webp;base64,AAA"
    )
    expect(faviconSource("DATA:image/png;base64,AAA")).toBe(
      "DATA:image/png;base64,AAA"
    )
    for (const src of [
      undefined,
      "",
      "data:text/html,<b>",
      "chrome://favicon/x",
      "javascript:alert(1)",
      "file:///etc/passwd",
      "not a url"
    ])
      expect(faviconSource(src, "https://example.com/")).toBeNull()
  })

  it.each(hostile)(
    "in Chrome, shows the browser's cached icon for the tab's page instead of %s",
    (src) => {
      const shown = faviconSource(src, "https://example.com/page")!
      expect(shown.startsWith(chrome.runtime.getURL("_favicon/"))).toBe(true)
      expect(new URL(shown).searchParams.get("pageUrl")).toBe(
        "https://example.com/page"
      )
      expect(shown).not.toContain(new URL(src).host)
    }
  )

  it.each(hostile)(
    "in Chrome without a web page to ask about, draws the fallback for %s",
    (src) => {
      expect(faviconSource(src)).toBeNull()
      expect(faviconSource(src, "chrome://newtab")).toBeNull()
    }
  )

  it.each(hostile)("in Firefox, draws the fallback for %s", (src) => {
    asFirefox()
    expect(faviconSource(src, "https://example.com/")).toBeNull()
  })

  it("in Firefox, shows the data URL the browser gave for the tab", () => {
    asFirefox()
    expect(
      faviconSource("data:image/svg+xml;base64,PHN2Zz4=", "https://github.com/")
    ).toBe("data:image/svg+xml;base64,PHN2Zz4=")
  })
})
