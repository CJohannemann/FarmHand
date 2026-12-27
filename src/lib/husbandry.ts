import type { Purpose } from './tiles'

/**
 * The words a farm actually uses for its animals.
 *
 * "Male/Female" is technically correct and useless in a barn: a steer and a
 * bull are both male cattle and are not remotely the same animal, and the
 * distinction (intact, castrated, has it calved yet) is exactly what a
 * stockman records. These terms are also strictly species-bound — a cow is
 * never a gilt — so the list has to follow whatever species is picked
 * rather than offering one flat set.
 *
 * Ordered male-then-female-then-young within each species, which is the
 * order these are usually rattled off, and keeps the intact/castrated pair
 * adjacent where one exists.
 */
export const SEX_TERMS: Record<string, string[]> = {
  Cattle:  ['Bull', 'Steer', 'Cow', 'Heifer', 'Calf'],
  Pig:     ['Boar', 'Barrow', 'Sow', 'Gilt', 'Piglet'],
  Sheep:   ['Ram', 'Wether', 'Ewe', 'Lamb'],
  Goat:    ['Buck', 'Wether', 'Doe', 'Doeling', 'Kid'],
  Horse:   ['Stallion', 'Gelding', 'Mare', 'Filly', 'Colt', 'Foal'],
  Rabbit:  ['Buck', 'Doe', 'Kit'],
  Chicken: ['Rooster', 'Cockerel', 'Hen', 'Pullet', 'Chick'],
  Duck:    ['Drake', 'Duck', 'Duckling'],
  Goose:   ['Gander', 'Goose', 'Gosling'],
  Turkey:  ['Tom', 'Hen', 'Poult'],
  Quail:   ['Cock', 'Hen', 'Chick'],
}

/**
 * Anything not on the list — including a species the farm typed in itself —
 * still gets asked, just in plain terms. Better than hiding the question.
 */
export const GENERIC_SEX_TERMS = ['Female', 'Male']

export function sexTermsFor(species: string | undefined | null): string[] {
  return SEX_TERMS[String(species ?? '')] ?? GENERIC_SEX_TERMS
}

/**
 * Species whose plural isn't the singular plus an "s".
 *
 * Two of the seeded species are already plural ("five Cattles" reads as a
 * typo, because it is one), and Goose is irregular outright. Quail takes
 * the unmarked plural the way farms actually say it — "we run 200 quail".
 */
const PLURAL_SPECIES: Record<string, string> = {
  Cattle: 'Cattle', Sheep: 'Sheep', Goose: 'Geese', Quail: 'Quail',
  Bison: 'Bison', Elk: 'Elk', Deer: 'Deer', Fish: 'Fish', Swine: 'Swine',
}

/**
 * "Pigs", "Geese", "Cattle" — for a heading or a count that names a whole
 * species at once. A farm-invented species falls back to plus-"s", which is
 * right often enough and never mangles what was typed beyond recognition.
 */
export function pluralSpecies(species: string): string {
  const known = PLURAL_SPECIES[species]
  if (known) return known
  return species.endsWith('s') ? species : `${species}s`
}

/**
 * Only the terms breeding actually cares about — a steer or a wether is
 * just as male as a bull or a ram, but neither can sire anything, so
 * "male" alone is the wrong question for a Sire picker. Juvenile terms
 * (Calf, Piglet, Foal...) and anything not listed here are left
 * unclassified on purpose: an unset or not-yet-obvious sex shouldn't
 * quietly disappear from both pickers just because nobody's settled it
 * yet, the way a definite wrong sex should.
 */
const SEX_ROLE: Record<string, Record<string, 'sire' | 'dam' | 'neither'>> = {
  Cattle:  { Bull: 'sire', Steer: 'neither', Cow: 'dam', Heifer: 'dam' },
  Pig:     { Boar: 'sire', Barrow: 'neither', Sow: 'dam', Gilt: 'dam' },
  Sheep:   { Ram: 'sire', Wether: 'neither', Ewe: 'dam' },
  Goat:    { Buck: 'sire', Wether: 'neither', Doe: 'dam', Doeling: 'dam' },
  Horse:   { Stallion: 'sire', Gelding: 'neither', Mare: 'dam', Filly: 'dam', Colt: 'sire' },
  Rabbit:  { Buck: 'sire', Doe: 'dam' },
  Chicken: { Rooster: 'sire', Cockerel: 'sire', Hen: 'dam', Pullet: 'dam' },
  Duck:    { Drake: 'sire', Duck: 'dam' },
  Goose:   { Gander: 'sire', Goose: 'dam' },
  Turkey:  { Tom: 'sire', Hen: 'dam' },
  Quail:   { Cock: 'sire', Hen: 'dam' },
}

