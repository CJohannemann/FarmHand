/**
 * A scanned receipt (lib/receiptScan.ts) turned into what the Buy sheets
 * hold. Pure, so db/test/verify-receipt-scan.ts covers it.
 */
import { didYouMean, type NameUse } from './nameMatch.ts'
import { FOR_STOCK_KINDS, SERVICE_MATERIALS, quickPurchaseName } from './purchaseKinds.ts'
import type { ScanResult } from './receiptScan.ts'

export interface ScanFill {
  cost: string
  kind: string
  /** The kind is off the quick sheet's one-tap list — open "Something else". */
  moreKinds: boolean
  forSpecies: string
  supplier: string
  /** YYYY-MM-DD, or '' when the receipt's date could not be read. */
  date: string
  /** What was bought, from the receipt's items — see scanItemName. */
  name: string
  /** How much was bought, and in which of the farm's units — see scanAmount. */
  amount: string
  unit: string
}

/** How receipts write units, as the farm's unit list writes them. */
const UNIT_ALIASES: Record<string, string> = {
  ea: 'each', each: 'each', pc: 'each', pcs: 'each', piece: 'each', pieces: 'each', unit: 'each',
  units: 'each', ct: 'each', count: 'each', qty: 'each',
  lb: 'lb', lbs: 'lb', pound: 'lb', pounds: 'lb', '#': 'lb',
  oz: 'oz', ounce: 'oz', ounces: 'oz',
  gal: 'gal', gals: 'gal', gallon: 'gal', gallons: 'gal',
  qt: 'qt', qts: 'qt', quart: 'qt', quarts: 'qt',
  pt: 'pt', pint: 'pt', pints: 'pt',
  kg: 'kg', ton: 'ton', tons: 'ton',
}

/** `raw` as one of the farm's `units`, or null if it is none of them. */
export function farmUnit(raw: string | null | undefined, units: string[]): string | null {
  const t = String(raw ?? '').trim().toLowerCase().replace(/\.$/, '')
  if (!t) return null
  const want = UNIT_ALIASES[t] ?? t
  return units.find((u) => u.toLowerCase() === want.toLowerCase()) ?? null
}

/**
 * How much of `kind` a scanned receipt bought: the items of that kind
 * added up — two fuel filters and an oil filter are 3 each. Only when every
 * one of them was read with a quantity in one of the farm's units, and the
 * same unit throughout; otherwise nothing, for the person to fill in,
 * rather than a sum of gallons and pounds that looks right.
 *
 * A part or a bottle with no count printed is one of it. Feed with no
 * quantity is not guessed at: a bag's weight is the whole point there.
 */
export function scanAmount(r: ScanResult, kind: string, units: string[]): { amount: string; unit: string } | null {
  const mine = r.items.filter((i) => (i.kind ?? r.kind) === kind)
  if (!kind || mine.length === 0) return null
  const counted = !FOR_STOCK_KINDS.includes(kind)
  let unit: string | null = null
  let total = 0
  for (const it of mine) {
    const u = farmUnit(it.unit ?? (counted ? 'each' : null), units)
    const q = it.quantity ?? (counted ? 1 : null)
    if (!u || q == null || (unit && u !== unit)) return null
    unit = u
    total += q
  }
  return unit ? { amount: String(Math.round(total * 1000) / 1000), unit } : null
}

/**
 * What a scanned purchase of `kind` is called, from the items read off the
 * receipt: "Fuel filter" for one, "Fuel filter and Oil filter" for two,
 * "Fuel filter and 2 more" for more. Only the items of that kind (or of no
 * kind read) count, so the bolts on a parts receipt don't name the filter.
 * '' for feed, hay and mineral, which keep their shared names (see
 * quickPurchaseName), and when no item was read.
 */
export function scanItemName(r: ScanResult, kind: string): string {
  if (!kind || FOR_STOCK_KINDS.includes(kind)) return ''
  const names = [...new Set(r.items
    .filter((i) => (i.kind ?? r.kind) === kind)
    .map((i) => i.description.trim())
    .filter(Boolean))]
  if (names.length === 0) return ''
  const first = names[0].charAt(0).toUpperCase() + names[0].slice(1)
  const name = names.length === 1 ? first
    : names.length === 2 ? `${first} and ${names[1]}`
    : `${first} and ${names.length - 1} more`
  return name.length <= 60 ? name : `${name.slice(0, 59).trimEnd()}…`
}

/**
 * The quick sheet's fields from a scan. A store already used is written
 * the farm's way ("LOWE'S" → "Lowe's", "Lowes" → "Lowe's"), so a scanned
 * receipt never starts a second spelling. Anything not read is left blank
 * for the person to fill in.
 */
