import { useState } from "react"

import { faviconSource } from "~src/lib/faviconSource"

// Neutral globe (lucide "globe"): a missing favicon is not an error, so the
// fallback must not look like an alert.
const FALLBACK_ICON =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%23888' stroke-width='1.75' stroke-linecap='round' stroke-linejoin='round'%3E%3Ccircle cx='12' cy='12' r='10'/%3E%3Cpath d='M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20'/%3E%3Cpath d='M2 12h20'/%3E%3C/svg%3E"

/**
 * A tab's favicon. `pageUrl` is the tab's own address: where the browser keeps
 * a favicon cache, the icon comes from there instead of the URL in the data
 * (see faviconSource for why a stored favicon URL is never trusted).
 */
export function FaviconImg({
  src,
  pageUrl,
  alt,
  className = "w-5 h-5"
}: {
  src?: string
  pageUrl?: string
  alt?: string
  className?: string
}) {
  const [error, setError] = useState(false)

  const source = error ? null : faviconSource(src, pageUrl)

  return (
    <img
      src={source ?? FALLBACK_ICON}
      alt={alt || ""}
      className={className}
      referrerPolicy="no-referrer"
      onError={() => setError(true)}
    />
  )
}