/** Whether a sex term (for a given species) could be a sire, a dam, or neither — unknown if unclassified. */
export function sexRole(
  species: string | undefined | null, sex: string | undefined | null,
): 'sire' | 'dam' | 'neither' | 'unknown' {
  if (!sex) return 'unknown'
  const bySpecies = SEX_ROLE[String(species ?? '')]?.[sex]
  if (bySpecies) return bySpecies
  // A species outside SEX_TERMS falls back to the plain "Female"/"Male"
  // chips (GENERIC_SEX_TERMS) — those are the terms to recognize here too.
  if (sex === 'Female') return 'dam'
  if (sex === 'Male') return 'sire'
  return 'unknown'
}

/**
 * What a purpose is called for a given species. Cattle raised for meat are
 * beef, not "meat"; sheep are lamb; birds kept for eggs are layers. The
 * generic word is only right when nothing more specific exists, or when the
 * species is unknown (a custom entry someone typed under a category).
 */
const PURPOSE_BY_SPECIES: Record<string, Partial<Record<Purpose, string>>> = {
  Cattle:  { meat: 'Beef' },
  Sheep:   { meat: 'Lamb' },
  Chicken: { eggs: 'Layers', meat: 'Broilers' },
}

const GENERIC_PURPOSE: Record<Purpose, string> = {
  eggs: 'Eggs', meat: 'Meat', dairy: 'Dairy', wool: 'Wool',
}

export function purposeLabel(purpose: Purpose, species?: string | null): string {
  return PURPOSE_BY_SPECIES[String(species ?? '')]?.[purpose] ?? GENERIC_PURPOSE[purpose]
}

/** For the species cards on the Stock screen. */
const SPECIES_GLYPH: Record<string, string> = {
  Cattle: '🐄', Pig: '🐖', Sheep: '🐑', Goat: '🐐', Horse: '🐴', Rabbit: '🐇',
  Chicken: '🐔', Duck: '🦆', Goose: '🦢', Turkey: '🦃', Quail: '🐦',
  Honeybee: '🐝', Alpaca: '🦙', Llama: '🦙', Donkey: '🫏',
}

export function speciesGlyph(species: string | null): string {
  return SPECIES_GLYPH[String(species ?? '')] ?? '🐾'
}

/** For the Equipment card — a tractor is the closest thing a farm has to a default implement. */
const EQUIPMENT_GLYPH: Record<string, string> = {
  Tractor: '🚜', Attachment: '🔧', Vehicle: '🚗', Other: '🛠️',
}

export function equipmentGlyph(kind: string | null): string {
  return EQUIPMENT_GLYPH[String(kind ?? '')] ?? '🚜'
}

/* ------------------------------------------------------------- breeding */

export interface Gestation {
  /** Days from the breeding (or from setting eggs) to the young arriving. */
  days: number
  /** The same span in the words a stockman actually uses. */
  phrase: string
  /** A sow is pregnant; a hen is just sitting on eggs. */
  kind: 'gestation' | 'incubation'
  /** The verb for the event — "due to farrow", not "due to give birth". */
  verb: string
}

/**
 * How long each species carries, in days.
 *
 * These are the working averages a farm plans around, not a claim to the
 * hour: a sow really does go "three months, three weeks and three days"
 * (114), a cow lands around 283, a ewe around 147. Anything under a week
 * either side of the date is ordinary, which is why the Due date is shown
 * with that caveat attached rather than as a deadline.
 *
 * Birds are here too, measured from the day the eggs were set rather than
 * from any mating — the arithmetic a farm wants is identical ("when do
 * these hatch"), the biology is not, so `kind` keeps the wording honest.
 *
 * A species absent from this table (anything a farm typed in itself) simply
 * gets no due-date arithmetic offered — a made-up number would be worse
 * than no number.
 */
