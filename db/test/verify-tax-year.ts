// The "for taxes" export: which Schedule F line each kind of purchase and
// sale is suggested for, and that the totals add up (src/lib/taxYear.ts).
//
//   npm run verify:tax-year
import { ASK, expenseLine, incomeLine, lineTotals, taxRows, type MoneyRow } from '../../src/lib/taxYear.ts'

let fails = 0
const check = (label: string, ok: boolean, detail = '') => {
  if (!ok) fails++
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? ' — ' + detail : ''}`)
}
const lot = (kind: string, origin = 'purchased') => ({ itemType: 'lot', kind, origin })

console.log('\nWhat was bought, by Schedule F line')
for (const [kinds, line] of [
  [['Feed', 'Hay', 'Mineral'], 'Line 16'],
  [['Fertilizer', 'Compost'], 'Line 17'],
  [['Seed'], 'Line 26'],
  [['Fuel'], 'Line 19'],
  [['Parts'], 'Line 25'],
  [['Medicine'], 'Line 31'],
  [['Utilities'], 'Line 30'],
  [['Straw', 'Bedding', 'Canning supplies'], 'Line 28'],
] as const) {
  for (const k of kinds) check(`${k} → ${line}`, expenseLine(lot(k)).startsWith(line), expenseLine(lot(k)))
}
check('a vet bill with nothing from Stores (Office call) → line 31',
  expenseLine(lot('Office call', 'service')).startsWith('Line 31'))
check('a shop repair (Oil change) → line 25', expenseLine(lot('Oil change', 'service')).startsWith('Line 25'))
check('a kind of the farm\'s own → line 32, Other', expenseLine(lot('Twine')).startsWith('Line 32'))

console.log('\nWhat the app can\'t decide is left to the preparer')
check('an animal bought', expenseLine({ itemType: 'animal', kind: 'Cattle', origin: null }).includes(ASK))
check('a tractor bought', expenseLine({ itemType: 'equipment', kind: 'Tractor', origin: null }).includes(ASK))
check('building supplies (repair, or a new building?)', expenseLine(lot('Building supplies', 'service')).includes(ASK))
check('improvements', expenseLine(lot('Improvements', 'service')).includes(ASK))
check('an animal sold', incomeLine({ itemType: 'animal', origin: null }).includes(ASK))

console.log('\nWhat was sold')
check('eggs, milk, produce, meat the farm raised → line 2',
  ['Eggs', 'Milk', 'Produce', 'Meat'].every(() => incomeLine({ itemType: 'lot', origin: 'produced' }).startsWith('Line 2')))
check('hay bought and resold → line 1a, ask', incomeLine({ itemType: 'lot', origin: 'purchased' }).startsWith('Line 1a'))

console.log('\nRows and totals')
const row = (o: Partial<MoneyRow>): MoneyRow => ({
  timestamp: '2026-06-01T17:00:00.000Z', type: 'purchase', amount: 0, name: null, item: null,
  itemType: 'lot', kind: null, origin: 'purchased', party: null, project: null, hasReceipt: false, notes: null, ...o,
})
const rows = taxRows([
  row({ amount: 20, item: 'Pig feed', kind: 'Feed', party: 'TSC', hasReceipt: true }),
  row({ amount: 18.5, item: 'Hay', kind: 'Hay' }),
  row({ amount: 300, type: 'sale', item: 'Steer 7', itemType: 'animal', kind: 'Cattle', party: 'Neighbor' }),
  row({ amount: 12.25, type: 'disposition', item: 'Eggs', kind: 'Eggs', origin: 'produced' }),
], (t) => t.slice(0, 10))
check('a purchase is money out, with its receipt marked', rows[0].direction === 'Out' && rows[0].receipt === 'Yes' && rows[1].receipt === 'No')
check('a sale, and eggs sold out of Stores, are money in', rows[2].direction === 'In' && rows[3].direction === 'In' && rows[3].receipt === '')
const t = lineTotals(rows)
const feed = t.find((x) => x.direction === 'Out' && x.line.startsWith('Line 16'))
check('feed and hay add up on line 16', feed?.total === 38.5 && feed?.count === 2, JSON.stringify(feed))
check('money in listed first', t[0].direction === 'In')

console.log(fails === 0 ? '\nAll checks passed.\n' : `\n${fails} FAILED\n`)
process.exit(fails ? 1 : 0)
