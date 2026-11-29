import { chromeFaviconUrl } from "~src/utils/favicon";

// Where a favicon may be loaded from (TASK-147, pentest 2026-11-29). Favicon
// URLs come from tab data, and tab data can come from a backup, an import or a
// share: an <img> on that URL makes the extension page request it on every
// render, with no click. Pointed at the device or its network (127.0.0.1, a
// router at 192.168.0.1, a metadata address), that is a blind request into the
// local network; pointed at a tracker, it reports who opened the space and when.
// Filtering hosts cannot stop the tracker, which is an ordinary public host, so
// a favicon URL from the data is never requested at all.

/**
 * The image to show for a tab's favicon, or null for the fallback icon.
 * - An image data URL is shown as it is: it loads nothing. Tabs captured in
 *   Chrome are stored that way, and Firefox already hands extensions a tab's
 *   favicon as a data URL (`tabs.favIconUrl`, made by its FaviconLoader).
 * - In Chrome, a web favicon is taken from the browser's own favicon cache for
 *   the tab's page (`_favicon/`, same-origin for the extension).
 * - Anything else gets the fallback: in Firefox a web favicon URL can only
 *   have come from data captured elsewhere, such as a share or an import.
 */
export function faviconSource(src?: string, pageUrl?: string): string | null {
  if (!src) return null;
  if (/^data:image\//i.test(src)) return src;
  if (!/^https?:\/\//i.test(src)) return null;
  return chromeFaviconUrl(pageUrl);
}