export const GESTATION: Record<string, Gestation> = {
  Cattle:  { days: 283, phrase: 'about 9 months',                  kind: 'gestation',   verb: 'calve' },
  Pig:     { days: 114, phrase: '3 months, 3 weeks and 3 days',    kind: 'gestation',   verb: 'farrow' },
  Sheep:   { days: 147, phrase: 'about 5 months',                  kind: 'gestation',   verb: 'lamb' },
  Goat:    { days: 150, phrase: 'about 5 months',                  kind: 'gestation',   verb: 'kid' },
  Horse:   { days: 340, phrase: 'about 11 months',                 kind: 'gestation',   verb: 'foal' },
  Donkey:  { days: 365, phrase: 'about 12 months',                 kind: 'gestation',   verb: 'foal' },
  Rabbit:  { days: 31,  phrase: 'about a month',                   kind: 'gestation',   verb: 'kindle' },
  Alpaca:  { days: 335, phrase: 'about 11 months',                 kind: 'gestation',   verb: 'give birth' },
  Llama:   { days: 350, phrase: 'about 11 and a half months',      kind: 'gestation',   verb: 'give birth' },
  Bison:   { days: 285, phrase: 'about 9 and a half months',       kind: 'gestation',   verb: 'calve' },
  Chicken: { days: 21,  phrase: '3 weeks',                         kind: 'incubation',  verb: 'hatch' },
  Duck:    { days: 28,  phrase: '4 weeks',                         kind: 'incubation',  verb: 'hatch' },
  Goose:   { days: 30,  phrase: 'about a month',                   kind: 'incubation',  verb: 'hatch' },
  Turkey:  { days: 28,  phrase: '4 weeks',                         kind: 'incubation',  verb: 'hatch' },
  Quail:   { days: 17,  phrase: 'about 17 days',                   kind: 'incubation',  verb: 'hatch' },
}

export function gestationFor(species: string | undefined | null): Gestation | null {
  return GESTATION[String(species ?? '')] ?? null
}

/**
 * When the young are expected, or null for a species with no known term.
 *
 * Fixed at noon, the same hour EditAsset writes a birthday at: adding
 * whole days to a midnight timestamp lands on the previous evening the
 * moment a daylight-saving boundary falls inside a nine-month gestation,
 * and "due Jan 2" quietly becoming "due Jan 1" is exactly the kind of
 * silent off-by-one a farmer would never think to check for.
 */
export function dueDate(
  bredOn: Date | string, species: string | undefined | null,
): Date | null {
  const term = gestationFor(species)
  if (!term) return null
  const from = new Date(bredOn)
  if (Number.isNaN(from.getTime())) return null
  const due = new Date(from.getFullYear(), from.getMonth(), from.getDate() + term.days, 12)
  return due
}

/**
 * Whole days from today to `due` — negative once it's past. Both ends are
 * flattened to local midnight first, so "tomorrow" is 1 whether it's read
 * at breakfast or at midnight, rather than rounding off a part-day.
 */
export function daysUntil(due: Date, from: Date = new Date()): number {
  const a = new Date(from.getFullYear(), from.getMonth(), from.getDate()).getTime()
  const b = new Date(due.getFullYear(), due.getMonth(), due.getDate()).getTime()
  return Math.round((b - a) / 86_400_000)
}

/**
 * The countdown beside a due date: "in 12 days", "today", "3 days overdue".
 *
 * Weeks and months are deliberately not used — a sow due "in 3 months" is
 * no help to somebody deciding whether the farrowing pen needs bedding
 * this week. Past due says "overdue" rather than "3 days ago": the date
 * hasn't merely passed, the animal is still carrying.
 */
export function dueLabel(days: number): string {
  if (days === 0) return 'today'
  if (days === 1) return 'tomorrow'
  if (days > 0) return `in ${days} days`
  return days === -1 ? '1 day overdue' : `${-days} days overdue`
}

/**
 * Whether a breeding is still worth showing as "expecting".
 *
 * A breeding log is history and stays in the log forever, but the panel
 * built on it has to stop at some point: either she delivered (and the
 * births got recorded as their own animals) or she never settled, and
 * neither outcome is something the app can be sure of on its own. Two
 * weeks past due is long enough to cover a genuinely late birth and short
 * enough that nothing sits there claiming a cow is pregnant a year on.
 */
export const OVERDUE_GRACE_DAYS = 14

