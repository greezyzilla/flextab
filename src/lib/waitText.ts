/**
 * A wait the server asked for (retry_after, in seconds), in the unit a person
 * would read: 42s, 90s, 5 min, 3 h (seconds under two minutes, so a
 * countdown never jumps from 2 min to 119s). An address may be held for up to a day.
 */
export function waitText(secs: number): string {
  if (secs < 120) return `${secs}s`
  if (secs < 3600) return `${Math.ceil(secs / 60)} min`
  return `${Math.ceil(secs / 3600)} h`
}