export function quickFillFromScan(
  r: ScanResult, opts: { quickKinds: string[]; stores: NameUse[]; units?: string[] },
): ScanFill {
  const store = r.store
    ? opts.stores.find((s) => s.name.toLowerCase() === r.store!.toLowerCase())?.name
      ?? didYouMean(r.store, opts.stores) ?? r.store
    : ''
  const kind = r.kind ?? ''
  return {
    cost: r.total != null ? r.total.toFixed(2) : '',
    kind,
    moreKinds: !!kind && !opts.quickKinds.includes(kind),
    forSpecies: kind && FOR_STOCK_KINDS.includes(kind) ? r.forSpecies ?? '' : '',
    supplier: store,
    date: r.date ?? '',
    name: scanItemName(r, kind),
    ...(SERVICE_MATERIALS.includes(kind) ? null : scanAmount(r, kind, opts.units ?? []))
      ?? { amount: '', unit: '' },
  }
}

/** One line of the detailed sheet — the same shape BuyForm keeps. */
export interface ScanLine {
  material: string
  category: string
  name: string
  amount: string
  unit: string
  cost: string
}

/**
 * Whether a receipt holds more than one kind of thing — feed and a water
 * heater — and so is worth splitting into lines rather than saved as one.
 */
export function isMixed(r: ScanResult): boolean {
  return new Set(r.items.map((i) => i.kind).filter(Boolean)).size > 1
}

/**
 * At most this many lines of one kind are listed one by one; more than that
 * and the kind goes on one line, the way building supplies always do —
 * thirty lines of screws and fittings would only be more to check.
 */
const MAX_ITEM_LINES = 8

/** Whether a kind's items are listed one by one, or as one line. */
const itemized = (kind: string) => !FOR_STOCK_KINDS.includes(kind) && !SERVICE_MATERIALS.includes(kind)

const capitalized = (t: string) => t.charAt(0).toUpperCase() + t.slice(1)

/**
 * The detailed sheet's lines for a scanned receipt.
 *
 * Parts, medicine, fuel and the like: one line per item, each with its own
 * quantity and price, so a receipt for two M806419 oil filters and one
 * RE45864 is two purchases in Stores — "Oil filter M806419, 2 each" and
 * "Oil filter RE45864, 1 each" — not one "3 each" nobody can tell apart.
 * The same item on two lines of the receipt is one line here.
 *
 * Feed, hay and mineral: one line per kind, under the name the Feed picker
 * lists ("Pig feed"). Building supplies and other money-spent kinds: one
 * line per kind too; they never sit in Stores to be told apart. So does any
 * kind with more than MAX_ITEM_LINES items.
 *
 * In the receipt's own order, so the lines can be checked against the
 * paper. Items whose kind wasn't read go with the receipt's own kind.
 *
 * The lines share out the receipt's total, tax included, in proportion to
 * what each came to, so they add up to what was paid to the cent; the last
 * line takes the rounding.
 *
 * `everyItem` lists every item on its own whatever its kind — for taking
 * one out (something picked up for someone else) when it would otherwise
 * be inside a grouped line.
 */
export function linesFromScan(
  r: ScanResult, units: string[] = [], opts: { everyItem?: boolean } = {},
): ScanLine[] {
  const priced = r.items
    .map((it) => ({ ...it, kind: it.kind ?? r.kind }))
    .filter((it): it is typeof it & { kind: string; amount: number } => !!it.kind && it.amount != null)
  const perKind = new Map<string, Set<string>>()
  for (const it of priced) {
    const set = perKind.get(it.kind) ?? new Set()
    set.add(it.description.trim().toLowerCase())
    perKind.set(it.kind, set)
  }
  const oneByOne = (k: string) => opts.everyItem
    || (itemized(k) && (perKind.get(k)?.size ?? 0) <= MAX_ITEM_LINES)

  const groups = new Map<string, { kind: string; items: typeof priced; sum: number }>()
  for (const it of priced) {
    const key = oneByOne(it.kind) ? `${it.kind}|${it.description.trim().toLowerCase()}` : it.kind
    const g = groups.get(key) ?? { kind: it.kind, items: [], sum: 0 }
    g.items.push(it)
    g.sum += it.amount
    groups.set(key, g)
  }
  const list = [...groups.values()]
  const sum = list.reduce((t, g) => t + g.sum, 0)
  if (list.length === 0 || sum <= 0) return []
  const total = r.total ?? sum
  let left = Math.round(total * 100)
  return list.map((g, i) => {
    const cents = i === list.length - 1 ? left : Math.round((g.sum / sum) * total * 100)
    left -= cents
    const k = g.kind
    const species = FOR_STOCK_KINDS.includes(k) ? r.forSpecies ?? '' : ''
    const single = oneByOne(k)
    const name = single ? capitalized(g.items[0].description.trim()) : quickPurchaseName(k, species, scanItemName(r, k))
    const howMuch = SERVICE_MATERIALS.includes(k) ? null
      : scanAmount(single ? { ...r, kind: k, items: g.items } : r, k, units)
    return {
      material: k, category: species, name,
      ...howMuch ?? { amount: '', unit: 'lb' },
      cost: (cents / 100).toFixed(2),
    }
  })
}