/**
 * How much warning a birth gets on the Today screen: a month, or the whole
 * term where that is shorter than a month.
 *
 * A sow bred today is due in 114 days, and a chore list that says so from
 * day one is a chore list nobody reads. A month is about when a farm
 * starts doing something about it — bedding the farrowing pen, moving her
 * up — and for a clutch of eggs, three weeks IS the whole story, so the
 * shorter term wins rather than being rounded up to a month it never had.
 */
export function leadDays(term: Gestation): number {
  return Math.min(30, term.days)
}

/**
 * A breeding turned into a due date, or null if it is not worth showing
 * yet (or any more).
 *
 * Takes anything carrying a species and a breeding date — a row out of
 * expectedBirths(), typically — and hands back the same object with the
 * arithmetic attached, so the caller keeps whatever else it was carrying
 * (a name, an id, the sire) without this having to know about any of it.
 */
export function upcomingBirth<T extends { species: string | null; bredOn: string }>(
  row: T, now: Date = new Date(),
): (T & { due: Date; days: number; term: Gestation }) | null {
  const term = gestationFor(row.species)
  if (!term) return null
  const due = dueDate(row.bredOn, row.species)
  if (!due) return null
  const days = daysUntil(due, now)
  if (days > leadDays(term)) return null
  // Past this, she either delivered or never settled — see OVERDUE_GRACE_DAYS.
  if (days < -OVERDUE_GRACE_DAYS) return null
  return { ...row, due, days, term }
}

/**
 * "Pigs carry 3 months, 3 weeks and 3 days." / "Chicken eggs take 3 weeks
 * to hatch." — the one line that says where a due date came from, so it
 * reads as arithmetic the farm can check rather than a number the app
 * produced out of nowhere.
 */
export function gestationSentence(species: string): string | null {
  const term = gestationFor(species)
  if (!term) return null
  return term.kind === 'incubation'
    ? `${species} eggs take ${term.phrase} to hatch.`
    : `${pluralSpecies(species)} carry ${term.phrase}.`
}

/* ----------------------------------------------------------------- heat */

/**
 * How often a female comes back into heat when she isn't bred, in days:
 * the working figures a farm plans around. A cow, a sow, a doe goat and a
 * mare run about three weeks, a ewe a little less, a jenny a little more.
 * Individuals vary by a day or two either way, which is why the dates built
 * on these are "around", never "on".
 *
 * Left out on purpose: rabbits, alpacas and llamas ovulate when bred rather
 * than on a cycle, and birds don't have heats at all. A species missing
 * here gets no In heat button rather than a made-up date.
 */
export const HEAT_CYCLE: Record<string, { days: number; phrase: string }> = {
  Cattle: { days: 21, phrase: 'about every 3 weeks' },
  Bison:  { days: 21, phrase: 'about every 3 weeks' },
  Pig:    { days: 21, phrase: 'about every 3 weeks' },
  Goat:   { days: 21, phrase: 'about every 3 weeks' },
  Horse:  { days: 21, phrase: 'about every 3 weeks' },
  Sheep:  { days: 17, phrase: 'about every 17 days' },
  Donkey: { days: 23, phrase: 'about every 3 weeks' },
}

export function heatCycleFor(species: string | undefined | null): { days: number; phrase: string } | null {
  return HEAT_CYCLE[String(species ?? '')] ?? null
}

/** "Cows come into heat about every 3 weeks." */
export function heatSentence(species: string): string | null {
  const c = heatCycleFor(species)
  return c ? `${pluralSpecies(species)} come into heat ${c.phrase}.` : null
}

/** `from` plus `days`, at noon — see dueDate for why noon. */
const addDays = (from: Date | string, days: number): Date | null => {
  const d = new Date(from)
  if (Number.isNaN(d.getTime())) return null
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + days, 12)
}

/**
 * How many days before an expected heat Today starts showing it (and the
 * phone notification goes out — see lib/heatAlerts.ts), and how long
 * after. A week ahead is time to plan: have the bull in, book the AI tech,
 * move her up. After the date, a heat lasts a day or two and comes a day
 * or two late, so she stays listed while she still wants watching.
 */
export const HEAT_LEAD_DAYS = 7
export const HEAT_GRACE_DAYS = 2

