import { fireEvent, render } from "@testing-library/react"
import { describe, expect, it } from "vitest"

import { FaviconImg } from "./FaviconImg"

const globe = (img: HTMLImageElement) =>
  img.getAttribute("src")?.startsWith("data:image/svg+xml")

describe("FaviconImg: a favicon or the neutral globe, never a broken image", () => {
  it("shows a data favicon as it is, without a referrer", () => {
    const { container } = render(
      <FaviconImg src="data:image/webp;base64,AAA" />
    )
    expect(container.querySelector("img")).toHaveAttribute(
      "src",
      "data:image/webp;base64,AAA"
    )
    expect(container.querySelector("img")).toHaveAttribute(
      "referrerpolicy",
      "no-referrer"
    )
  })

  it("takes a web favicon from the browser's cache for the tab's page, never the URL in the data", () => {
    const { container } = render(
      <FaviconImg
        src="http://127.0.0.1:18080/cgi-bin/luci"
        pageUrl="https://example.com/"
      />
    )
    const src = container.querySelector("img")!.getAttribute("src")!
    expect(src.startsWith(chrome.runtime.getURL("_favicon/"))).toBe(true)
    expect(src).not.toContain("127.0.0.1")
    const noPage = render(
      <FaviconImg src="https://tracker.example/fav?victim=1" />
    )
    expect(globe(noPage.container.querySelector("img")!)).toBe(true)
  })

  it("swaps a favicon that fails to load for the globe", () => {
    const { container } = render(
      <FaviconImg
        src="https://gone.example/favicon.ico"
        pageUrl="https://gone.example/"
      />
    )
    const img = container.querySelector("img")!
    expect(globe(img)).toBe(false)
    fireEvent.error(img)
    expect(globe(img)).toBe(true)
  })

  it.each([
    "moz-extension://uuid/icon.png",
    "chrome://favicon/x",
    "about:logo",
    undefined
  ])("draws the globe for %s, which a page cannot load", (src) => {
    const { container } = render(<FaviconImg src={src} />)
    expect(globe(container.querySelector("img")!)).toBe(true)
  })
})
