/**
 * A year's money for taxes: every purchase and every sale, receipt or not,
 * one row each, with the IRS Schedule F line it usually goes on.
 *
 * Built for whoever does the return: the farm itself copying totals onto
 * Schedule F, a tax company, or a personal preparer checking the
 * suggestions. Extension services recommend records kept by Schedule F
 * line, and a preparer handed them that way spends less time (and
 * charges less) sorting them.
 *
 * The line is a suggestion, labeled as one. Where the answer turns on
 * something the app can't know — an animal bought to resell or to keep
 * breeding, a building repaired or a new one built, equipment that may be
 * depreciated — it says "ask your preparer" rather than guessing. Pure, so
 * db/test/verify-tax-year.ts pins the mapping down.
 */

/** One money row, as the database has it (see yearMoney in db/queries.ts). */
export interface MoneyRow {
  timestamp: string
  /** 'purchase' | 'sale' | 'disposition' (a sale out of Stores). */
  type: string
  amount: number
  /** The record's own name: "Bought Pig feed", "Paid for gates", "Sold". */
  name: string | null
  /** What it was: the lot, animal or machine bought or sold. */
  item: string | null
  itemType: string | null
  /** The lot's kind (material), or an animal's species, or equipment's kind. */
  kind: string | null
  origin: string | null
  party: string | null
  project: string | null
  hasReceipt: boolean
  notes: string | null
}

export const ASK = 'ask your preparer'

const FEED = ['Feed', 'Hay', 'Mineral']
const TREATMENTS = ['Vaccination', 'Deworming', 'Antibiotic', 'Hoof trim', 'Castration', 'Dehorning',
  'Mite treatment', 'Office call', 'Medicine']
const REPAIRS = ['Parts', 'Oil change', 'Filter', 'Tires', 'Repair', 'Inspection', 'Other',
  'Roof', 'Fence repair', 'Gate', 'Paint', 'Electrical', 'Plumbing', 'Cleaning']

/** The Schedule F line a purchase usually goes on. */
export function expenseLine(r: Pick<MoneyRow, 'itemType' | 'kind' | 'origin'>): string {
  const k = r.kind ?? ''
  if (r.itemType === 'animal' || r.itemType === 'group') {
    return `Line 1b if bought to resell; breeding or dairy stock is depreciated — ${ASK}`
  }
  if (r.itemType === 'equipment' || r.itemType === 'structure') {
    return `Line 14, depreciation or section 179 — ${ASK}`
  }
  if (r.itemType === 'land') return `Land isn't deducted — ${ASK}`
  if (FEED.includes(k)) return 'Line 16 — Feed'
  if (['Fertilizer', 'Compost', 'Lime', 'Fertilized'].includes(k)) return 'Line 17 — Fertilizers and lime'
  if (['Seed', 'Seeded'].includes(k)) return 'Line 26 — Seeds and plants'
  if (k === 'Sprayed') return 'Line 11 — Chemicals'
  if (k === 'Fuel') return 'Line 19 — Gasoline, fuel, and oil'
  if (TREATMENTS.includes(k)) return 'Line 31 — Veterinary, breeding, and medicine'
  if (REPAIRS.includes(k)) return 'Line 25 — Repairs and maintenance'
  if (k === 'Building supplies') return `Line 25 — Repairs and maintenance, if it fixed something; if it built something new, depreciated — ${ASK}`
  if (k === 'Improvements') return `Line 14, depreciation — an improvement to the place — ${ASK}`
  if (k === 'Utilities' || k === 'Watered') return 'Line 30 — Utilities'
  if (['Straw', 'Bedding', 'Mulch', 'Canning supplies'].includes(k)) return 'Line 28 — Supplies'
  if (k === 'Registration') return 'Line 29 — Taxes'
  return 'Line 32 — Other expenses'
}

/** The Schedule F line a sale usually goes on. */
export function incomeLine(r: Pick<MoneyRow, 'itemType' | 'origin'>): string {
  if (r.itemType === 'animal' || r.itemType === 'group') {
    return `Line 2 if raised, line 1a if bought to resell; breeding or dairy stock goes on Form 4797 — ${ASK}`
  }
  if (r.origin === 'purchased') return `Line 1a — something bought and resold — ${ASK}`
  return 'Line 2 — Sales of products you raised'
}

export interface TaxRow {
  date: string
  direction: 'Out' | 'In'
  amount: number
  what: string
  kind: string
  line: string
  party: string
  project: string
  receipt: string
  notes: string
}

export function taxRows(rows: MoneyRow[], dateOf: (timestamp: string) => string): TaxRow[] {
  return rows.map((r) => {
    const out = r.type === 'purchase'
    return {
      date: dateOf(r.timestamp),
      direction: out ? 'Out' : 'In',
      amount: Math.round(Number(r.amount) * 100) / 100,
      what: r.item ?? r.name ?? '',
      kind: r.kind ?? '',
      line: out ? expenseLine(r) : incomeLine(r),
      party: r.party ?? '',
      project: r.project ?? '',
      receipt: out ? (r.hasReceipt ? 'Yes' : 'No') : '',
      notes: r.notes ?? '',
    }
  })
}

/** Totals by suggested line, money out and money in, biggest first. */
export function lineTotals(rows: TaxRow[]): { direction: 'Out' | 'In'; line: string; total: number; count: number }[] {
  const m = new Map<string, { direction: 'Out' | 'In'; line: string; total: number; count: number }>()
  for (const r of rows) {
    const key = `${r.direction}|${r.line}`
    const t = m.get(key) ?? { direction: r.direction, line: r.line, total: 0, count: 0 }
    t.total = Math.round((t.total + r.amount) * 100) / 100
    t.count++
    m.set(key, t)
  }
  return [...m.values()].sort((a, b) => (a.direction === b.direction ? b.total - a.total : a.direction === 'In' ? -1 : 1))
}
