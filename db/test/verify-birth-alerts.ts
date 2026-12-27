// Phone notifications for births: a week ahead and on the day, once each,
// and none when the records say she isn't carrying (src/lib/birthAlerts.ts).
//
//   npm run verify:birth-alerts
import { birthAlerts } from '../../src/lib/birthAlerts.ts'
import { heatAlerts } from '../../src/lib/heatAlerts.ts'

let fails = 0
const check = (label: string, ok: boolean, detail = '') => {
  if (!ok) fails++
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? ' — ' + detail : ''}`)
}
process.env.TZ = 'America/New_York'
const day = (d: string) => new Date(`${d}T12:00:00`)
const iso = (d: string | null) => d && day(d).toISOString()
const sow = (bred: string | null, o: { heat?: string; born?: string; species?: string } = {}) => ({
  farmId: 'F', assetId: 'A', name: 'Rosie', species: o.species ?? 'Pig',
  lastHeat: iso(o.heat ?? null), lastBred: iso(bred), lastBorn: iso(o.born ?? null),
})
// Bred September 1st: 114 days on is December 24th.
const at = (d: string, row = sow('2026-09-01')) => birthAlerts([row], day(d))[0]

console.log('\nA week ahead, and on the day')
check('a week ahead', at('2026-12-17')?.title === 'Rosie is due to farrow in 7 days'
  && at('2026-12-17')?.key === 'F:A:birth-week:2026-12-24', JSON.stringify(at('2026-12-17')))
check('not 8 days ahead', !at('2026-12-16'))
check('on the day', at('2026-12-24')?.title === 'Rosie is due to farrow today', at('2026-12-24')?.title)
check('a day the server missed is still sent', at('2026-12-25')?.title === 'Rosie was due to farrow Thu, Dec 24', at('2026-12-25')?.title)
check('but not days after', !at('2026-12-27'))
const keys = new Set<string>()
for (let i = 0; i < 200; i++) for (const x of birthAlerts([sow('2026-09-01')], new Date(2026, 8, 1 + i, 12))) keys.add(x.key)
check('two alerts in all, run every day', keys.size === 2, [...keys].join())
check('a cow calves', at('2027-06-04', sow('2026-09-01', { species: 'Cattle' }))?.title === 'Rosie is due to calve in 7 days')
check('eggs hatch', at('2026-09-15', sow('2026-09-01', { species: 'Chicken' }))?.title === 'Eggs under Rosie are due to hatch in 7 days')

console.log('\nNone when she isn\'t carrying')
check('back in heat after it: it didn\'t take', !at('2026-12-17', sow('2026-09-01', { heat: '2026-09-22' })))
check('the heat she was bred at doesn\'t count', !!at('2026-12-17', sow('2026-09-01', { heat: '2026-09-02' })))
check('a mare still showing 3 days after she was bred is still expecting',
  at('2027-05-01', sow('2026-06-01', { species: 'Horse', heat: '2026-06-04' }))?.title === 'Rosie is due to foal in 6 days',
  at('2027-05-01', sow('2026-06-01', { species: 'Horse', heat: '2026-06-04' }))?.title)
check('and gets no "may come into heat" while she carries',
  heatAlerts([sow('2026-06-01', { species: 'Horse', heat: '2026-06-04' })], day('2026-07-10')).length === 0)
check('chicks from an earlier clutch don\'t stand for this one',
  !!at('2026-09-15', sow('2026-09-01', { species: 'Chicken', born: '2026-09-03' }))
  && !!at('2026-09-22', sow('2026-09-01', { species: 'Chicken', born: '2026-09-03' })))
check('this clutch hatching a day early does', !at('2026-09-22', sow('2026-09-01', { species: 'Chicken', born: '2026-09-21' })))
check('her young already recorded', !at('2026-12-24', sow('2026-09-01', { born: '2026-12-21' })))
check('last year\'s litter doesn\'t count', !!at('2026-12-24', sow('2026-09-01', { born: '2026-01-10' })))
check('never bred, or no known term', !at('2026-12-17', sow(null)) && !at('2026-12-17', sow('2026-09-01', { species: 'Emu' })))
check('an animal with no heat on record gets no heat alerts', heatAlerts([sow('2026-09-01')], day('2026-09-17')).length === 0)

console.log(fails === 0 ? '\nAll checks passed.\n' : `\n${fails} FAILED\n`)
process.exit(fails ? 1 : 0)