/**
 * Whether a heat came late enough after a breeding to mean it didn't take.
 *
 * A heat lasts: two or three days in a sow, up to a week in a mare. One
 * written down a few days after she was bred is still the heat she was
 * bred at. A breeding that failed shows a cycle later, so only a heat more
 * than half a cycle on counts as coming back.
 */
export function cameBackIntoHeat(species: string | null, heat: string | Date, bred: string | Date): boolean {
  return daysUntil(new Date(heat), new Date(bred)) > (heatCycleFor(species)?.days ?? 21) / 2
}

/** Her latest heat or breeding — what a stop applies to. Null with neither. */
export function lastHeatEvent(row: { lastHeat: string | null; lastBred: string | null }): string | null {
  const both = [row.lastHeat, row.lastBred].filter((t): t is string => !!t)
  return both.sort((a, b) => new Date(b).getTime() - new Date(a).getTime())[0] ?? null
}

/**
 * Whether somebody stopped her reminders. `heatStopped` holds the heat or
 * breeding they were stopped after (lastHeatEvent then), not the moment of
 * the tap, so a heat or a breeding recorded later starts them again by
 * itself: stopping says "not this time round", never "not ever".
 */
export function heatRemindersStopped(
  row: { lastHeat: string | null; lastBred: string | null; heatStopped?: string | null },
): boolean {
  const last = lastHeatEvent(row)
  return !!row.heatStopped && !!last && new Date(last).getTime() <= new Date(row.heatStopped).getTime()
}

/**
 * What to watch her for next, from her last recorded heat and her last
 * breeding:
 *
 *   - 'return' — she was bred at (or after) her last heat (cameBackIntoHeat). One cycle on is
 *     when she would come back into heat if it didn't take. If she doesn't,
 *     she has most likely settled; once that window is past this says
 *     nothing more, and her due date takes over.
 *   - 'heat' — not bred since. Her next heat, one cycle after the last,
 *     carried forward a cycle at a time when heats in between weren't
 *     written down. It keeps coming round until she's bred or somebody
 *     stops it: an open sow is in heat every three weeks whether or not
 *     anyone wrote the last one down.
 *
 * null for a species with no cycle (see HEAT_CYCLE), for an animal with
 * neither on record, once a return-to-heat check has passed, and when the
 * reminders were stopped (see heatStopped).
 */
export function heatOutlook(
  row: { species: string | null; lastHeat: string | null; lastBred: string | null; heatStopped?: string | null },
  now: Date = new Date(),
): { kind: 'heat' | 'return'; date: Date; days: number; cycle: number } | null {
  const cycle = heatCycleFor(row.species)
  if (!cycle || heatRemindersStopped(row)) return null
  const heat = row.lastHeat ? new Date(row.lastHeat) : null
  const bred = row.lastBred ? new Date(row.lastBred) : null
  // Bred at that heat counts as bred after it, even when the heat was
  // written down a few days later than the breeding.
  const bredSince = !!bred && (!heat || !cameBackIntoHeat(row.species, heat, bred))
  if (bredSince) {
    const date = addDays(bred!, cycle.days)
    if (!date) return null
    const days = daysUntil(date, now)
    return days < -HEAT_GRACE_DAYS ? null : { kind: 'return', date, days, cycle: cycle.days }
  }
  if (!heat) return null
  // The first cycle from that heat that isn't already past its window.
  const since = daysUntil(now, heat)
  if (!Number.isFinite(since)) return null
  const k = Math.max(1, Math.ceil((since - HEAT_GRACE_DAYS) / cycle.days))
  const date = addDays(heat, cycle.days * k)
  if (!date) return null
  return { kind: 'heat', date, days: daysUntil(date, now), cycle: cycle.days }
}

/** Whether Today should be showing it: inside the days she wants watching. */
export function heatIsNear(o: { days: number }): boolean {
  return o.days <= HEAT_LEAD_DAYS && o.days >= -HEAT_GRACE_DAYS
}

/**
 * The days between one recorded heat and the next, oldest first — "21, 22,
 * 20" says she is regular; "21, 42" says a heat was missed (or not seen).
 * Takes the heats in any order.
 */
export function heatIntervals(heats: (string | Date)[]): number[] {
  const t = heats.map((h) => new Date(h)).filter((d) => !Number.isNaN(d.getTime()))
    .sort((a, b) => a.getTime() - b.getTime())
  return t.slice(1).map((d, i) => daysUntil(d, t[i]))
}
