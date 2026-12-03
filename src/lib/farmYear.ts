/**
 * Which year a record belongs to, on the farm's own clock.
 *
 * Timestamps are stored in UTC, and the year was read straight off them
 * (substr(timestamp, 1, 4)) — so a sale typed in at 8 p.m. on New Year's
 * Eve in Kentucky (1 a.m. January 1st in UTC) was filed under next year in
 * Records, in Receipts and in the tax-year export, while Analytics, on the
 * phone's own clock, said this year.
 *
 * SQLite's strftime() can shift a timestamp before reading its year, and
 * only the year boundary matters here: January 1st, when no US time zone is
 * on daylight saving. So one offset — the farm's offset from UTC on January
 * 1st — files every record in the right year, summer ones included (a few
 * hours' shift in July never crosses a year).
 */

/** Minutes the farm's clock is ahead of UTC on January 1st (negative west of Greenwich). */
export function januaryOffsetMinutes(timeZone: string, year = new Date().getFullYear()): number {
  try {
    const name = new Intl.DateTimeFormat('en-US', { timeZone, timeZoneName: 'longOffset' })
      .formatToParts(new Date(Date.UTC(year, 0, 1, 12)))
      .find((p) => p.type === 'timeZoneName')?.value ?? ''
    const m = name.match(/GMT([+-])(\d{1,2})(?::(\d{2}))?/)
    if (!m) return 0 // "GMT" itself
    return (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3] ?? 0))
  } catch {
    return 0 // an unknown zone: UTC, as before
  }
}

/** The strftime() modifier that moves a UTC timestamp onto the farm's clock: '-300 minutes'. */
export function yearShiftModifier(timeZone: string): string {
  return `${januaryOffsetMinutes(timeZone)} minutes`
}

/**
 * SQL for a log's farm-clock year, given the modifier as parameter `$n`.
 * Falls back to the plain UTC year for a timestamp strftime can't read.
 */
export const farmYearSql = (col: string, param: string) =>
  `coalesce(strftime('%Y', ${col}, ${param}), substr(${col}, 1, 4))`

/** A timestamp's date (YYYY-MM-DD) on the farm's clock, not UTC's. */
export function farmDate(timestamp: string, timeZone: string): string {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' })
      .format(new Date(timestamp))
  } catch {
    return timestamp.slice(0, 10)
  }
}
