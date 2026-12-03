// Which year a record is filed under: the farm's own, not UTC's. A sale
// typed in at 8 p.m. on New Year's Eve in Kentucky is 1 a.m. January 1st in
// UTC, and was filed under next year in Records, Receipts and the tax
// export (src/lib/farmYear.ts).
//
//   npm run verify:farm-year
import { DatabaseSync } from 'node:sqlite'
import { farmDate, farmYearSql, januaryOffsetMinutes, yearShiftModifier } from '../../src/lib/farmYear.ts'

let fails = 0
const check = (label: string, ok: boolean, detail = '') => {
  if (!ok) fails++
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? ' — ' + detail : ''}`)
}

console.log('\nThe farm\'s offset on January 1st')
check('Kentucky (Eastern): 5 hours behind', januaryOffsetMinutes('America/New_York', 2026) === -300)
check('Central', januaryOffsetMinutes('America/Chicago', 2026) === -360)
check('Mountain, and Arizona (no daylight saving) the same in January',
  januaryOffsetMinutes('America/Denver', 2026) === -420 && januaryOffsetMinutes('America/Phoenix', 2026) === -420)
check('Pacific', januaryOffsetMinutes('America/Los_Angeles', 2026) === -480)
check('Hawaii', januaryOffsetMinutes('Pacific/Honolulu', 2026) === -600)
check('UTC itself', januaryOffsetMinutes('UTC', 2026) === 0)
check('a half-hour zone', januaryOffsetMinutes('Asia/Kolkata', 2026) === 330)
check('an unknown zone falls back to UTC', januaryOffsetMinutes('Not/AZone', 2026) === 0)

console.log('\nNew Year\'s Eve, in the database')
{
  const db = new DatabaseSync(':memory:')
  const year = (t: string, tz: string) =>
    (db.prepare(`select ${farmYearSql('?1', '?2')} as y`).get(t, yearShiftModifier(tz)) as { y: string }).y
  const ky = 'America/New_York'
  check('8 p.m. Dec 31 in Kentucky stays this year', year('2027-01-01T01:00:00.000Z', ky) === '2026')
  check('11:59 p.m. too', year('2027-01-01T04:59:00.000Z', ky) === '2026')
  check('and 12:01 a.m. Jan 1 is next year', year('2027-01-01T05:01:00.000Z', ky) === '2027')
  check('a synced timestamp (+00:00) the same', year('2027-01-01T01:00:00+00:00', ky) === '2026')
  check('summer is untouched by daylight saving', year('2026-07-04T03:30:00.000Z', ky) === '2026')
  check('a timestamp it can\'t read falls back to its UTC year', year('2027-01-01 05:01:00+00', ky) === '2027')
  check('Pacific New Year\'s Eve at 10 p.m.', year('2027-01-01T06:00:00.000Z', 'America/Los_Angeles') === '2026')
}

console.log('\nDates on receipts and in the export')
check('a New Year\'s Eve evening receipt is dated the 31st',
  farmDate('2027-01-01T01:00:00.000Z', 'America/New_York') === '2026-12-31', farmDate('2027-01-01T01:00:00.000Z', 'America/New_York'))
check('noon is the same day either way', farmDate('2026-11-20T17:00:00.000Z', 'America/New_York') === '2026-11-20')

console.log(fails === 0 ? '\nAll checks passed.\n' : `\n${fails} FAILED\n`)
process.exit(fails ? 1 : 0)
