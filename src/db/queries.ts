import { db } from './client'
import { renamedMemberName } from '../lib/grouping'
import { measureForUnit } from '../lib/units'
import { farmYearSql, yearShiftModifier } from '../lib/farmYear'
import type { MoneyRow } from '../lib/taxYear'
import { saleCosts, shareLabel, weightSalePrice, type AnimalCost, type CostAnimal, type CostLogRow, type CostLot } from '../lib/saleCost'
import { purchaseKindChange, purchaseLogName } from '../lib/purchaseKinds'
import { MERGE_NAME_SQL, NAME_USAGE_SQL, type NameKind } from './namesSql'
import { CLEAR_SETTING_SQL, GET_SETTING_SQL, SET_SETTING_SQL } from './settingsSql'
import type { NameUse } from '../lib/nameMatch'
import { SALE_COST_ANIMALS_SQL, SALE_COST_LOGS_SQL, SALE_COST_LOTS_SQL } from './saleCostSql'
import type {
  Asset, AssetRole, AssetType, Contact, LogWithDetail, Measure, QuantityInput,
} from './types'

let farmId: string | null = null

// Who's actually signed in on this device right now — set once from App.tsx
// whenever the session resolves or changes, since queries.ts has no React
// context of its own to read it from. Null on a local-only install (no
// Supabase configured), which has no other user to distinguish from anyway.
let currentUserId: string | null = null

export function setCurrentUser(id: string | null): void {
  currentUserId = id
}

export async function getFarmId(): Promise<string> {
  if (farmId) return farmId
  const pg = await db()
  const { rows } = await pg.query<{ id: string }>(`select id from active_farm limit 1`)
  farmId = rows[0].id
  return farmId
}

export async function listTerms(vocabulary: string): Promise<string[]> {
  const pg = await db()
  const { rows } = await pg.query<{ name: string }>(
    `select name from term
      where vocabulary = $1 and deleted_at is null
        and (farm_id is null or farm_id = (select id from active_farm))
      order by name`,
    [vocabulary],
  )
  return rows.map((r) => r.name)
}

/** Extends the farm's own vocabulary — for a kind of stock the seed list didn't guess. */
export async function createTerm(vocabulary: string, name: string): Promise<void> {
  const pg = await db()
  const farm = await getFarmId()
  const now = new Date().toISOString()
  // Every repeated value (vocabulary, name, now) is passed once per
  // occurrence rather than reused by placeholder number — SQLite driver
  // parameter binding isn't guaranteed to let one bound value satisfy two
  // occurrences of the same placeholder the way Postgres does.
  await pg.query(
    `insert into term (id, farm_id, vocabulary, name, created_at, updated_at)
     select $1, $2, $3, $4, $5, $6
     where not exists (
       select 1 from term where vocabulary = $7 and name = $8 and deleted_at is null
          and (farm_id is null or farm_id = (select id from active_farm))
     )`,
    [crypto.randomUUID(), farm, vocabulary, name, now, now, vocabulary, name],
  )
}

// --------------------------------------------------------------- contacts

/** Every buyer on record, for picking one again rather than retyping them. */
export async function listContacts(): Promise<Contact[]> {
  const pg = await db()
  const { rows } = await pg.query<Contact>(
    `select id, name, phone, email, notes from contact
      where deleted_at is null and farm_id = (select id from active_farm)
      order by name`,
  )
  return rows
}

export async function createContact(input: {
  name: string
  phone?: string
  email?: string
  notes?: string
}): Promise<string> {
  const pg = await db()
  const farm = await getFarmId()
  const id = crypto.randomUUID()
  const now = new Date().toISOString()
  await pg.query(
    `insert into contact (id, farm_id, name, phone, email, notes, created_at, updated_at)
     values ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [id, farm, input.name.trim(), input.phone?.trim() || null, input.email?.trim() || null,
      input.notes?.trim() || null, now, now],
  )
  return id
}

export async function updateContact(id: string, input: {
  name?: string
  phone?: string | null
  email?: string | null
  notes?: string | null
}): Promise<void> {
  const pg = await db()
  const sets: string[] = []
  const vals: unknown[] = [id]
  if (input.name !== undefined) { sets.push(`name = $${vals.push(input.name)}`) }
  if (input.phone !== undefined) { sets.push(`phone = $${vals.push(input.phone)}`) }
  if (input.email !== undefined) { sets.push(`email = $${vals.push(input.email)}`) }
  if (input.notes !== undefined) { sets.push(`notes = $${vals.push(input.notes)}`) }
  if (sets.length === 0) return
  const updatedAtParam = vals.push(new Date().toISOString())
  await pg.query(
    `update contact set ${sets.join(', ')}, updated_at = $${updatedAtParam} where id = $1`, vals,
  )
}

/** A buyer no longer worth keeping around. Past sales keep the name they
 * were recorded with, plain text rather than a reference to this row, so
 * removing a contact never touches sale history. */
export async function deleteContact(id: string): Promise<void> {
  const pg = await db()
  const now = new Date().toISOString()
  await pg.query(
    `update contact set deleted_at = $2, updated_at = $2 where id = $1`,
    [id, now],
  )
}

/**
 * SQL's `order by name` sorts as text, so a group of 15 reads 1, 10, 11,
 * ..., 2, 3 — right once a name's numeric suffix hits double digits.
 * `localeCompare`'s `numeric` option treats digit runs as numbers instead,
 * putting "Spring 26 2" before "Spring 26 10" the way a person would read
 * it, while still sorting non-numeric names (Bessie, Clover) normally.
 */
function sortByStatusThenName(rows: Asset[]): Asset[] {
  return [...rows].sort((a, b) =>
    a.status.localeCompare(b.status) || a.name.localeCompare(b.name, undefined, { numeric: true }))
}

export async function listAssets(types?: AssetType[]): Promise<Asset[]> {
  const pg = await db()
  const { rows } = await pg.query<Asset>(
    `select id, type, name, status, terminal_event, parent_id, attributes
       from asset
      where deleted_at is null
        and farm_id = (select id from active_farm)
        and ($1 is null or type in (select value from json_each($2)))`,
    [types ? JSON.stringify(types) : null, JSON.stringify(types ?? [])],
  )
  return sortByStatusThenName(rows)
}

export async function createAsset(input: {
  type: AssetType
  name: string
  attributes?: Record<string, unknown>
  parentId?: string
}): Promise<string> {
  const pg = await db()
  const farm = await getFarmId()
  const id = crypto.randomUUID()
  const now = new Date().toISOString()
  await pg.query(
    `insert into asset (id, farm_id, type, name, attributes, parent_id, created_at, updated_at)
     values ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [
      id, farm, input.type, input.name,
      JSON.stringify(input.attributes ?? {}), input.parentId ?? null, now, now,
    ],
  )
  return id
}

/**
 * A sire/dam typed by name (not on this farm) becomes a minimal "external"
 * asset rather than a bare string, reusing one already saved under that
 * exact name and species if there is one — buying five calves off the
 * same outside bull means typing his name once, not five times, and every
 * one of them ends up pointing at the same record.
 */
export async function findOrCreateExternalParent(
  name: string, species: string, role: 'sire' | 'dam',
): Promise<string> {
  const trimmed = name.trim()
  // A stub belongs to the role it was typed into, so the sex it was given
  // is part of what identifies it — not just the name and species.
  //
  // Matching on name alone was wrong in both directions. Typing "N/A" as a
  // sire and again as a dam found the first stub and reused it unchanged,
  // so the name appeared in the sire picker and never in the dam one;
  // making that case update the sex instead just moved the problem, since
  // the same record cannot be male for one field and female for the other.
  // Placeholder names — "N/A", "Unknown" — go in both slots often enough
  // that this is the common case, not the odd one.
  //
  // A real outside bull used across a dozen calves still resolves to one
  // record, which is the whole point of keeping these at all.
  const sex = role === 'sire' ? 'Male' : 'Female'
  const all = await listAssets(['animal'])
  const existing = all.find((a) => a.status === 'active' && a.attributes?.external
    && a.attributes?.species === species && a.name === trimmed
    && a.attributes?.sex === sex)
  if (existing) return existing.id

  // GENERIC_SEX_TERMS, recognized by sexRole() whatever the species, so a
  // stub is only ever offered for the role it was made for.
  return createAsset({ type: 'animal', name: trimmed, attributes: { species, external: true, sex } })
}

/** The individuals split out of a group — a herd's named-and-tracked members. */
export async function childAssets(parentId: string): Promise<Asset[]> {
  const pg = await db()
  const { rows } = await pg.query<Asset>(
    `select id, type, name, status, terminal_event, parent_id, attributes
       from asset
      where parent_id = $1 and deleted_at is null
        and farm_id = (select id from active_farm)`,
    [parentId],
  )
  return sortByStatusThenName(rows)
}

/** Every animal on record naming this one as its sire or dam. */
export async function offspringOf(assetId: string): Promise<Asset[]> {
  const pg = await db()
  const { rows } = await pg.query<Asset>(
    `select id, type, name, status, terminal_event, parent_id, attributes
       from asset
      where type = 'animal' and deleted_at is null
        and farm_id = (select id from active_farm)
        and (attributes->>'sireId' = $1 or attributes->>'damId' = $1)`,
    [assetId],
  )
  return sortByStatusThenName(rows)
}

/** One asset by id — used to resolve a sire/dam reference to its own record. */
export async function getAsset(id: string): Promise<Asset | null> {
  const pg = await db()
  const { rows } = await pg.query<Asset>(
    `select id, type, name, status, terminal_event, parent_id, attributes
       from asset
      where id = $1 and deleted_at is null`,
    [id],
  )
  return rows[0] ?? null
}

/**
 * A roster plus one real animal record per head, not a bare headcount. "5
 * head" has no individual for a weight chart or a vet bill to point at —
 * this is the same shape createAsset + SplitForm build one at a time in the
 * UI, done N times up front so a count of 5 means 5 actual animals, not a
 * number someone has to peel apart later.
 */
export async function createGroupWithMembers(input: {
  name: string
  count: number
  attributes?: Record<string, unknown>
}): Promise<string> {
  const pg = await db()
  const farm = await getFarmId()
  const groupId = await createAsset({
    type: 'group', name: input.name, attributes: input.attributes ?? {},
  })

  // One statement rather than one per head: a 500-bird flock was 500
  // sequential round-trips behind a disabled button, each re-reading the
  // farm id and firing its own outbox trigger. Chunked because every row
  // costs seven bind parameters and drivers cap how many a statement takes.
  const attrs = JSON.stringify(input.attributes ?? {})
  const now = new Date().toISOString()
  const CHUNK = 200
  for (let start = 1; start <= input.count; start += CHUNK) {
    const end = Math.min(start + CHUNK - 1, input.count)
    const values: unknown[] = []
    const tuples: string[] = []
    for (let i = start; i <= end; i++) {
      const b = values.length
      tuples.push(
        `($${b + 1}, $${b + 2}, 'animal', $${b + 3}, $${b + 4}, $${b + 5}, $${b + 6}, $${b + 7})`,
      )
      values.push(crypto.randomUUID(), farm, `${input.name} ${i}`, attrs, groupId, now, now)
    }
    await pg.query(
      `insert into asset (id, farm_id, type, name, attributes, parent_id, created_at, updated_at)
       values ${tuples.join(', ')}`,
      values,
    )
  }
  return groupId
}

/**
 * Archiving a group archives the individuals under it too.
 *
 * Since a group carries one real animal per head, leaving the members
 * active when the flock is sold would keep them feeding tilesFor() forever
 * — an Eggs button for birds that are gone — while being unreachable from
 * the Stock list, which hides anything with a parent_id. Members that were
 * already closed out on their own keep the terminal_event they were given,
 * so a bird that died in June does not get relabelled "sold" in October.
 */
export async function archiveAsset(id: string, terminal: string) {
  const pg = await db()
  const now = new Date().toISOString()
  await pg.query(
    `update asset set status = 'archived', terminal_event = $2,
            updated_at = $3 where id = $1`,
    [id, terminal, now],
  )
  await pg.query(
    `update asset set status = 'archived', terminal_event = $2,
            updated_at = $3
      where parent_id = $1 and deleted_at is null and status = 'active'`,
    [id, terminal, now],
  )
}

/** One log, its assets and its quantities, written together. */
export async function createLog(input: {
  type: string
  name?: string
  notes?: string
  timestamp?: Date
  status?: 'planned' | 'done'
  assets?: { id: string; role?: AssetRole; amount?: number; unit?: string }[]
  quantities?: QuantityInput[]
  attributes?: Record<string, unknown>
}): Promise<string> {
  const pg = await db()
  const farm = await getFarmId()
  const logId = crypto.randomUUID()
  const now = new Date().toISOString()

  await pg.query(
    `insert into log (id, farm_id, type, timestamp, status, name, notes, attributes,
                       created_by, created_at, updated_at)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
    [
      logId,
      farm,
      input.type,
      (input.timestamp ?? new Date()).toISOString(),
      input.status ?? 'done',
      input.name ?? null,
      input.notes ?? null,
      JSON.stringify(input.attributes ?? {}),
      currentUserId,
      now,
      now,
    ],
  )

  for (const a of input.assets ?? []) {
    await pg.query(
      `insert into log_asset (log_id, asset_id, role, amount, unit)
       values ($1, $2, $3, $4, $5) on conflict do nothing`,
      [logId, a.id, a.role ?? 'subject', a.amount ?? null, a.unit ?? null],
    )
  }
  for (const q of input.quantities ?? []) {
    await pg.query(
      `insert into quantity (id, farm_id, log_id, measure, value, unit, label, created_at, updated_at)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [crypto.randomUUID(), farm, logId, q.measure, q.value, q.unit, q.label ?? null, now, now],
    )
  }
  return logId
}

/**
 * Recent activity, with subjects and quantities rolled into text.
 *
 * Weight is left out: a weigh-in isn't really "activity" the way a
 * purchase, harvest, or vet visit is — it's a routine measurement, and one
 * animal weighed weekly would drown out everything else here. It already
 * has its own place to live, the Growth chart on that animal's own profile
 * (still fully editable there, or from that same page's own History).
 */
/**
 * The log, newest first.
 *
 * `withinDays` trims it to recent calendar days — 2 means today and
 * yesterday, whatever the hour. Counted in calendar days rather than a
 * rolling 48 hours because a farm thinks in days: at 9am a rolling window
 * would still be showing the evening before last, which is neither today
 * nor yesterday to the person reading it.
 *
 * Omit both `withinDays` and `year` for the whole history.
 *
 * `year` matches receiptYears()/receiptsForYear()'s own substr-of-timestamp
 * grouping — a raw calendar year, not the farm's own timezone. Deliberately
 * inconsistent with the display-side farm-timezone work: a purchase near
 * midnight December 31st needs to land in the same year here as it does on
 * the tax-year Receipts export, and that export already draws its line this
 * way. Changing one without the other would make a receipt filed under 2026
 * disappear from Records' own "2026" if picked apart at exactly the wrong
 * hour of the wrong night.
 */
export async function recentLogs(
  limit = 50, withinDays?: number, year?: number,
): Promise<LogWithDetail[]> {
  const pg = await db()
  let since: string | null = null
  if (withinDays != null) {
    const d = new Date()
    d.setHours(0, 0, 0, 0)
    d.setDate(d.getDate() - (withinDays - 1))
    since = d.toISOString()
  }
  const { rows } = await pg.query<LogWithDetail>(
    `select l.id, l.type, l.timestamp, l.status, l.name, l.notes,
            l.created_by, l.created_at, l.edited_by, l.edited_at,
            l.attributes->>'buyer' as buyer,
            (select group_concat(a.name, ', ' order by a.name)
               from log_asset la join asset a on a.id = la.asset_id
              where la.log_id = l.id and la.role = 'subject') as subjects,
            -- The same subjects by id, for Records' animal filter: names
            -- are not unique, and "Pigs 1" is also a prefix of "Pigs 10".
            (select group_concat(la.asset_id, ',')
               from log_asset la
              where la.log_id = l.id and la.role = 'subject') as subject_ids,
            -- A photo is attached, for the receipt mark on the row.
            exists (select 1 from receipt r
                     where r.log_id = l.id and r.deleted_at is null) as has_receipt,
            -- A feeding's lot (or a processing's consumed lots) is an
            -- 'input', not a 'subject', so without this a "Fed" entry named
            -- only "Fed" over "Layers" never says which bag it came from —
            -- the one thing someone checking Records actually wants to know.
            (select group_concat(a.name, ', ' order by a.name)
               from log_asset la join asset a on a.id = la.asset_id
              where la.log_id = l.id and la.role = 'input') as uses,
            -- A harvest's price is what it's worth when fed (createHarvest's
            -- value), not money in: "worth 27 USD", so it doesn't read as a sale.
            (select group_concat(
                      case when l.type = 'harvest' and q.measure = 'price' then 'worth ' else '' end
                      || printf('%.10g', q.value) || ' ' || q.unit, ', ')
               from quantity q where q.log_id = l.id
                 and q.deleted_at is null) as summary,
            -- A service lot (a vet visit, a repair) carries a price and
            -- nothing else, and is spent the moment it's used — the price
            -- lives on its own "Paid for X" purchase, not on this log, so
            -- without this a treatment applied to an animal shows no cost
            -- at all even though one was typed in when it was recorded.
            -- Ordinary feed/hay lots are left out: their cost is shared
            -- across every feeding that draws on them, which Analytics
            -- prorates properly and a flat number here would misstate.
            (select group_concat(printf('%.10g', q.value) || ' ' || q.unit, ', ')
               from log_asset li
               join asset lot on lot.id = li.asset_id
                    and lot.attributes->>'origin' = 'service'
               join log_asset ls on ls.asset_id = lot.id and ls.role = 'subject'
               join log p on p.id = ls.log_id
                    and p.type = 'purchase' and p.deleted_at is null
               join quantity q on q.log_id = p.id
                    and q.deleted_at is null and q.measure = 'price'
              where li.log_id = l.id and li.role = 'input') as cost
       from log l
      where l.deleted_at is null and l.status <> 'planned' and l.type <> 'weight'
        and l.farm_id = (select id from active_farm)
        and ($2 is null or l.timestamp >= $2)
        and ($3 is null or ${farmYearSql('l.timestamp', '$4')} = $3)
      order by l.timestamp desc, l.created_at desc
      limit $1`,
    [limit, since, year != null ? String(year) : null, await farmYearShift()],
  )
  return rows
}

/**
 * What the Calendar screen shows on days that have already been: chores
 * that were done, and births that happened.
 *
 * Deliberately NOT every log. A farm logging daily would put something on
 * every square of the month, which tells nobody anything and is already
 * Records' job — this calendar means "things I scheduled, or that were
 * coming", in both directions.
 *
 * 'activity' is exactly a chore: planTask() is the only thing in the app
 * that writes that type, so `activity` + done identifies one without
 * needing a marker on the row. 'birth' is written when an animal's
 * birthday is set (see Stock/EditAsset/AssetDetail).
 *
 * Cancelled is left out on purpose. Dropping a chore says it was never
 * done — see ChoreSheet's own confirm copy, which offers ticking it
 * instead if it actually happened.
 *
 * Note a completed chore carries the date it was TICKED, not the date it
 * was due: completeTask() overwrites the timestamp. That is the right day
 * for a calendar of what took place, but it means the due date is gone by
 * the time it gets here, so nothing downstream can say "done three days
 * late".
 */
export async function loggedEvents(from: Date, to: Date): Promise<LogWithDetail[]> {
  const pg = await db()
  const { rows } = await pg.query<LogWithDetail>(
    `select l.id, l.type, l.timestamp, l.status, l.name, l.notes,
            l.created_by, l.created_at, l.edited_by, l.edited_at,
            l.attributes->>'buyer' as buyer,
            (select group_concat(a.name, ', ' order by a.name)
               from log_asset la join asset a on a.id = la.asset_id
              where la.log_id = l.id and la.role = 'subject') as subjects,
            null as uses, null as summary, null as cost
       from log l
      where l.deleted_at is null and l.status = 'done'
        and l.type in ('activity', 'birth')
        and l.farm_id = (select id from active_farm)
        and l.timestamp >= $1 and l.timestamp <= $2
      order by l.timestamp asc`,
    [from.toISOString(), to.toISOString()],
  )
  return rows
}

export interface SearchableLog {
  id: string
  type: string
  timestamp: string
  name: string | null
  /**
   * Carried purely so tapping a result can open EditLog with the real
   * note in the box. It reads exactly five fields — id, name, notes,
   * timestamp, type — and saves whatever is in them, so handing it a row
   * with notes faked to null would quietly erase the note on save.
   */
  notes: string | null
  /** What it was about, so a record is findable by its animal's name. */
  subjects: string | null
}

/**
 * Just enough of every record for the search box to match against.
 *
 * Deliberately not recentLogs(): that carries four correlated subqueries
 * per row to build the quantity summary, the input list and the service
 * cost, none of which search looks at. This is the name, the subject and
 * the date.
 *
 * Capped rather than unbounded. Search scores in memory, so a farm ten
 * years deep in daily feedings should not have to hand its entire history
 * over to answer one keystroke — and a match ranked five thousand rows
 * down was never going to be read anyway.
 */
export async function searchableLogs(limit = 4000): Promise<SearchableLog[]> {
  const pg = await db()
  const { rows } = await pg.query<SearchableLog>(
    `select l.id, l.type, l.timestamp, l.name, l.notes,
            (select group_concat(a.name, ', ' order by a.name)
               from log_asset la join asset a on a.id = la.asset_id
              where la.log_id = l.id and la.role = 'subject') as subjects
       from log l
      where l.deleted_at is null and l.status <> 'planned'
        and l.farm_id = (select id from active_farm)
      order by l.timestamp desc
      limit $1`,
    [limit],
  )
  return rows
}

/**
 * Every year Records actually has something in, newest first — same
 * substr-of-timestamp grouping as receiptYears(), for the reason recentLogs()
 * now explains on its own `year` parameter. Lets Records offer a year picker
 * that only ever lists years with something behind them, the way Past Stock
 * and Receipts already do, rather than a fixed lookback window that quietly
 * stops reaching a farm's early history once enough years pass.
 */
/** The modifier that puts a timestamp on the farm's clock for its year — see lib/farmYear.ts. */
async function farmYearShift(): Promise<string> {
  const pg = await db()
  const { rows } = await pg.query<{ timezone: string | null }>(
    `select timezone from farm where id = (select id from active_farm)`,
  )
  return yearShiftModifier(rows[0]?.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone)
}

export async function logYears(): Promise<number[]> {
  const pg = await db()
  const { rows } = await pg.query<{ y: string }>(
    `select distinct ${farmYearSql('l.timestamp', '$1')} as y
       from log l
      where l.deleted_at is null and l.status <> 'planned' and l.type <> 'weight'
        and l.farm_id = (select id from active_farm)
      order by y desc`,
    [await farmYearShift()],
  )
  return rows.map((r) => Number(r.y)).filter((y) => Number.isFinite(y))
}

export async function assetCounts(): Promise<Record<string, number>> {
  const pg = await db()
  const { rows } = await pg.query<{ type: string; n: number }>(
    `select type, count(*) as n from asset
      where deleted_at is null and status = 'active'
        and farm_id = (select id from active_farm)
      group by type`,
  )
  return Object.fromEntries(rows.map((r) => [r.type, r.n]))
}

// --------------------------------------------------------------- purchases

/**
 * Materials an animal actually consumes — the only ones worth asking "for
 * which stock?" about. Most purchases (fencing, fuel, a truck repair) have
 * no single species to charge, and forcing a category on those would just
 * be a required field nobody has an honest answer for.
 *
 * Minerals belong here for the same reason feed does: a cattle block and a
 * goat block are different purchases bought for different animals, and
 * lumping both under "Mineral" loses exactly the split worth having.
 */
export const CATEGORIZABLE_MATERIALS = ['Feed', 'Hay', 'Mineral']

/**
 * A bought lot and the purchase log that records what it cost.
 *
 * `origin: 'service'` marks a lot that exists only to carry a price — a
 * vet visit, an oil change. It is spent the moment it is recorded, so it
 * is kept out of Stores, which is a list of what is on hand; without the
 * flag every such charge would pile up there under "Used up" forever.
 */
export async function createPurchase(input: {
  material: string
  name: string
  amount?: number
  unit?: string
  cost?: number
  supplier?: string
  origin?: 'purchased' | 'service'
  /**
   * Which stock this was bought for — a bag of feed bought for the pigs,
   * say. Optional, and only meaningful for a material an animal actually
   * eats: most purchases (fencing, fuel, a truck repair) have no single
   * species to charge, and forcing a category on those would just be a
   * required field nobody has an honest answer for. Lets costEntries()
   * report "Pigs" instead of a catch-all "Feed" without needing every bag
   * traced back through a feeding log first.
   */
  category?: string
  /**
   * A photographed receipt, attached to the purchase log this creates.
   * Taken here rather than by the caller afterwards because the caller is
   * handed the lot id, not the log id, and the receipt belongs to the log.
   */
  receipt?: { data: string; mime: string; byteSize: number; width: number; height: number }
  /** The project this was bought for — a barn, a fence line. See Projects. */
  projectId?: string
  /** When it was bought, if not now — a receipt scanned days later. */
  timestamp?: Date
}): Promise<string> {
  const lotId = await createAsset({
    type: 'lot',
    name: input.name,
    attributes: {
      origin: input.origin ?? 'purchased',
      material: input.material,
      ...(input.supplier ? { supplier: input.supplier } : {}),
      ...(input.category ? { category: input.category } : {}),
    },
  })

  const quantities: QuantityInput[] = []
  // Not `input.cost && input.cost > 0` — a genuine $0 (free stock, a
  // no-charge recheck) is a real cost figure, not the absence of one.
  if (input.cost != null && input.cost >= 0)
    quantities.push({ measure: 'price', value: input.cost, unit: 'USD' })
  if (input.amount && input.amount > 0)
    quantities.push({ measure: 'weight', value: input.amount, unit: input.unit ?? 'lb' })

  const logId = await createLog({
    type: 'purchase',
    // A service (a vet visit, an oil change) was paid for, not bought — you
    // didn't buy the butcher.
    name: input.origin === 'service' ? `Paid for ${input.name}` : `Bought ${input.name}`,
    assets: [{ id: lotId, role: 'subject' }],
    quantities,
    timestamp: input.timestamp,
    attributes: input.projectId ? { project_id: input.projectId } : undefined,
  })
  if (input.receipt) await addReceipt(logId, input.receipt)
  return lotId
}

// ---------------------------------------------------------------- projects

/**
 * A project: something built or done on the place that purchases go
 * towards — a livestock barn, a fence line, a well — so "what did the barn
 * cost?" is a total rather than an afternoon with a calculator.
 *
 * Stored as a `structure` asset, the type the schema already keeps for
 * barns and buildings, with `project` set so it is never mistaken for one
 * entered some other way. A purchase belongs to one through `project_id`
 * on its log's attributes. Finished is the asset archived.
 *
 * Project spending is never charged to an animal's cost to raise (see
 * lib/saleCost.ts): a barn outlasts any one batch. It is still money out,
 * and still in Analytics' totals and the tax export like any purchase.
 */
export interface Project {
  id: string
  name: string
  finished: boolean
  total: number
  purchases: number
  first: string | null
  last: string | null
}

export async function listProjects(): Promise<Project[]> {
  const pg = await db()
  const { rows } = await pg.query<{
    id: string; name: string; status: string; total: number | null; n: number
    first: string | null; last: string | null
  }>(
    `select a.id, a.name, a.status,
            (select sum(q.value) from log l
               join quantity q on q.log_id = l.id and q.measure = 'price'
                    and q.deleted_at is null
              where l.type = 'purchase' and l.deleted_at is null
                and l.attributes->>'project_id' = a.id) as total,
            (select count(*) from log l
              where l.type = 'purchase' and l.deleted_at is null
                and l.attributes->>'project_id' = a.id) as n,
            (select min(l.timestamp) from log l
              where l.type = 'purchase' and l.deleted_at is null
                and l.attributes->>'project_id' = a.id) as first,
            (select max(l.timestamp) from log l
              where l.type = 'purchase' and l.deleted_at is null
                and l.attributes->>'project_id' = a.id) as last
       from asset a
      where a.type = 'structure' and a.deleted_at is null
        and a.farm_id = (select id from active_farm)
        and a.attributes->>'project' is not null
      order by a.status = 'archived', a.created_at desc`,
  )
  return rows.map((r) => ({
    id: r.id, name: r.name, finished: r.status === 'archived',
    total: Number(r.total) || 0, purchases: Number(r.n) || 0, first: r.first, last: r.last,
  }))
}

export async function createProject(name: string): Promise<string> {
  return createAsset({ type: 'structure', name: name.trim(), attributes: { project: true } })
}

export async function renameProject(id: string, name: string): Promise<void> {
  await updateAsset(id, { name: name.trim() })
}

/** Finished projects drop out of the Buy sheet's list; reopening puts them back. */
export async function setProjectFinished(id: string, finished: boolean): Promise<void> {
  const pg = await db()
  await pg.query(
    `update asset set status = $2, updated_at = $3 where id = $1`,
    [id, finished ? 'archived' : 'active', new Date().toISOString()],
  )
}

/** One purchase, as a project lists it and as Add purchases offers it. */
export interface ProjectPurchase {
  logId: string
  timestamp: string
  name: string | null
  notes: string | null
  supplier: string | null
  material: string | null
  /** What was bought — the lot's own name, "gates" in "Paid for gates". */
  item: string | null
  price: number | null
  hasReceipt: boolean
  projectId: string | null
}

/** A farm's purchases matching `where`, as projects list them. */
const projectPurchasesSql = (where: string, tail = '') => `
  select l.id as log_id, l.timestamp, l.name, l.notes,
         l.attributes->>'project_id' as project_id,
         (select a.attributes->>'supplier' from log_asset la join asset a on a.id = la.asset_id
           where la.log_id = l.id and la.role = 'subject' limit 1) as supplier,
         (select coalesce(a.attributes->>'material', a.attributes->>'kind', a.attributes->>'species')
            from log_asset la join asset a on a.id = la.asset_id
           where la.log_id = l.id and la.role = 'subject' limit 1) as material,
         (select a.name from log_asset la join asset a on a.id = la.asset_id
           where la.log_id = l.id and la.role = 'subject' limit 1) as item,
         (select sum(q.value) from quantity q
           where q.log_id = l.id and q.measure = 'price' and q.deleted_at is null) as price,
         exists (select 1 from receipt r
                  where r.log_id = l.id and r.deleted_at is null) as has_receipt
    from log l
   where l.farm_id = (select id from active_farm)
     and l.type = 'purchase' and l.deleted_at is null
     and ${where}
   order by l.timestamp desc ${tail}`

type ProjectPurchaseRow = {
  log_id: string; timestamp: string; name: string | null; notes: string | null
  project_id: string | null; supplier: string | null; material: string | null
  item: string | null; price: number | null; has_receipt: number | boolean
}
const toProjectPurchase = (r: ProjectPurchaseRow): ProjectPurchase => ({
  logId: r.log_id, timestamp: r.timestamp, name: r.name, notes: r.notes,
  supplier: r.supplier, material: r.material, item: r.item,
  price: r.price != null ? Number(r.price) : null,
  hasReceipt: Number(r.has_receipt) > 0, projectId: r.project_id,
})

/** Every purchase on a project, newest first. */
export async function projectPurchases(projectId: string): Promise<ProjectPurchase[]> {
  const pg = await db()
  const { rows } = await pg.query<ProjectPurchaseRow>(
    projectPurchasesSql(`l.attributes->>'project_id' = $1`),
    [projectId],
  )
  return rows.map(toProjectPurchase)
}

/**
 * Purchases on no project yet, newest first — what Add purchases offers,
 * so a barn already half bought can be put together after the fact.
 */
export async function unassignedPurchases(): Promise<ProjectPurchase[]> {
  const pg = await db()
  const { rows } = await pg.query<ProjectPurchaseRow>(
    projectPurchasesSql(`l.attributes->>'project_id' is null`, 'limit 500'),
  )
  return rows.map(toProjectPurchase)
}

/** The project a purchase is on, if any. */
export async function purchaseProjectFor(logId: string): Promise<string | null> {
  const pg = await db()
  const { rows } = await pg.query<{ project_id: string | null }>(
    `select attributes->>'project_id' as project_id from log where id = $1`, [logId],
  )
  return rows[0]?.project_id ?? null
}

/** Puts purchases on a project, or takes them off one (null). */
export async function setPurchasesProject(logIds: string[], projectId: string | null): Promise<void> {
  for (const id of logIds) await mergeLogAttributes(id, { project_id: projectId ?? undefined })
}

export interface PurchaseLot {
  assetId: string
  /** What it is called in Stores, which is the lot's own name and not the log's. */
  name: string
  material: string | null
  category: string | null
  /** 'service' for money spent on the place (not in Stores), else stock. */
  origin: string
  /** Where it was bought — kept on the lot (see createPurchase). */
  supplier: string | null
}

/**
 * The lot a purchase log bought — stock, or a service lot (Building
 * supplies, a vet visit) that only carries what was paid. Used by EditLog
 * for "What it was", its kind, and the "For" category on feed.
 */
export async function purchaseLotFor(logId: string): Promise<PurchaseLot | null> {
  const pg = await db()
  const { rows } = await pg.query<{ id: string; name: string; attributes: Record<string, unknown> }>(
    `select a.id, a.name, a.attributes
       from log_asset la
       join asset a on a.id = la.asset_id
      where la.log_id = $1 and la.role = 'subject' and a.type = 'lot'
        and coalesce(a.attributes->>'origin', 'purchased') in ('purchased', 'service')`,
    [logId],
  )
  const r = rows[0]
  if (!r) return null
  return {
    assetId: r.id,
    name: r.name,
    material: (r.attributes?.material as string | undefined) ?? null,
    category: (r.attributes?.category as string | undefined) ?? null,
    origin: (r.attributes?.origin as string | undefined) ?? 'purchased',
    supplier: (r.attributes?.supplier as string | undefined) ?? null,
  }
}

export interface ServiceCost {
  /** The service lot's own "Paid for X" purchase log — where the price
   * quantity actually lives, and what setQuantity() needs to change it. */
  purchaseLogId: string
  value: number
  unit: string
}

/**
 * What a service lot (a vet visit, a repair) used as this treatment's input
 * cost, if it drew on one — the price lives on that lot's own one-off
 * purchase, not on the treatment log itself, so editing it from here has to
 * reach over to that other log. A lot bought as real stock (feed, medicine
 * kept on a shelf) is left out on purpose: its price is shared across every
 * log that has ever drawn on it, so there is no single number here to edit.
 */
export async function serviceCostFor(logId: string): Promise<ServiceCost | null> {
  const pg = await db()
  const { rows } = await pg.query<{ purchase_log_id: string; value: number; unit: string }>(
    `select p.id as purchase_log_id, q.value, q.unit
       from log_asset li
       join asset lot on lot.id = li.asset_id
            and lot.attributes->>'origin' = 'service'
       join log_asset ls on ls.asset_id = lot.id and ls.role = 'subject'
       join log p on p.id = ls.log_id
            and p.type = 'purchase' and p.deleted_at is null
       join quantity q on q.log_id = p.id
            and q.deleted_at is null and q.measure = 'price'
      where li.log_id = $1 and li.role = 'input'
      limit 1`,
    [logId],
  )
  const r = rows[0]
  return r ? { purchaseLogId: r.purchase_log_id, value: r.value, unit: r.unit } : null
}

/** One thing a record drew from Stores — see inputsFor. */
export interface LogInput {
  assetId: string
  name: string
  material: string | null
  amount: number | null
  unit: string | null
}

/**
 * What a feeding, vet visit or maintenance record used from Stores: each
 * lot and how much of it. Leaves out the one-off service lot a flat bill
 * is charged through — that one is edited as the record's Cost (see
 * serviceCostFor).
 */
export async function inputsFor(logId: string): Promise<LogInput[]> {
  const pg = await db()
  const { rows } = await pg.query<LogInput>(
    `select la.asset_id as "assetId", a.name, a.attributes->>'material' as material,
            la.amount, la.unit
       from log_asset la
       join asset a on a.id = la.asset_id and a.farm_id = (select id from active_farm)
      where la.log_id = $1 and la.role = 'input'
        and coalesce(a.attributes->>'origin', '') <> 'service'
      order by a.name`,
    [logId],
  )
  return rows
}

/**
 * Sets how much of a lot a record used, adding the lot to the record if it
 * wasn't on it — a filter forgotten when the oil change was logged. Both
 * sync: an insert or an update of a log_asset row is pushed like any other
 * (see the sync_log_asset_* triggers). Taking a lot off a record is not
 * offered: log_asset has no deleted_at, so a removal would never reach the
 * server or the other phones.
 */
export async function setInputAmount(
  logId: string, assetId: string, amount: number | null, unit: string | null,
): Promise<void> {
  const pg = await db()
  await pg.query(
    `insert into log_asset (log_id, asset_id, role, amount, unit) values ($1, $2, 'input', $3, $4)
     on conflict (log_id, asset_id, role) do update set amount = excluded.amount, unit = excluded.unit`,
    [logId, assetId, amount, unit],
  )
}

/**
 * Sets or clears a lot's category after the fact — attributes replace
 * wholesale (see updateAsset), so this reads the row first rather than
 * overwriting material and supplier along with it.
 */
export async function setLotCategory(assetId: string, category: string | null) {
  const pg = await db()
  const { rows } = await pg.query<{ attributes: Record<string, unknown> }>(
    `select attributes from asset where id = $1`, [assetId],
  )
  const attributes: Record<string, unknown> = { ...(rows[0]?.attributes ?? {}) }
  if (category) attributes.category = category
  else delete attributes.category
  await updateAsset(assetId, { attributes })
}

/**
 * Sets or clears where a purchase was bought, after the fact — the store
 * left off, or "TSC" typed where the farm says "Tractor Supply". Kept on
 * the lot, where createPurchase puts it, so Receipts, projects' By store
 * and the tax export all read it from there.
 */
export async function setLotSupplier(assetId: string, supplier: string | null) {
  const pg = await db()
  const { rows } = await pg.query<{ attributes: Record<string, unknown> }>(
    `select attributes from asset where id = $1`, [assetId],
  )
  const attributes: Record<string, unknown> = { ...(rows[0]?.attributes ?? {}) }
  if (supplier?.trim()) attributes.supplier = supplier.trim()
  else delete attributes.supplier
  await updateAsset(assetId, { attributes })
}

/**
 * Changes what a purchase was and which kind it is filed under, from Edit
 * record: the lot's name ("gates") and kind (Building supplies), and the
 * record's own name to match — "Paid for gates". See purchaseKindChange
 * for what else follows the kind.
 */
export async function setPurchaseItem(logId: string, lotId: string, input: { item: string; kind: string }) {
  const pg = await db()
  const { rows } = await pg.query<{ attributes: Record<string, unknown>; drawn: number }>(
    `select a.attributes,
            (select count(*) from log_asset la join log l on l.id = la.log_id
              where la.asset_id = a.id and la.log_id <> $2 and l.deleted_at is null) as drawn
       from asset a where a.id = $1 and a.farm_id = (select id from active_farm)`,
    [lotId, logId],
  )
  if (!rows[0]) return
  const attributes = purchaseKindChange(rows[0].attributes ?? {}, input.kind, Number(rows[0].drawn) > 0)
  await updateAsset(lotId, { name: input.item.trim(), attributes })
  await updateLog(logId, { name: purchaseLogName(attributes.origin, input.item) })
}

// ---------------------------------------------------------------- harvest

/**
 * A harvest turns something the farm keeps into product it holds.
 *
 * Most harvests do NOT end their source: a cow is milked daily, a hive gives
 * honey every season, a bed of lettuce is cut repeatedly. Only slaughter and
 * pulling a crop finish the thing off, so `endsSource` must be asked for
 * rather than assumed — an earlier version archived unconditionally and
 * silently retired every dairy cow and beehive on first harvest.
 *
 * An ongoing harvest's output lot is likewise ongoing: it adds to the same
 * lot every time (see ongoingProducedLot()) rather than starting a fresh
 * one, which is what makes "how many eggs are on hand" a real running total
 * instead of a pile of one-collection lots nobody ever draws from. A
 * one-time output (this animal's meat, this bed pulled and done) still gets
 * its own fresh lot — cost tracing needs that batch kept apart from any
 * other, which an ongoing total would blur.
 */
export async function createHarvest(input: {
  /** Optional because Today's quick-entry tiles let "where from?" stay
   * blank — a farm that just wants a running egg count doesn't always have
   * (or need) one specific flock to credit it to. */
  sourceId?: string
  outputName: string
  material: string
  amount: number
  unit?: string
  measure?: Measure
  endsSource?: boolean
  /**
   * What this harvest is worth, all of it, in dollars — a cutting of hay
   * off the farm's own field. Kept as a price on the harvest, so feeding
   * the hay later charges the animals for it the way bought hay does
   * (assetCosts' lot_price, SALE_COST_LOTS_SQL). Left out, it costs nothing
   * to feed, as before.
   */
  value?: number
}): Promise<string> {
  const pg = await db()
  const farm = await getFarmId()

  const outId = input.endsSource
    ? await createAsset({
        type: 'lot',
        name: input.outputName,
        attributes: { origin: 'produced', material: input.material },
      })
    : await ongoingProducedLot(input.material, input.sourceId ?? null)
  const logId = await createLog({
    type: 'harvest',
    name: input.outputName,
    assets: [
      ...(input.sourceId ? [{ id: input.sourceId, role: 'subject' as const }] : []),
      { id: outId, role: 'output' as const },
    ],
  })
  const now = new Date().toISOString()
  // id/created_at/updated_at have no default on the local SQLite dialect
  // (only Postgres gets gen_random_uuid()/now() for free) — omitting them,
  // as this insert used to, threw a NOT NULL constraint failure that
  // aborted the function before the archive below ever ran. The animal
  // (or crop) looked like it never left, even though its harvest and
  // output lot had already been created.
  await pg.query(
    `insert into quantity (id, farm_id, log_id, measure, value, unit, asset_id, created_at, updated_at)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $8)`,
    [crypto.randomUUID(), farm, logId, input.measure ?? 'weight', input.amount,
      input.unit ?? 'lb', outId, now],
  )
  if (input.value != null && input.value > 0) {
    await pg.query(
      `insert into quantity (id, farm_id, log_id, measure, value, unit, asset_id, created_at, updated_at)
       values ($1, $2, $3, 'price', $4, 'USD', $5, $6, $6)`,
      [crypto.randomUUID(), farm, logId, input.value, outId, now],
    )
  }
  if (input.endsSource && input.sourceId) await archiveAsset(input.sourceId, 'harvested')
  return outId
}

/**
 * The worth per unit put on the last harvest of this material that had
 * one — so the morning's milk or a week's picking starts at what was used
 * last time rather than asking again. From that source when one is given.
 * null when nothing of this kind has been given a worth yet.
 */
export async function lastHarvestWorth(material: string, sourceId?: string | null): Promise<number | null> {
  const pg = await db()
  const { rows } = await pg.query<{ price: number; amount: number }>(
    `select (select sum(q.value) from quantity q where q.log_id = h.id and q.deleted_at is null
              and q.measure = 'price') as price,
            (select sum(q.value) from quantity q where q.log_id = h.id and q.deleted_at is null
              and q.measure <> 'price') as amount
       from log h
       join log_asset lo on lo.log_id = h.id and lo.role = 'output'
       join asset a on a.id = lo.asset_id and a.attributes->>'material' = $1
      where h.type = 'harvest' and h.deleted_at is null
        and h.farm_id = (select id from active_farm)
        and ($2 is null or exists (select 1 from log_asset ls where ls.log_id = h.id
                                     and ls.role = 'subject' and ls.asset_id = $2))
        and exists (select 1 from quantity q where q.log_id = h.id and q.deleted_at is null
                      and q.measure = 'price')
      order by h.timestamp desc
      limit 1`,
    [material, sourceId ?? null],
  )
  const r = rows[0]
  return r && Number(r.amount) > 0 ? Number(r.price) / Number(r.amount) : null
}

/**
 * The lot a repeating harvest (eggs, milk, honey, a bed picked repeatedly)
 * should add to, starting one the first time. lotBalances() already sums a
 * lot's incoming quantity across every log that names it as output — this
 * is what makes that add up to a real "eggs on hand" instead of one number
 * per collection: every entry for the same material (and, when given, the
 * same source) points at the one lot, rather than each starting its own.
 *
 * Scoped by source when one is given because it can genuinely mean two
 * different piles — a market garden's tomato bed and its lettuce bed are
 * not the same "Produce" — but collapses to one shared lot per material
 * when no source is picked, which is how most farms actually think about
 * "how many eggs are in the fridge": one number, not one per flock.
 */
export async function ongoingProducedLot(
  material: string, sourceId: string | null,
): Promise<string> {
  const pg = await db()
  const { rows } = await pg.query<{ id: string }>(
    `select id from asset
      where type = 'lot' and deleted_at is null
        and farm_id = (select id from active_farm)
        and attributes->>'origin' = 'produced'
        and attributes->>'material' = $1
        and coalesce(attributes->>'ongoingSource', '') = $2
      limit 1`,
    [material, sourceId ?? ''],
  )
  if (rows[0]) return rows[0].id

  const source = sourceId ? await getAsset(sourceId) : null
  return createAsset({
    type: 'lot',
    name: source ? `${material}, ${source.name}` : material,
    attributes: {
      origin: 'produced',
      material,
      ...(sourceId ? { ongoingSource: sourceId } : {}),
    },
  })
}

/**
 * A crop in a place for a season.
 *
 * Logging a seeding event assumes the planting happened today, which is
 * right when someone is recording it as it happens but wrong when they are
 * just describing an existing farm — setup has no idea when six-week-old
 * tomatoes actually went in. `logPlanting: false` skips the event without
 * skipping the planting itself.
 */
export async function createPlanting(input: {
  name: string
  crop: string
  variety?: string
  where?: string
  planted?: Date
  logPlanting?: boolean
}): Promise<string> {
  const id = await createAsset({
    type: 'planting',
    name: input.name,
    attributes: {
      crop: input.crop,
      ...(input.variety ? { variety: input.variety } : {}),
      ...(input.where ? { where: input.where } : {}),
    },
  })
  if (input.logPlanting ?? true) {
    await createLog({
      type: 'seeding',
      name: `Planted ${input.name}`,
      timestamp: input.planted ?? new Date(),
      assets: [{ id, role: 'subject' }],
    })
  }
  return id
}

// ------------------------------------------------------------ asset detail

export interface AssetEvent {
  id: string
  type: string
  timestamp: string
  name: string | null
  notes: string | null
  role: string
  summary: string | null
  /** Whoever/whatever else was on this log — the flock a feeding went to,
   * seen from the feed lot's own page, or the lot it drew on, seen from the
   * flock's. Without it a lot's own history says only "Fed, 50 lb" and never
   * says to whom. */
  others: string | null
  /** What a one-off service lot (a vet visit, a repair) used here cost. */
  cost: string | null
  created_by: string | null
  created_at: string
  edited_by: string | null
  edited_at: string | null
}

export async function logsForAsset(assetId: string): Promise<AssetEvent[]> {
  const pg = await db()
  const { rows } = await pg.query<AssetEvent>(
    `select l.id, l.type, l.timestamp, l.name, l.notes, la.role,
            l.created_by, l.created_at, l.edited_by, l.edited_at,
            (select group_concat(printf('%.10g', q.value) || ' ' || q.unit, ', ')
               from quantity q
              where q.log_id = l.id and q.deleted_at is null) as summary,
            (select group_concat(a2.name, ', ' order by a2.name)
               from log_asset la2 join asset a2 on a2.id = la2.asset_id
              where la2.log_id = l.id and la2.asset_id <> la.asset_id) as others,
            -- Same reasoning as recentLogs()'s own 'cost' column: a service
            -- lot's price lives on its own purchase, not here, so a
            -- treatment shows no cost at all otherwise.
            (select group_concat(printf('%.10g', q.value) || ' ' || q.unit, ', ')
               from log_asset li
               join asset lot on lot.id = li.asset_id
                    and lot.attributes->>'origin' = 'service'
               join log_asset ls on ls.asset_id = lot.id and ls.role = 'subject'
               join log p on p.id = ls.log_id
                    and p.type = 'purchase' and p.deleted_at is null
               join quantity q on q.log_id = p.id
                    and q.deleted_at is null and q.measure = 'price'
              where li.log_id = l.id and li.role = 'input') as cost
       from log_asset la
       join log l on l.id = la.log_id
      where la.asset_id = $1 and l.deleted_at is null
      order by l.timestamp desc`,
    [assetId],
  )
  return rows
}

export interface CostSummary {
  purchaseCost: number
  inputCost: number
  /** What it sold for, if it has been sold. Zero when it has not. */
  saleIncome: number
  outputs: { name: string; amount: number | null; unit: string | null }[]
  outputAmount: number
  costPerUnit: number | null
  unit: string | null
}

/**
 * What went in, what came out, and the cost per unit of output.
 *
 * Feed is prorated: if a feeding recorded how much of a lot it used, only
 * that share of the lot's purchase price is charged. If no amount was
 * recorded, the lot's whole cost is charged once, not once per feeding.
 *
 * `purchaseCost` is separate from `inputCost` on purpose: what an animal
 * cost to buy and what it cost to keep are different questions, and lumping
 * them would make "$340 in feed" and "$340 to buy plus feed" look the same
 * on screen. Both still add into cost-per-unit — an animal bought outright
 * is not free just because nothing was purchased *for* it afterward.
 *
 * Except ground (`inputsOnly`): a field is not used up by what it grows. A
 * hayfield bought for $50,000 would otherwise price every bale off it in
 * the thousands; its cost per bale is what was put on it — seed,
 * fertilizer, lime — over what came off.
 */
export async function assetCosts(assetId: string, opts: { inputsOnly?: boolean } = {}): Promise<CostSummary> {
  const pg = await db()

  // Divided by however many animals that purchase covered. Five cows bought
  // together are one log with five subjects and one price, so without this
  // each of them claims the whole cheque — $6,000 five times over. An even
  // split is an assumption, but it is the only one the record supports, and
  // it is right far more often than "each cost the full total".
  const purchase = await pg.query<{ purchase_cost: number }>(
    `select coalesce(sum(
              q.value / (select count(*) from log_asset s
                          where s.log_id = p.id and s.role = 'subject')
            ), 0) as purchase_cost
       from log_asset la
       join log p on p.id = la.log_id
            and p.type = 'purchase' and p.deleted_at is null
       join quantity q on q.log_id = p.id
            and q.deleted_at is null and q.measure = 'price'
      where la.asset_id = $1 and la.role = 'subject'`,
    [assetId],
  )

  const cost = await pg.query<{ input_cost: number }>(
    `with used as (
       -- Divided by however many animals shared this feeding. A round bale
       -- fed to a herd of five is one log with five subjects and one draw
       -- amount, so without this each of them claims the whole bale — five
       -- times the hay actually went out. Same reasoning as the purchase
       -- split above, and for the same reason: it is the only assumption
       -- the record supports.
       select la_in.asset_id as lot_id,
              la_in.amount / (select count(*) from log_asset s
                               where s.log_id = l.id and s.role = 'subject') as used_amount,
              -- This animal's share of the feeding, kept even when no amount
              -- was typed: the branch below still has to divide by it.
              1.0 / (select count(*) from log_asset s
                      where s.log_id = l.id and s.role = 'subject') as share
         from log_asset subj
         join log l on l.id = subj.log_id
              and l.type = 'input_application' and l.deleted_at is null
         join log_asset la_in on la_in.log_id = l.id and la_in.role = 'input'
        where subj.asset_id = $1 and subj.role = 'subject'
     ),
     per_lot as (
       select lot_id, sum(used_amount) as used_total,
              -- bool_or() doesn't exist in SQLite; max() over the 0/1 that
              -- an "is null" check already evaluates to is the same thing.
              max(used_amount is null) as unknown_amount,
              -- The largest share this animal ever had of an un-quantified
              -- feeding from this lot. Charging the whole lot price on that
              -- branch is what "we don't know how much" is meant to mean for
              -- one animal — but four pigs sharing one $20 bag are $5 each,
              -- not $20 each, whether or not anyone typed the pounds in.
              max(case when used_amount is null then share end) as unknown_share
         from used group by lot_id
     ),
     -- What a lot cost, and how much of it there was: off its purchase,
     -- or — for hay cut on the farm's own field — the worth put on each
     -- cutting (createHarvest's value), summed over every cutting that went
     -- into the lot. A harvest with no worth (eggs, milk) prices nothing,
     -- exactly as before.
     lot_purchase as (
       select lot_id, max(price) as price, max(bought) as bought from (
         select la.asset_id as lot_id,
                max(q.value) filter (where q.measure = 'price')  as price,
                max(q.value) filter (where q.measure = 'weight') as bought
           from log_asset la
           join log p on p.id = la.log_id
                and p.type = 'purchase' and p.deleted_at is null
           join quantity q on q.log_id = p.id and q.deleted_at is null
          where la.role = 'subject'
          group by la.asset_id
         union all
         select la.asset_id as lot_id,
                sum(q.value) filter (where q.measure = 'price')  as price,
                sum(q.value) filter (where q.measure <> 'price') as bought
           from log_asset la
           join log h on h.id = la.log_id
                and h.type = 'harvest' and h.deleted_at is null
           join quantity q on q.log_id = h.id and q.deleted_at is null
                and q.asset_id = la.asset_id
          where la.role = 'output'
          group by la.asset_id
       ) priced
       group by lot_id
     )
     select coalesce(sum(
       case
         when lp.price is null then 0
         when pl.unknown_amount then lp.price * pl.unknown_share
         when lp.bought > 0
           -- least() doesn't exist in SQLite; min() with 2+ plain arguments
           -- (not the aggregate form) is the same thing. used_total is never
           -- null on this branch (unknown_amount above is false), so this
           -- doesn't hit the one case where SQLite's min() and Postgres's
           -- least() disagree — least() ignores a null argument, min() does not.
           then lp.price * min(pl.used_total / lp.bought, 1)
         else lp.price
       end), 0) as input_cost
       from per_lot pl join lot_purchase lp on lp.lot_id = pl.lot_id`,
    [assetId],
  )

  // One row per lot produced, not per collection.
  //
  // A flock laying daily writes a harvest a day into the same ongoing lot,
  // and this used to return every one of them — thirty identical "Eggs,
  // Spring layers" rows on a month-old flock, hundreds on a real one.
  // Grouped, that is a single line saying how much came off it.
  //
  // Grouped by unit as well as lot so a gather recorded in dozens is never
  // silently added to one recorded in eggs; two honest rows beat one wrong
  // number. In practice a lot only ever has the one unit.
  //
  // `measure = 'weight'` used to be on that last join, which quietly broke
  // everything counted rather than weighed: an egg harvest writes
  // measure='count' (see HARVESTS), so the join matched nothing, every row
  // read "—", outputAmount stayed 0, and costPerUnit was therefore null
  // forever — the page still asking for a harvest under a month of them.
  // Any measure but price is the yield; price is money, not produce.
  const outs = await pg.query<{ name: string; amount: number | null; unit: string | null }>(
    `select a.name,
            sum(q.value) as amount,
            q.unit
       from log_asset subj
       join log h on h.id = subj.log_id
            and h.type = 'harvest' and h.deleted_at is null
       join log_asset outp on outp.log_id = h.id and outp.role = 'output'
       join asset a on a.id = outp.asset_id
       left join quantity q on q.log_id = h.id
            and q.asset_id = outp.asset_id and q.deleted_at is null
            and q.measure <> 'price'
      where subj.asset_id = $1 and subj.role = 'subject'
      group by a.id, a.name, q.unit
      order by a.name`,
    [assetId],
  )

  // The other half of the ledger. Same shape as the purchase query above,
  // reading a sale log rather than a purchase one — sellAsset() writes the
  // price into the identical measure so nothing here needs a special case.
  const sale = await pg.query<{ sale_income: number }>(
    `select coalesce(sum(q.value), 0) as sale_income
       from log_asset la
       join log sl on sl.id = la.log_id
            and sl.type = 'sale' and sl.deleted_at is null
       join quantity q on q.log_id = sl.id
            and q.deleted_at is null and q.measure = 'price'
      where la.asset_id = $1 and la.role = 'subject'`,
    [assetId],
  )

  const purchaseCost = purchase.rows[0]?.purchase_cost ?? 0
  const inputCost = cost.rows[0]?.input_cost ?? 0
  const saleIncome = sale.rows[0]?.sale_income ?? 0
  const outputs = outs.rows
  const outputAmount = outputs.reduce((s, o) => s + (o.amount ?? 0), 0)
  const unit = outputs.find((o) => o.unit)?.unit ?? null

  return {
    purchaseCost,
    inputCost,
    saleIncome,
    outputs,
    outputAmount,
    unit,
    costPerUnit: outputAmount > 0
      ? ((opts.inputsOnly ? 0 : purchaseCost) + inputCost) / outputAmount : null,
  }
}

// ------------------------------------------------------------ what to charge

export interface SaleCostInputs {
  animals: CostAnimal[]
  rows: CostLogRow[]
  lots: CostLot[]
}

/** The raw material for saleCosts() — see lib/saleCost.ts. */
export async function saleCostInputs(species: string): Promise<SaleCostInputs> {
  const pg = await db()
  const animals = await pg.query<{
    id: string; name: string; parent_id: string | null; arrived: string; left_at: string | null
  }>(SALE_COST_ANIMALS_SQL, [species])
  const rows = await pg.query<{
    log_id: string; type: CostLogRow['type']; timestamp: string; asset_id: string
    role: string; amount: number | null; price: number | null
  }>(SALE_COST_LOGS_SQL, [species])
  const lots = await pg.query<{
    id: string; name: string; material: string | null; category: string | null
    purchased_at: string; price: number | null; bought: number | null
  }>(SALE_COST_LOTS_SQL, [species])
  return {
    animals: animals.rows.map((r) => ({
      id: r.id, name: r.name, parentId: r.parent_id, arrived: r.arrived, left: r.left_at,
    })),
    rows: rows.rows.map((r) => ({
      logId: r.log_id, type: r.type, timestamp: r.timestamp, assetId: r.asset_id,
      role: r.role, amount: r.amount, price: r.price,
    })),
    lots: lots.rows.map((r) => ({
      id: r.id, name: r.name, material: r.material, category: r.category,
      purchasedAt: r.purchased_at, price: r.price, bought: r.bought,
    })),
  }
}

/**
 * `kind` is the DIRECTION, not the log type: 'purchase' is money out,
 * 'sale' is money in. Selling happens two ways — closing out an animal
 * (a `sale` log) and drawing stock out of Stores (a `disposition`) — and
 * both arrive here as 'sale', because a screen splitting money in from
 * money out has no use for the difference.
 */
export interface CostEntry {
  timestamp: string
  value: number
  material: string
  kind: 'purchase' | 'sale'
}

/**
 * Every dollar through the farm, in both directions, flat — the raw
 * material for the
 * Analytics page. Bucketing by week/month/quarter/year happens in the
 * browser (see lib/periods.ts), not here: that math depends on the
 * viewer's local calendar, and a purchase's timestamp is the only fact
 * this needs to hand over.
 */
export async function costEntries(): Promise<CostEntry[]> {
  const pg = await db()
  const { rows } = await pg.query<CostEntry>(
    // Both directions of the ledger in one pass. A purchase is money out, a
    // sale is money in; they are the same shape (a price quantity hanging
    // off a log with a subject asset) and differ only by the log type, so
    // one query with a sign is honest where two queries and a merge would
    // just be the same thing with more places to drift apart.
    //
    // A lot (hay, feed, parts) carries its own material. An animal or
    // group has none — species is the closest thing it has to one, so a
    // bought cow lands under "Cattle" rather than a catch-all. Equipment
    // has neither, but 'kind' (Tractor/Vehicle/...) plays the same role, so
    // a tractor purchase doesn't drown out everything else under "Other".
    // The category comes from a subquery rather than a join, and that is
    // load-bearing. Joining log_asset multiplies the row by the number of
    // subjects, so one $6,000 purchase covering five cows was counted five
    // times and Analytics reported $30,000 spent. One row per price, always.
    //
    // A purchase spanning two species takes the category of one of them,
    // which is a rounding of the truth rather than a wrong total — the
    // money is counted once either way.
    //
    // A tagged consumable reports as both at once — "Pig feed", "Cattle
    // hay" — because either half alone answers the wrong question. Category
    // on its own put a year of pig feed in the same row as the pigs
    // themselves, so "Pig $1,500" was $600 of feed and $900 of livestock
    // with no way to tell which; material on its own put every species'
    // feed in one "Feed" row. Together they separate what was spent
    // feeding the pigs from what was spent buying them.
    //
    // Untagged lots still fall back to their bare material, animals to
    // their species, equipment to its kind.
    // Selling produce draws it out of Stores, which is a `disposition` and
    // not a `sale` — so for as long as this counted log types, every dozen
    // eggs sold off the Sell tile recorded its price and then went missing
    // from Money in. Only the 'sold' ones: the same log type also covers
    // eating it at home, giving it away, feeding it back and spoilage, none
    // of which are income, and some of which carry a value all the same.
    //
    // Matched on the stored disposition kind, falling back to the display
    // label for rows written before that was kept — see recordDisposition.
    `select l.timestamp, q.value as value,
            case when l.type = 'purchase' then 'purchase' else 'sale' end as kind,
            coalesce(
              (select case
                        when a.attributes->>'category' is not null
                         and a.attributes->>'material' is not null
                        then a.attributes->>'category' || ' '
                             || lower(a.attributes->>'material')
                        else coalesce(a.attributes->>'category',
                                      a.attributes->>'material',
                                      a.attributes->>'species',
                                      a.attributes->>'kind')
                      end
                 from log_asset la join asset a on a.id = la.asset_id
                where la.log_id = l.id and la.role = 'subject'
                limit 1),
              'Other') as material
       from log l
       join quantity q on q.log_id = l.id and q.deleted_at is null
            and q.measure = 'price'
      where l.deleted_at is null
        and l.farm_id = (select id from active_farm)
        and (l.type in ('purchase', 'sale')
             or (l.type = 'disposition'
                 and coalesce(l.attributes->>'disposition', l.name) in ('sold', 'Sold')))
      order by l.timestamp asc`,
  )
  return rows
}

/**
 * Each animal's latest weigh-in — shown beside its box on weigh day, so a
 * typo (18 for 180) or a pig that went backwards stands out before saving.
 */
export async function lastWeights(): Promise<Record<string, { value: number; unit: string; timestamp: string }>> {
  const pg = await db()
  const { rows } = await pg.query<{ asset_id: string; value: number; unit: string; timestamp: string }>(
    `select la.asset_id, q.value, q.unit, l.timestamp
       from log l
       join log_asset la on la.log_id = l.id and la.role = 'subject'
       join quantity q on q.log_id = l.id and q.measure = 'weight' and q.deleted_at is null
      where l.type = 'weight' and l.deleted_at is null
        and l.farm_id = (select id from active_farm)
        and l.timestamp = (select max(l2.timestamp) from log l2
                             join log_asset la2 on la2.log_id = l2.id and la2.role = 'subject'
                            where la2.asset_id = la.asset_id and l2.type = 'weight' and l2.deleted_at is null)`,
  )
  return Object.fromEntries(rows.map((r) => [r.asset_id, { value: Number(r.value), unit: r.unit, timestamp: r.timestamp }]))
}

/** A weight's history for an asset, oldest first — the raw material for a growth chart. */
export async function weightHistory(assetId: string): Promise<
  { timestamp: string; value: number; unit: string }[]
> {
  const pg = await db()
  const { rows } = await pg.query<{ timestamp: string; value: number; unit: string }>(
    `select l.timestamp, q.value as value, q.unit
       from log l
       join log_asset la on la.log_id = l.id
            and la.asset_id = $1 and la.role = 'subject'
       join quantity q on q.log_id = l.id
            and q.measure = 'weight' and q.deleted_at is null
      where l.type = 'weight' and l.deleted_at is null
      order by l.timestamp asc`,
    [assetId],
  )
  return rows
}

/**
 * What this animal or flock has produced of one material, oldest first —
 * every egg collection off a flock, every milking of a cow.
 *
 * Same shape as weightHistory above so both feed the same chart.
 *
 * The quantity is joined to the output lot through q.asset_id rather than
 * through a second log_asset row. createHarvest stamps the lot's id on the
 * quantity it writes, so this stays one row per collection — joining
 * log_asset twice would multiply the row by the number of assets on the
 * log, which is exactly how a $6,000 purchase once reported as $30,000.
 */
export async function productionHistory(
  assetId: string, material: string,
): Promise<{ timestamp: string; value: number; unit: string }[]> {
  const pg = await db()
  const { rows } = await pg.query<{ timestamp: string; value: number; unit: string }>(
    `select l.timestamp, q.value as value, q.unit
       from log l
       join log_asset la on la.log_id = l.id
            and la.asset_id = $1 and la.role = 'subject'
       join quantity q on q.log_id = l.id and q.deleted_at is null
       join asset out on out.id = q.asset_id
            and out.attributes->>'material' = $2
      where l.type = 'harvest' and l.deleted_at is null
        and l.farm_id = (select id from active_farm)
      order by l.timestamp asc`,
    [assetId, material],
  )
  return rows
}

/**
 * The most recent past maintenance of one specific kind on this equipment,
 * with the hour-meter reading recorded at the time — what "how long since
 * the last oil change" is actually computed from. Matched by `kind` (the
 * log's own name, e.g. "Oil change") because service intervals are set per
 * kind of service, not for maintenance in general — an inspection three
 * weeks ago says nothing about when the oil was last changed.
 */
export async function lastServiceHours(
  assetId: string, kind: string,
): Promise<{ hours: number; timestamp: string } | null> {
  const pg = await db()
  const { rows } = await pg.query<{ hours: number; timestamp: string }>(
    `select q.value as hours, l.timestamp
       from log l
       join log_asset la on la.log_id = l.id
            and la.asset_id = $1 and la.role = 'subject'
       join quantity q on q.log_id = l.id
            and q.measure = 'hours' and q.deleted_at is null
      where l.type = 'input_application' and l.name = $2 and l.deleted_at is null
      order by l.timestamp desc
      limit 1`,
    [assetId, kind],
  )
  return rows[0] ?? null
}

// ------------------------------------------------------------ farm identity

export async function getFarmName(): Promise<string> {
  const pg = await db()
  const { rows } = await pg.query<{ name: string }>(
    `select f.name from farm f join active_farm a on a.id = f.id`,
  )
  return rows[0]?.name ?? 'My farm'
}

export async function localIsEmpty(): Promise<boolean> {
  const pg = await db()
  const { rows } = await pg.query<{ n: number }>(
    `select ((select count(*) from asset    where farm_id = (select id from active_farm)) +
             (select count(*) from log      where farm_id = (select id from active_farm)) +
             (select count(*) from location where farm_id = (select id from active_farm)) +
             -- A buyer saved before signing in is a real record someone
             -- typed. Left out, the device reads as empty, adoptFarmId()
             -- deletes the placeholder farm out from under the contact row
             -- (local FKs aren't enforced), and the orphan wedges every
             -- table behind it on the next push — purgeOrphanOutbox can't
             -- reach it either, since the farm it named is gone.
             (select count(*) from contact  where farm_id = (select id from active_farm))) as n`,
  )
  return (rows[0]?.n ?? 0) === 0
}

/**
 * Point the local database at an existing remote farm — the one this
 * account actually belongs to, not whatever placeholder id this device
 * made up on first boot.
 *
 * A device with no records of its own just switches straight over: its
 * placeholder farm was never real, so it goes. A device that already has
 * real records — someone poked around before signing in, or is helping on
 * a second farm — keeps them exactly where they are (reachable afterward
 * through the farm switcher in Settings) and the farm being joined is added
 * alongside, rather than refusing the join outright and leaving an invite
 * that can never be accepted on that device. This used to require an empty
 * device and report a conflict otherwise — reported as an invitee whose own
 * test records blocked them from ever seeing the farm they were invited to.
 */
export async function adoptFarmId(
  id: string, name: string,
): Promise<{ hadOwnRecords: boolean }> {
  const hadOwnRecords = !(await localIsEmpty())
  const pg = await db()
  const now = new Date().toISOString()
  if (!hadOwnRecords) {
    await pg.query(
      `delete from farm where id = (select id from active_farm) and id <> $1`,
      [id],
    )
  }
  await pg.query(
    `insert into farm (id, name, created_at, updated_at) values ($1, $2, $3, $4)
     on conflict (id) do update set name = excluded.name`,
    [id, name, now, now],
  )
  await setActiveFarm(id)
  return { hadOwnRecords }
}

/**
 * Drops queued pushes for any local farm the server has no membership for
 * — a placeholder from before this device ever signed in, kept around by
 * adoptFarmId() above as a second local farm rather than discarded. Left
 * queued, they fail has_farm_access() forever, and since push() (syncCore.ts)
 * pushes one table at a time and only clears a table's queue once the
 * server has accepted it, one failing table wedges every table after it —
 * `asset` blocking `log`/`quantity`/receipts too, and push-then-pull
 * ordering meaning the farm actually being joined never even gets pulled
 * down. Reported as an RLS violation on every "Sync now".
 *
 * Runs on every link, not just the moment a farm is first joined, so a
 * device already stuck this way self-heals the next time it opens rather
 * than repeating the same failure forever.
 */
export async function purgeOrphanOutbox(realFarmIds: string[]): Promise<void> {
  const pg = await db()
  const farms = await localFarms()
  const byOwnColumn = ['asset', 'log', 'term', 'location', 'contact', 'quantity', 'receipt']
  for (const farm of farms) {
    if (realFarmIds.includes(farm.id)) continue
    for (const tbl of byOwnColumn) {
      await pg.query(
        `delete from sync_outbox where tbl = $1
           and row_id in (select id from ${tbl} where farm_id = $2)`,
        [tbl, farm.id],
      )
    }
    // log_asset carries no farm_id of its own and its outbox key is
    // composite (see schema.local.sql's sync_log_asset_insert trigger).
    await pg.query(
      `delete from sync_outbox where tbl = 'log_asset'
         and row_id in (
           select l.id || '|' || la.asset_id || '|' || la.role
             from log_asset la join log l on l.id = la.log_id
            where l.farm_id = $1)`,
      [farm.id],
    )
    await pg.query(
      `delete from sync_outbox where tbl = 'receipt_blob'
         and row_id in (select id from receipt where farm_id = $1)`,
      [farm.id],
    )
    await pg.query(`delete from sync_outbox where tbl = 'farm' and row_id = $1`, [farm.id])
  }
}

/**
 * Point this device at one of the farms it holds.
 *
 * Every read is scoped through active_farm, so this one row is the whole
 * switch — no wipe, no re-pull, and it works with no signal, because the
 * other farm's records are already here.
 */
export async function setActiveFarm(id: string): Promise<void> {
  const pg = await db()
  await pg.query(`delete from active_farm`)
  await pg.query(`insert into active_farm (id) values ($1)`, [id])
  farmId = null
}

/** Every farm this device holds, for the switcher. */
export async function localFarms(): Promise<{ id: string; name: string; active: boolean }[]> {
  const pg = await db()
  const { rows } = await pg.query<{ id: string; name: string; active: number }>(
    `select f.id, f.name,
            (select count(*) from active_farm a where a.id = f.id) as active
       from farm f
      where f.deleted_at is null
      order by f.name`,
  )
  return rows.map((r) => ({ id: r.id, name: r.name, active: Number(r.active) > 0 }))
}

export async function renameFarm(name: string) {
  const pg = await db()
  await pg.query(`update farm set name = $1, updated_at = $2`, [name, new Date().toISOString()])
}

// ----------------------------------------------------------- edit & delete

export async function updateAsset(id: string, input: {
  name?: string
  attributes?: Record<string, unknown>
  /** undefined leaves group membership untouched; null pulls the animal out of any group. */
  parentId?: string | null
}) {
  const pg = await db()
  const now = new Date().toISOString()
  if (input.name !== undefined) {
    await pg.query(
      `update asset set name = $2, updated_at = $3 where id = $1`,
      [id, input.name, now],
    )
  }
  if (input.attributes !== undefined) {
    await pg.query(
      `update asset set attributes = $2, updated_at = $3 where id = $1`,
      [id, JSON.stringify(input.attributes), now],
    )
  }
  if (input.parentId !== undefined) {
    await pg.query(
      `update asset set parent_id = $2, updated_at = $3 where id = $1`,
      [id, input.parentId, now],
    )
  }
}

export async function updateLog(id: string, input: {
  name?: string | null
  notes?: string | null
  timestamp?: Date
}) {
  const pg = await db()
  const sets: string[] = []
  const vals: unknown[] = [id]
  if (input.name !== undefined) { sets.push(`name = $${vals.push(input.name)}`) }
  if (input.notes !== undefined) { sets.push(`notes = $${vals.push(input.notes)}`) }
  if (input.timestamp !== undefined) {
    sets.push(`timestamp = $${vals.push(input.timestamp.toISOString())}`)
  }
  if (sets.length === 0) return
  const updatedAtParam = vals.push(new Date().toISOString())
  await pg.query(
    `update log set ${sets.join(', ')}, updated_at = $${updatedAtParam} where id = $1`, vals,
  )
}

/**
 * Marks a log as touched by an edit — the "lite" edit trail. Left to the
 * caller to invoke, and only when something actually changed: EditLog calls
 * this once at the end of save() if any field it touched came out different
 * from what the record already held, not on every tap of Save regardless.
 */
export async function stampEdited(logId: string): Promise<void> {
  const pg = await db()
  await pg.query(
    `update log set edited_by = $2, edited_at = $3 where id = $1`,
    [logId, currentUserId, new Date().toISOString()],
  )
}

/**
 * Updates a log's existing quantity for `measure`, or creates one if the log
 * never got one — a sale closed out with the price left blank has no price
 * row to update, so without the insert path there was no way to add it
 * later and it stayed invisible to Analytics for good. `unit` is required to
 * create one (there's nothing sensible to default it to) but ignored when
 * updating, since the row already has one.
 */
export async function setQuantity(
  logId: string, measure: Measure, value: number, unit?: string, label?: string,
) {
  const pg = await db()
  const now = new Date().toISOString()
  const { rows } = await pg.query<{ id: string }>(
    `select id from quantity
      where log_id = $1 and measure = $2 and deleted_at is null limit 1`,
    [logId, measure],
  )
  if (rows[0]) {
    await pg.query(
      `update quantity set value = $2, updated_at = $3 where id = $1`,
      [rows[0].id, value, now],
    )
  } else if (unit) {
    const farm = await getFarmId()
    await pg.query(
      `insert into quantity (id, farm_id, log_id, measure, value, unit, label, created_at, updated_at)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $8)`,
      [crypto.randomUUID(), farm, logId, measure, value, unit, label ?? null, now],
    )
  }
}

export async function quantitiesFor(logId: string) {
  const pg = await db()
  const { rows } = await pg.query<{
    id: string; measure: Measure; value: number; unit: string; label: string | null
  }>(
    `select id, measure, value, unit, label
       from quantity where log_id = $1 and deleted_at is null order by measure`,
    [logId],
  )
  return rows
}

/** Log types that bring a lot into being, and the role that holds it. */
const CREATES_LOT: Record<string, 'subject' | 'output' | undefined> = {
  purchase: 'subject',
  harvest: 'output',
  processing: 'output',
}

/**
 * Soft delete. Rows are never removed: a device that has been offline must be
 * told a record died rather than simply find it missing, and the deleted_at
 * update is what syncs that fact.
 *
 * A lot exists only because some log brought it into existence: a purchase
 * bought it, or a harvest or processing run produced it. Deleting that log,
 * when nothing else has touched the lot since (no other purchase, feeding,
 * or disposition logged against it), takes the lot down with it too —
 * otherwise "delete this duplicate purchase", or "delete this butchering",
 * leaves a phantom, zero-balance lot still listed in Stores and still
 * selectable everywhere lots are picked from (Feed, Vet/Med), which is
 * exactly the record it looked like this had just deleted.
 *
 * Which role holds the lot depends on the log: a purchase's subject IS the
 * lot, while a harvest's subject is the animal or bed it came off — only its
 * output is the new lot. Reading the wrong role here would archive the
 * source instead of the product.
 */
export async function deleteLog(id: string) {
  const pg = await db()
  const now = new Date().toISOString()
  const { rows: logRows } = await pg.query<{ type: string }>(
    `select type from log where id = $1`, [id],
  )

  await pg.query(
    `update log set deleted_at = $2, updated_at = $2 where id = $1`, [id, now],
  )
  await pg.query(
    `update quantity set deleted_at = $2, updated_at = $2
      where log_id = $1 and deleted_at is null`, [id, now],
  )

  const createdRole = CREATES_LOT[logRows[0]?.type ?? '']
  if (createdRole) {
    const { rows: created } = await pg.query<{ asset_id: string }>(
      `select asset_id from log_asset where log_id = $1 and role = $2`, [id, createdRole],
    )
    for (const { asset_id } of created) {
      const { rows: untouched } = await pg.query<{ n: number }>(
        `select count(*) as n
           from log_asset la
           join log l on l.id = la.log_id and l.deleted_at is null
          where la.asset_id = $1`, [asset_id],
      )
      if (untouched[0].n === 0) {
        await pg.query(
          `update asset set deleted_at = $2, updated_at = $2
            where id = $1 and type = 'lot'`, [asset_id, now],
        )
      }
    }
  }
}

/**
 * Rename a herd or flock, taking its never-named members with it.
 *
 * Whether a member is "just headcount" or an animal in its own right is
 * read off its name — it still matches "<group> <n>" (see lib/grouping).
 * So renaming the group alone broke that link for every member at once:
 * they kept the old name, stopped matching, and all appeared on Inventory
 * as loose stock nobody had added. Reported as "I renamed one and got a
 * random 4 added to my inventory".
 *
 * Members someone actually named are left alone. Renaming the flock is not
 * a licence to rename Henrietta.
 */
export async function renameGroup(groupId: string, newName: string): Promise<void> {
  const group = await getAsset(groupId)
  if (!group) return
  const oldName = group.name
  await updateAsset(groupId, { name: newName })
  if (oldName === newName) return
  for (const m of await childAssets(groupId)) {
    const wanted = renamedMemberName(oldName, newName, m.name)
    if (wanted) await updateAsset(m.id, { name: wanted })
  }
}

export async function deleteAsset(id: string) {
  const pg = await db()
  const now = new Date().toISOString()
  await pg.query(
    `update asset set deleted_at = $2, updated_at = $2 where id = $1`, [id, now],
  )
}

// -------------------------------------------------------------- inventory

export interface LotBalance {
  id: string
  name: string
  material: string | null
  origin: string | null
  came_in: number
  went_out: number
  remaining: number
  unit: string | null
  /**
   * When this lot came into being, and who it came from. Nothing about a
   * lot's own row distinguishes one "Pig feed" from the seven other bags
   * bought under the same name — these are what a picker can actually show
   * to tell them apart.
   */
  acquired: string | null
  supplier: string | null
  /**
   * What was paid for it, from its purchase record — null for a lot nobody
   * paid for (a harvest, eggs) or bought with no price put down. So the
   * sheet that takes some out can say what that share cost, months later,
   * without anyone having to remember.
   */
  paid: number | null
  /** Which stock it was bought for, where that was set — see createPurchase. */
  category: string | null
}

/**
 * Whether a lot is finished, as opposed to merely unmeasured.
 *
 * Three states share a zero balance and only two of them are empty:
 *
 *   - bought and drawn down to nothing — finished
 *   - nothing came in, but something went out — also finished, and how a
 *     lot ends up with no record behind it: deleting the harvest that
 *     created it keeps the lot alive (a disposition still refers to it, so
 *     erasing it would leave that usage pointing at nothing) but takes its
 *     incoming quantity with it. The balance goes negative and the lot
 *     lingers in Stores with nothing to explain it.
 *   - bought, amount never recorded, nothing drawn — NOT empty, just
 *     unweighed. Hiding this one loses stock the farm actually has.
 */
export const lotIsUsedUp = (l: LotBalance) =>
  l.remaining <= 0.001 && (l.came_in > 0.001 || l.went_out > 0.001)

/**
 * What is left of each lot.
 *
 * In: what a purchase brought, or what a harvest or processing produced.
 * Out: what dispositions took (freezer withdrawals, sales, gifts) plus what
 * other logs consumed of it — feed applied to a flock, tomatoes canned into
 * sauce. The consumed amount lives on log_asset, not on a quantity, because
 * it describes how much of *that lot* a log used.
 */
export async function lotBalances(): Promise<LotBalance[]> {
  const pg = await db()
  const { rows } = await pg.query<LotBalance>(
    `with came as (
       select la.asset_id as lot_id,
              sum(q.value) as amount,
              max(q.unit) as unit
         from log_asset la
         join log l on l.id = la.log_id and l.deleted_at is null
         join quantity q on q.log_id = l.id and q.deleted_at is null
              and q.measure in ('weight','count','volume')
        where (l.type = 'purchase' and la.role = 'subject')
           or (l.type in ('harvest','processing') and la.role = 'output')
        group by la.asset_id
     ),
     -- Deliberately not folded into "came" above: that one joins quantity,
     -- so a purchase logged with no amount produces no row there at all.
     -- The date is exactly what tells those bags apart, and it is needed
     -- most for the ones carrying the least other information.
     acquired as (
       select la.asset_id as lot_id, min(l.timestamp) as at
         from log_asset la
         join log l on l.id = la.log_id and l.deleted_at is null
        where (l.type = 'purchase' and la.role = 'subject')
           or (l.type in ('harvest','processing') and la.role = 'output')
        group by la.asset_id
     ),
     paid as (
       select la.asset_id as lot_id, sum(q.value) as amount
         from log_asset la
         join log l on l.id = la.log_id and l.deleted_at is null
              and l.type = 'purchase' and la.role = 'subject'
         join quantity q on q.log_id = l.id and q.deleted_at is null
              and q.measure = 'price'
        group by la.asset_id
     ),
     taken as (
       select la.asset_id as lot_id, sum(q.value) as amount
         from log_asset la
         join log l on l.id = la.log_id and l.deleted_at is null
              and l.type = 'disposition' and la.role = 'subject'
         join quantity q on q.log_id = l.id and q.deleted_at is null
              and q.measure in ('weight','count','volume')
        group by la.asset_id
     ),
     consumed as (
       select la.asset_id as lot_id, sum(la.amount) as amount
         from log_asset la
         join log l on l.id = la.log_id and l.deleted_at is null
        where la.role = 'input' and la.amount is not null
        group by la.asset_id
     )
     select a.id, a.name,
            a.attributes->>'material' as material,
            a.attributes->>'origin'   as origin,
            a.attributes->>'supplier' as supplier,
            a.attributes->>'category' as category,
            acq.at as acquired,
            p.amount as paid,
            coalesce(c.amount, 0)                                as came_in,
            coalesce(t.amount, 0) + coalesce(u.amount, 0)        as went_out,
            coalesce(c.amount, 0) - coalesce(t.amount, 0)
              - coalesce(u.amount, 0)                            as remaining,
            c.unit
       from asset a
       left join came     c on c.lot_id = a.id
       left join acquired acq on acq.lot_id = a.id
       left join paid     p on p.lot_id = a.id
       left join taken    t on t.lot_id = a.id
       left join consumed u on u.lot_id = a.id
      where a.type = 'lot' and a.deleted_at is null
        and a.farm_id = (select id from active_farm)
        and coalesce(a.attributes->>'origin', '') <> 'service'
      -- Oldest first within a name: seven bags called "Pig feed" are only
      -- tellable apart by when they arrived, and feeding the oldest first
      -- is what someone actually does with them.
      order by (coalesce(c.amount,0) - coalesce(t.amount,0)
                - coalesce(u.amount,0)) > 0 desc, a.name, acq.at`,
  )
  return rows
}

export async function lotBalance(id: string): Promise<LotBalance | null> {
  const all = await lotBalances()
  return all.find((l) => l.id === id) ?? null
}

/** Take from a lot: eaten at home, sold, given away, fed back, or lost. */
export async function recordDisposition(input: {
  lotId: string
  kind: 'home_use' | 'sold' | 'given' | 'traded' | 'lost' | 'fed_back'
  amount: number
  unit?: string
  value?: number
  buyer?: string
  notes?: string
  /** When, if not now — eggs sold Saturday, entered Monday. */
  timestamp?: Date
}): Promise<string> {
  // Read off the unit rather than assumed: this was hardcoded to 'weight',
  // which recorded two dozen eggs sold as a weight of 24. Nothing broke —
  // lotBalances counts weight, count and volume alike, so the balance was
  // always right — but the number meant the wrong thing to anything reading
  // it afterwards. Existing rows keep whatever they were written with;
  // they are still counted, still correct in the unit that sits beside them.
  const unit = input.unit ?? 'lb'
  const quantities: QuantityInput[] = [
    { measure: measureForUnit(unit), value: input.amount, unit },
  ]
  if (input.value && input.value > 0) {
    quantities.push({ measure: 'price', value: input.value, unit: 'USD' })
  }
  return createLog({
    type: 'disposition',
    name: LABEL[input.kind],
    notes: input.notes,
    timestamp: input.timestamp,
    assets: [{ id: input.lotId, role: 'subject' }],
    quantities,
    attributes: {
      // Which of the six this was, as a value rather than only as the
      // display label in `name`. costEntries has to tell a sale from a
      // giveaway to know whether the price on it is income, and matching
      // the words on screen to do it means renaming a label quietly
      // changes the farm's accounts.
      disposition: input.kind,
      // Kept on the log itself rather than the price quantity — a sale
      // recorded before the price is known (or given away, no price at all)
      // still has somewhere to keep the buyer's name.
      ...(input.buyer ? { buyer: input.buyer } : {}),
    },
  })
}

const LABEL: Record<string, string> = {
  home_use: 'Used at home',
  sold: 'Sold',
  given: 'Given away',
  traded: 'Traded',
  lost: 'Lost or spoiled',
  fed_back: 'Fed to livestock',
}

// ------------------------------------------------------------------ tasks

/** Things not done yet, soonest first. Overdue sorts to the top naturally. */
export async function plannedLogs(): Promise<LogWithDetail[]> {
  const pg = await db()
  const { rows } = await pg.query<LogWithDetail>(
    `select l.id, l.type, l.timestamp, l.status, l.name, l.notes,
            (select group_concat(a.name, ', ' order by a.name)
               from log_asset la join asset a on a.id = la.asset_id
              where la.log_id = l.id and la.role = 'subject') as subjects,
            null as summary, null as buyer
       from log l
      where l.deleted_at is null and l.status = 'planned'
        and l.farm_id = (select id from active_farm)
      order by l.timestamp asc`,
  )
  return rows
}

export interface ExpectedBirth {
  assetId: string
  name: string
  species: string | null
  /** The day she was bred, or the day the eggs were set. */
  bredOn: string
  /** Whoever else was on the breeding log — the sire, by name. */
  sire: string | null
}

/**
 * The most recent breeding on every animal still on the farm.
 *
 * No due date is worked out here: how long a species carries is husbandry,
 * not storage, and lives in src/lib/husbandry.ts where it can be read and
 * argued with. This just answers "who was bred, when, and to what" — the
 * caller turns that into a date.
 *
 * One row per animal, not per breeding. An animal bred over several
 * seasons has a log full of them, but only the latest can still be
 * carrying; the rest are history and belong on her own profile, not on a
 * list of what is coming.
 */
export async function expectedBirths(): Promise<ExpectedBirth[]> {
  const pg = await db()
  const { rows } = await pg.query<ExpectedBirth>(
    `select a.id as "assetId", a.name as "name",
            a.attributes->>'species' as "species",
            l.timestamp as "bredOn",
            (select group_concat(s.name, ', ')
               from log_asset li join asset s on s.id = li.asset_id
              where li.log_id = l.id and li.role = 'input') as "sire"
       from log l
       join log_asset la on la.log_id = l.id and la.role = 'subject'
       join asset a on a.id = la.asset_id
      where l.type = 'breeding' and l.status = 'done' and l.deleted_at is null
        and l.farm_id = (select id from active_farm)
        and a.status = 'active' and a.deleted_at is null
        and l.timestamp = (
              select max(l2.timestamp)
                from log l2
                join log_asset la2 on la2.log_id = l2.id and la2.role = 'subject'
               where la2.asset_id = a.id and l2.type = 'breeding'
                 and l2.status = 'done' and l2.deleted_at is null)
      order by l.timestamp`,
  )
  return rows
}

/** One animal's heat record — see heatRecords(). */
export interface HeatRecord {
  assetId: string
  name: string
  species: string | null
  lastHeat: string | null
  lastBred: string | null
  heatStopped: string | null
}

/**
 * Stops an animal's heat reminders (Today, the calendar, the phone) or,
 * with null, starts them again. `after` is the heat or breeding they're
 * stopped for: a later one starts them by itself (heatRemindersStopped).
 * Kept on the animal, so it syncs and holds for everyone on the farm.
 */
export async function setHeatStopped(assetId: string, after: string | null): Promise<void> {
  const pg = await db()
  const { rows } = await pg.query<{ attributes: Record<string, unknown> }>(
    `select attributes from asset where id = $1`, [assetId],
  )
  const attributes: Record<string, unknown> = { ...(rows[0]?.attributes ?? {}) }
  if (after) attributes.heatStopped = after
  else delete attributes.heatStopped
  await updateAsset(assetId, { attributes })
}

/**
 * Every animal still on the farm with a heat or a breeding on record: her
 * last of each. As with expectedBirths(), no dates are worked out here —
 * how long a cycle runs is husbandry (heatOutlook in lib/husbandry.ts).
 */
export async function heatRecords(): Promise<HeatRecord[]> {
  const pg = await db()
  const { rows } = await pg.query<HeatRecord>(
    `select a.id as "assetId", a.name as "name",
            a.attributes->>'species' as "species",
            a.attributes->>'heatStopped' as "heatStopped",
            max(case when l.type = 'heat' then l.timestamp end) as "lastHeat",
            max(case when l.type = 'breeding' then l.timestamp end) as "lastBred"
       from asset a
       join log_asset la on la.asset_id = a.id and la.role = 'subject'
       join log l on l.id = la.log_id and l.type in ('heat', 'breeding')
            and l.status = 'done' and l.deleted_at is null
            and l.farm_id = (select id from active_farm)
      where a.type = 'animal' and a.status = 'active' and a.deleted_at is null
        and a.farm_id = (select id from active_farm)
      group by a.id, a.name, a.attributes
     having max(case when l.type = 'heat' then l.timestamp end) is not null`,
  )
  return rows
}

export async function planTask(input: {
  name: string
  due: Date
  notes?: string
  assetId?: string
  type?: string
}): Promise<string> {
  return createLog({
    type: input.type ?? 'activity',
    name: input.name,
    notes: input.notes,
    timestamp: input.due,
    status: 'planned',
    assets: input.assetId ? [{ id: input.assetId, role: 'subject' }] : [],
  })
}

/**
 * Mark a task done. The timestamp moves to now rather than staying on the
 * date it was planned for, because the history should record when the work
 * actually happened.
 */
export async function completeTask(id: string) {
  const pg = await db()
  const now = new Date().toISOString()
  await pg.query(
    `update log set status = 'done', timestamp = $2, updated_at = $2
      where id = $1`, [id, now],
  )
}

export async function cancelTask(id: string) {
  const pg = await db()
  await pg.query(
    `update log set status = 'cancelled', updated_at = $2 where id = $1`,
    [id, new Date().toISOString()],
  )
}

// -------------------------------------------------------------- receipts

export interface ReceiptMeta {
  id: string
  log_id: string
  captured_at: string
  mime: string
  byte_size: number
  /** False when only the metadata row has reached this device — see hasLocalData. */
  local: boolean
}

/** One row per receipt for a year's export: the receipt plus what it documents. */
export interface ReceiptForExport extends ReceiptMeta {
  purchase_name: string | null
  supplier: string | null
  amount: number | null
  timestamp: string
}

/**
 * Store a captured receipt against a purchase log.
 *
 * Two rows, matching the two tables: the small `receipt` row syncs with
 * everything else, while the bytes go to receipt_blob, which is pushed but
 * never bulk-pulled. Written in that order so the blob's foreign key has
 * something to point at.
 */
export async function addReceipt(logId: string, image: {
  data: string; mime: string; byteSize: number; width: number; height: number
}): Promise<string> {
  const pg = await db()
  const farm = await getFarmId()
  const id = crypto.randomUUID()
  const now = new Date().toISOString()

  await pg.query(
    `insert into receipt
       (id, farm_id, log_id, captured_at, mime, byte_size, width, height, created_at, updated_at)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
    [id, farm, logId, now, image.mime, image.byteSize, image.width, image.height, now, now],
  )
  await pg.query(
    `insert into receipt_blob (receipt_id, data) values ($1, $2)`,
    [id, image.data],
  )
  return id
}

/** Metadata for one purchase's receipts. Never selects `data` — see receiptData. */
export async function receiptsForLog(logId: string): Promise<ReceiptMeta[]> {
  const pg = await db()
  // SQLite counts, so `local` arrives as 0/1 and is mapped to a boolean
  // below. Omit rather than intersect: `boolean & number` is `never`.
  const { rows } = await pg.query<Omit<ReceiptMeta, "local"> & { local: number }>(
    `select r.id, r.log_id, r.captured_at, r.mime, r.byte_size,
            (select count(*) from receipt_blob b where b.receipt_id = r.id) as local
       from receipt r
      where r.log_id = $1 and r.deleted_at is null
        and r.farm_id = (select id from active_farm)
      order by r.captured_at`,
    [logId],
  )
  return rows.map((r) => ({ ...r, local: Number(r.local) > 0 }))
}

/**
 * The image itself, if this device happens to hold it — null means it lives
 * on the server and has not been fetched yet (lib/receipts.ts does that).
 * Kept separate from the metadata queries so a list never drags hundreds of
 * megabytes of base64 through a SELECT to render a row of filenames.
 */
export async function receiptData(id: string): Promise<string | null> {
  const pg = await db()
  const { rows } = await pg.query<{ data: string }>(
    `select data from receipt_blob where receipt_id = $1`, [id],
  )
  return rows[0]?.data ?? null
}

/** Caches a blob fetched from the server. Callers must be inside applying(). */
export async function putReceiptData(id: string, data: string): Promise<void> {
  const pg = await db()
  await pg.query(
    `insert into receipt_blob (receipt_id, data) values ($1, $2)
     on conflict (receipt_id) do update set data = excluded.data`,
    [id, data],
  )
}

/**
 * Every purchase and every sale in a year on the farm's clock, receipt or
 * not, with what it was and who it was with — lib/taxYear.ts turns these
 * into the "for taxes" spreadsheet. Only money that actually moved: a
 * purchase or sale with a price, and stock sold out of Stores. Not a
 * harvest's worth (what it's charged at when fed), which is no money in.
 */
export async function yearMoney(year: number): Promise<MoneyRow[]> {
  const pg = await db()
  const { rows } = await pg.query<MoneyRow & { has_receipt: number }>(
    `select l.timestamp, l.type, l.name, l.notes,
            (select sum(q.value) from quantity q where q.log_id = l.id
               and q.deleted_at is null and q.measure = 'price') as amount,
            a.name as item, a.type as "itemType",
            coalesce(a.attributes->>'material', a.attributes->>'species', a.attributes->>'kind') as kind,
            a.attributes->>'origin' as origin,
            case when l.type = 'purchase' then a.attributes->>'supplier'
                 else l.attributes->>'buyer' end as party,
            (select pr.name from asset pr where pr.id = l.attributes->>'project_id') as project,
            exists (select 1 from receipt r where r.log_id = l.id and r.deleted_at is null) as has_receipt
       from log l
       left join asset a on a.id = (select la.asset_id from log_asset la
                                     where la.log_id = l.id and la.role = 'subject' limit 1)
      where l.deleted_at is null and l.status = 'done'
        and l.farm_id = (select id from active_farm)
        and (l.type in ('purchase', 'sale')
             or (l.type = 'disposition'
                 and coalesce(l.attributes->>'disposition', l.name) in ('sold', 'Sold')))
        and ${farmYearSql('l.timestamp', '$2')} = $1
        and exists (select 1 from quantity q where q.log_id = l.id
                      and q.deleted_at is null and q.measure = 'price')
      order by l.timestamp`,
    [String(year), await farmYearShift()],
  )
  return rows.map((r) => ({ ...r, amount: Number(r.amount), hasReceipt: Number(r.has_receipt) > 0 }))
}

/** Calendar years that have at least one receipt, newest first. */
export async function receiptYears(): Promise<number[]> {
  const pg = await db()
  const { rows } = await pg.query<{ y: string }>(
    `select distinct ${farmYearSql('l.timestamp', '$1')} as y
       from receipt r join log l on l.id = r.log_id
      where r.deleted_at is null and l.deleted_at is null
        and r.farm_id = (select id from active_farm)
      order by y desc`,
    [await farmYearShift()],
  )
  return rows.map((r) => Number(r.y)).filter((y) => Number.isFinite(y))
}

/**
 * Everything a year's export needs, in one pass: the receipt, the purchase
 * it documents, and what that purchase cost. Dated by the purchase's own
 * timestamp rather than when the photo was taken — a receipt photographed in
 * January for a December purchase belongs in December's tax year.
 */
export async function receiptsForYear(year: number): Promise<ReceiptForExport[]> {
  const pg = await db()
  const { rows } = await pg.query<Omit<ReceiptForExport, "local"> & { local: number }>(
    `select r.id, r.log_id, r.captured_at, r.mime, r.byte_size,
            (select count(*) from receipt_blob b where b.receipt_id = r.id) as local,
            l.name as purchase_name, l.timestamp,
            (select value from quantity q
              where q.log_id = l.id and q.measure = 'price' and q.deleted_at is null
              limit 1) as amount,
            -- Supplier lives on the lot the purchase created, not on the
            -- price quantity: createPurchase() writes it into the asset's
            -- attributes alongside material and origin.
            (select a.attributes->>'supplier' from log_asset la
               join asset a on a.id = la.asset_id
              where la.log_id = l.id and la.role = 'subject'
                and a.deleted_at is null
              limit 1) as supplier
       from receipt r
       join log l on l.id = r.log_id
      where r.deleted_at is null and l.deleted_at is null
        and r.farm_id = (select id from active_farm)
        and ${farmYearSql('l.timestamp', '$2')} = $1
      order by l.timestamp`,
    [String(year), await farmYearShift()],
  )
  return rows.map((r) => ({ ...r, local: Number(r.local) > 0 }))
}

/** Soft delete, same as everything else — a device offline must be told it died. */
export async function deleteReceipt(id: string): Promise<void> {
  const pg = await db()
  const now = new Date().toISOString()
  await pg.query(
    `update receipt set deleted_at = $2, updated_at = $2 where id = $1`, [id, now],
  )
}

/**
 * Sell an animal, a group or a lot: archive it, and record what it fetched.
 *
 * Until this existed the app could tell you everything a pig cost and
 * nothing about what it earned, so "did we make money on those pigs?" — the
 * question a farm actually asks — had no answer anywhere in the data. The
 * money is a `sale` log with a price quantity, deliberately the same shape a
 * purchase uses, so anything that already understands prices can read it
 * without a special case.
 *
 * Price is optional. A closed-out animal with the amount left blank is still
 * a truthful record of it leaving; refusing to archive without a number
 * would just push people to type a fake one.
 */
/** One buyer's part of an animal's sale — the whole of it, or a half hog. */
export interface SalePart {
  buyer?: string
  /** How much of the animal this buyer took: 1, or ½ for a half hog. */
  share: number
  /** A set price for this part. Ignored when sold by hanging weight. */
  price?: number
  /**
   * What this buyer paid the butcher — not the farm's money, so never part
   * of the price or the profit. Kept on the sale so a past half hog can be
   * quoted to the next customer at what it cost them all in.
   */
  butcherCost?: number
}

export async function sellAsset(input: {
  assetId: string
  notes?: string
  /**
   * Sold by the pound of hanging weight, at this rate — the usual way a
   * whole or half hog is sold. The weight comes back from the butcher days
   * later, so the sale is recorded now with no price, and finished with
   * completeWeightSale() once the weight is in. The animal still leaves the
   * farm today: it is not being fed while the butcher has it.
   */
  hangingRate?: number
  /**
   * The carcass's hanging weight, when it is already known at the time of
   * the sale — the butcher's sheet came back before the sale was entered.
   * The sale is then finished on the spot, priced from it, rather than
   * waiting on Today's reminder.
   */
  hangingLb?: number
  /**
   * Who bought it. One part for an animal sold whole; two halves for a hog
   * split between two families. Each part is its own sale log, so each
   * buyer is credited with their own money in Buyers and Money in, tied
   * together by a shared split_id so Today asks for the weight once.
   */
  parts?: SalePart[]
  /** Shorthand for a single buyer taking the whole animal. */
  buyer?: string
  price?: number
  butcherCost?: number
  /** When it was sold, if not now — a sale entered a few days late. */
  timestamp?: Date
}): Promise<void> {
  const asset = await getAsset(input.assetId)
  const byWeight = input.hangingRate != null && input.hangingRate > 0
  const parts: SalePart[] = input.parts?.length ? input.parts
    : [{ buyer: input.buyer, share: 1, price: input.price, butcherCost: input.butcherCost }]
  const splitId = parts.length > 1 ? crypto.randomUUID() : null
  const weighed = byWeight && input.hangingLb != null && input.hangingLb > 0
  const name = asset?.name ?? 'stock'

  for (const part of parts) {
    const whole = Math.abs(part.share - 1) < 0.001
    await createLog({
      type: 'sale',
      name: whole ? `Sold ${name}` : `Sold ${shareLabel(part.share)} ${name}`,
      notes: input.notes,
      timestamp: input.timestamp,
      assets: [{ id: input.assetId, role: 'subject' }],
      quantities: byWeight
        ? (weighed ? [
          { measure: 'weight', value: input.hangingLb! * part.share, unit: 'lb', label: 'hanging' },
          { measure: 'price', unit: 'USD', value: weightSalePrice({
            ratePerLb: input.hangingRate!, share: part.share,
          }, input.hangingLb!) },
        ] : [])
        // The price is what the buyer owes the farm. Their butcher bill is
        // kept beside it on the log (butcher_cost), never added in.
        : part.price != null && part.price >= 0
          ? [{ measure: 'price', value: part.price, unit: 'USD' }]
          : [],
      // On the log rather than the price quantity's label, which is where
      // this used to ride: with no price there is no quantity row at all, so
      // a sale recorded before the cheque is worked out lost the buyer
      // entirely. Same slot recordDisposition uses, so both ways of selling
      // read back through one field (see LogWithDetail.buyer).
      attributes: {
        ...(part.buyer ? { buyer: part.buyer } : {}),
        ...(whole ? {} : { share: part.share }),
        ...(splitId ? { split_id: splitId } : {}),
        ...(byWeight ? { pricing: 'hanging_weight', rate_per_lb: input.hangingRate } : {}),
        ...(part.butcherCost && part.butcherCost > 0
          ? { butcher_cost: part.butcherCost } : {}),
      },
    })
  }
  await archiveAsset(input.assetId, 'sold')
}

export interface SaleSummary {
  /** Everything the sale brought in, across every buyer's part. */
  income: number
  /** Hanging weight sold, summed over the parts — the whole carcass. */
  hangingLb: number
  /** Some part is still waiting on its price (a weight not yet back). */
  pending: boolean
  sold: boolean
  /** Each buyer's part, for quoting the next one: what they took, what they
   * paid the farm, and what they paid the butcher on top. */
  parts: {
    buyer: string | null; share: number; hangingLb: number | null
    price: number | null; butcherCost: number
  }[]
}

/**
 * What an animal's sale came to, for the profit beside its cost. Summed over
 * every sale log on it: a hog sold as two halves is two logs.
 */
export async function saleSummary(assetId: string): Promise<SaleSummary> {
  const pg = await db()
  const { rows } = await pg.query<{
    income: number | null; hanging: number | null; pending: number; n: number
    buyer: string | null; share: string | number | null; butcher: string | number | null
  }>(
    `select
       (select sum(q.value) from quantity q
         where q.log_id = l.id and q.measure = 'price' and q.deleted_at is null) as income,
       (select sum(q.value) from quantity q
         where q.log_id = l.id and q.measure = 'weight' and q.label = 'hanging'
           and q.deleted_at is null) as hanging,
       case when exists (select 1 from quantity q
         where q.log_id = l.id and q.measure = 'price' and q.deleted_at is null)
         then 0 else 1 end as pending,
       1 as n,
       l.attributes->>'buyer' as buyer,
       l.attributes->>'share' as share,
       l.attributes->>'butcher_cost' as butcher
       from log_asset la
       join log l on l.id = la.log_id and l.type = 'sale' and l.deleted_at is null
      where la.asset_id = $1 and la.role = 'subject'`,
    [assetId],
  )
  return {
    income: rows.reduce((t, r) => t + (Number(r.income) || 0), 0),
    hangingLb: rows.reduce((t, r) => t + (Number(r.hanging) || 0), 0),
    pending: rows.some((r) => Number(r.pending) === 1),
    sold: rows.length > 0,
    parts: rows.map((r) => ({
      buyer: r.buyer,
      share: Number(r.share) || 1,
      hangingLb: r.hanging != null ? Number(r.hanging) : null,
      price: r.income != null ? Number(r.income) : null,
      butcherCost: Number(r.butcher) || 0,
    })),
  }
}

/**
 * What an animal (or a whole group, summed over its members) cost to
 * raise, the same figure What to charge shows: its purchase, the feed
 * logged to it, its share of feed marked for its species, and vet and
 * other inputs. Null for anything with no species to work it out by.
 */
export async function raisedCost(asset: Asset): Promise<AnimalCost | null> {
  const species = String(asset.attributes?.species ?? '').trim()
  if (!species) return null
  const inputs = await saleCostInputs(species)
  const { byAnimal } = saleCosts(species, inputs.animals, inputs.rows, inputs.lots)
  const ids = asset.type === 'group'
    ? inputs.animals.filter((a) => a.parentId === asset.id).map((a) => a.id)
    : [asset.id]
  const sum: AnimalCost = { bought: 0, feedLogged: 0, feedShared: 0, other: 0, total: 0 }
  for (const id of ids) {
    const c = byAnimal.get(id)
    if (!c) continue
    sum.bought += c.bought; sum.feedLogged += c.feedLogged
    sum.feedShared += c.feedShared; sum.other += c.other; sum.total += c.total
  }
  return ids.some((id) => byAnimal.has(id)) ? sum : null
}

/** How one sale log was priced, for editing it after the fact. */
export interface SaleTerms {
  byWeight: boolean
  /** This buyer's part of the animal — ½ for a half hog. */
  share: number
  ratePerLb: number | null
  butcherCost: number
  /** The whole carcass's hanging weight, if it has been entered. */
  hangingLb: number | null
  /** What this buyer owes in all, fee included, if it has a price yet. */
  price: number | null
  /** The other buyers' sale logs, when the animal was split. */
  siblingIds: string[]
}

export async function saleTermsFor(logId: string): Promise<SaleTerms | null> {
  const pg = await db()
  const { rows } = await pg.query<{
    type: string; share: string | number | null; pricing: string | null
    rate: string | number | null; fee: string | number | null; split_id: string | null
    part_lb: number | null; price: number | null
  }>(
    `select l.type,
            l.attributes->>'share' as share,
            l.attributes->>'pricing' as pricing,
            l.attributes->>'rate_per_lb' as rate,
            l.attributes->>'butcher_cost' as fee,
            l.attributes->>'split_id' as split_id,
            (select q.value from quantity q
              where q.log_id = l.id and q.measure = 'weight' and q.label = 'hanging'
                and q.deleted_at is null limit 1) as part_lb,
            (select q.value from quantity q
              where q.log_id = l.id and q.measure = 'price'
                and q.deleted_at is null limit 1) as price
       from log l where l.id = $1`,
    [logId],
  )
  const r = rows[0]
  if (!r || r.type !== 'sale') return null
  const share = Number(r.share) || 1
  let siblingIds: string[] = []
  if (r.split_id) {
    const sib = await pg.query<{ id: string }>(
      `select id from log
        where farm_id = (select id from active_farm)
          and type = 'sale' and deleted_at is null
          and attributes->>'split_id' = $1 and id <> $2`,
      [r.split_id, logId],
    )
    siblingIds = sib.rows.map((x) => x.id)
  }
  return {
    byWeight: r.pricing === 'hanging_weight',
    share,
    ratePerLb: Number(r.rate) > 0 ? Number(r.rate) : null,
    butcherCost: Number(r.fee) || 0,
    hangingLb: r.part_lb != null ? r.part_lb / share : null,
    price: r.price,
    siblingIds,
  }
}

/** Merges into a log's attributes rather than replacing them — a sale's
 * buyer, share and split_id ride there too. */
/**
 * Who a sale (or eggs sold, given away or traded out of Stores) went to,
 * and which of those it was — for Edit record. null buyer when none was
 * put down.
 */
export async function logBuyerFor(logId: string): Promise<{ buyer: string | null; disposition: string | null }> {
  const pg = await db()
  const { rows } = await pg.query<{ buyer: string | null; disposition: string | null }>(
    `select attributes->>'buyer' as buyer, attributes->>'disposition' as disposition
       from log where id = $1 and farm_id = (select id from active_farm)`,
    [logId],
  )
  return rows[0] ?? { buyer: null, disposition: null }
}

/**
 * Sets or clears who a sale went to, after the fact: the buyer left off
 * when it was entered, or the wrong one picked. The buyer is kept by name
 * on the log (see recordDisposition and sellAsset), so Buyers and Money in
 * pick it up from there.
 */
export async function setLogBuyer(logId: string, buyer: string | null): Promise<void> {
  await mergeLogAttributes(logId, { buyer: buyer?.trim() || undefined })
}

async function mergeLogAttributes(logId: string, patch: Record<string, unknown>) {
  const pg = await db()
  const { rows } = await pg.query<{ attributes: Record<string, unknown> | string | null }>(
    `select attributes from log where id = $1`, [logId],
  )
  const raw = rows[0]?.attributes
  const current = typeof raw === 'string' ? JSON.parse(raw || '{}') : (raw ?? {})
  await pg.query(
    `update log set attributes = $2, updated_at = $3 where id = $1`,
    [logId, JSON.stringify({ ...current, ...patch }), new Date().toISOString()],
  )
}

/**
 * Turns a sale into (or corrects) a sale by hanging weight, after the fact:
 * the pig closed out with a blank price before by-weight existed, or a
 * rate typed wrong. With the weight, the price is worked out and written.
 *
 * The weight is the whole carcass's, so it prices every buyer's part of a
 * split animal at once, each at its own rate and share — entering it
 * on Smith's half should not leave Jones's half waiting on a number the
 * farm already has. A part with no rate of its own takes this one's.
 */
export async function setSaleByWeight(logId: string, input: {
  ratePerLb: number; butcherCost: number; hangingLb?: number
}): Promise<void> {
  await mergeLogAttributes(logId, {
    pricing: 'hanging_weight',
    rate_per_lb: input.ratePerLb,
    processing_fee: undefined,
    butcher_cost: input.butcherCost > 0 ? input.butcherCost : undefined,
  })
  if (!(input.hangingLb && input.hangingLb > 0)) return
  const terms = await saleTermsFor(logId)
  if (!terms) return
  for (const id of [logId, ...terms.siblingIds]) {
    const t = id === logId ? terms : await saleTermsFor(id)
    if (!t) continue
    const rate = t.ratePerLb ?? input.ratePerLb
    if (id !== logId && !t.byWeight) {
      await mergeLogAttributes(id, { pricing: 'hanging_weight', rate_per_lb: rate })
    }
    await setQuantity(id, 'weight', input.hangingLb * t.share, 'lb', 'hanging')
    await setQuantity(id, 'price', weightSalePrice(
      { ratePerLb: rate, share: t.share }, input.hangingLb), 'USD')
  }
}

/**
 * Sets a sale's agreed price, and what the buyer paid their butcher, after
 * the fact. Turns a by-weight sale back into a set price if it was one.
 * The butcher cost is kept for reference only, never added to the price.
 */
export async function setSalePrice(logId: string, input: {
  price: number; butcherCost: number
}): Promise<void> {
  await mergeLogAttributes(logId, {
    pricing: undefined,
    rate_per_lb: undefined,
    processing_fee: undefined,
    butcher_cost: input.butcherCost > 0 ? input.butcherCost : undefined,
  })
  await setQuantity(logId, 'price', input.price, 'USD')
}

export interface WeightSalePart {
  logId: string
  buyer: string | null
  share: number
  butcherCost: number
}

/** An animal sold by hanging weight, to one buyer or split between several. */
export interface WeightSale {
  /** The split it belongs to, or its one log's id when sold whole. */
  key: string
  timestamp: string
  /** What was sold — usually one animal, a group if the whole lot went. */
  names: string[]
  assetIds: string[]
  ratePerLb: number
  /** One per buyer still waiting on a price. */
  parts: WeightSalePart[]
}

/**
 * Animals sold by hanging weight whose weight has not come back yet — the
 * reminder on Today. A part is pending until it has a price: entering the
 * weight writes one, and so does typing a price straight in under Records,
 * either of which takes that part off the list.
 */
export async function pendingWeightSales(): Promise<WeightSale[]> {
  const pg = await db()
  const { rows } = await pg.query<{
    id: string; timestamp: string; buyer: string | null; split_id: string | null
    share: number | string | null; rate: number | string | null; fee: number | string | null
    name: string; asset_id: string
  }>(
    `select l.id, l.timestamp,
            l.attributes->>'buyer' as buyer,
            l.attributes->>'split_id' as split_id,
            l.attributes->>'share' as share,
            l.attributes->>'rate_per_lb' as rate,
            l.attributes->>'butcher_cost' as fee,
            a.name, a.id as asset_id
       from log l
       join log_asset la on la.log_id = l.id and la.role = 'subject'
       join asset a on a.id = la.asset_id
      where l.farm_id = (select id from active_farm)
        and l.type = 'sale' and l.deleted_at is null
        and l.attributes->>'pricing' = 'hanging_weight'
        and not exists (
          select 1 from quantity q
           where q.log_id = l.id and q.measure = 'price' and q.deleted_at is null)
      order by l.timestamp asc, a.name`,
  )
  const byKey = new Map<string, WeightSale>()
  for (const r of rows) {
    const key = r.split_id ?? r.id
    let sale = byKey.get(key)
    if (!sale) {
      sale = { key, timestamp: r.timestamp, names: [], assetIds: [],
        ratePerLb: Number(r.rate) || 0, parts: [] }
      byKey.set(key, sale)
    }
    if (!sale.assetIds.includes(r.asset_id)) { sale.assetIds.push(r.asset_id); sale.names.push(r.name) }
    if (!sale.parts.some((p) => p.logId === r.id)) {
      sale.parts.push({
        logId: r.id, buyer: r.buyer,
        share: Number(r.share) || 1, butcherCost: Number(r.fee) || 0,
      })
    }
  }
  return [...byKey.values()]
}

/**
 * Finishes a hanging-weight sale: the carcass weight the butcher reported,
 * shared out between the buyers. Each part gets its own share of the weight
 * (labelled "hanging") and the price that share comes to, so each record
 * still says how its price was reached.
 */
export async function completeWeightSale(sale: WeightSale, hangingLb: number): Promise<void> {
  for (const part of sale.parts) {
    await setQuantity(part.logId, 'weight', hangingLb * part.share, 'lb', 'hanging')
    await setQuantity(part.logId, 'price', weightSalePrice(
      { ratePerLb: sale.ratePerLb, share: part.share }, hangingLb,
    ), 'USD')
  }
}

// ------------------------------------------------------------ past stock

export interface ClosedOutAsset {
  id: string
  name: string
  species: string | null
  /** sold | died | culled | processed | harvested — why it left. */
  outcome: string | null
  /** ISO date it left the farm. */
  leftAt: string
  /** What it sold for, 0 if it wasn't sold. */
  income: number
}

/**
 * Animals and groups that have left the farm.
 *
 * Inventory is present tense — a species with nothing left stops appearing
 * there, because a pig icon over "0 animals" tells someone they have pigs
 * when they have none. This is where those records go instead: browsable by
 * the year they left, which is also the shape a season summary wants.
 *
 * Dated by the sale or harvest that ended it where there is one, falling
 * back to updated_at. That fallback is not ideal — editing an old record
 * moves its updated_at, and closing out as died or culled writes no log at
 * all to date from — but it is the only timestamp those paths leave behind,
 * and being a year out on a culled animal beats omitting it.
 *
 * Excludes group members (reached through their group, and archived with it,
 * so counting both would double every bird in a flock) and the external
 * sire/dam stubs that only exist to be pointed at from a Bloodline field.
 */
export async function closedOutStock(): Promise<ClosedOutAsset[]> {
  const pg = await db()
  const { rows } = await pg.query<{
    id: string; name: string; species: string | null
    outcome: string | null; left_at: string; income: number
  }>(
    `select a.id, a.name,
            a.attributes->>'species' as species,
            a.terminal_event as outcome,
            coalesce(
              (select max(l.timestamp) from log_asset la
                 join log l on l.id = la.log_id and l.deleted_at is null
                where la.asset_id = a.id and la.role = 'subject'
                  and l.type in ('sale', 'harvest')),
              a.updated_at) as left_at,
            (select coalesce(sum(q.value), 0) from log_asset la
               join log l on l.id = la.log_id
                    and l.type = 'sale' and l.deleted_at is null
               join quantity q on q.log_id = l.id
                    and q.measure = 'price' and q.deleted_at is null
              where la.asset_id = a.id and la.role = 'subject') as income
       from asset a
      where a.type in ('animal', 'group')
        and a.farm_id = (select id from active_farm)
        and a.status = 'archived'
        and a.deleted_at is null
        and a.parent_id is null
        and a.attributes->>'external' is null
      order by left_at desc`,
  )
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    species: r.species,
    outcome: r.outcome,
    leftAt: r.left_at,
    income: Number(r.income) || 0,
  }))
}

/**
 * Several individual animals at once, with no group over them.
 *
 * Five beef cows are five records — each gets its own tag, weights, vet
 * visits and eventually its own sale price. A group is the right shape for
 * seventy-five broilers that are fed, treated and sold as one batch, and
 * the wrong shape for a handful of cattle. Before this, adding five cows
 * meant either wrapping them in a herd they did not need or going through
 * the form five times.
 *
 * Batched the same way createGroupWithMembers batches its members, and for
 * the same reason: one statement rather than one round-trip per head, each
 * of which would re-read the farm id and fire its own outbox trigger.
 */
export async function createAnimals(input: {
  name: string
  count: number
  attributes?: Record<string, unknown>
}): Promise<string[]> {
  const pg = await db()
  const farm = await getFarmId()
  const attrs = JSON.stringify(input.attributes ?? {})
  const now = new Date().toISOString()
  const ids: string[] = []
  const CHUNK = 200

  for (let start = 1; start <= input.count; start += CHUNK) {
    const end = Math.min(start + CHUNK - 1, input.count)
    const values: unknown[] = []
    const tuples: string[] = []
    for (let i = start; i <= end; i++) {
      const id = crypto.randomUUID()
      ids.push(id)
      const b = values.length
      tuples.push(`($${b + 1}, $${b + 2}, 'animal', $${b + 3}, $${b + 4}, $${b + 5}, $${b + 6})`)
      // Numbered only when there is more than one: a single animal keeps
      // the name that was typed, not "Bluebell 1".
      values.push(id, farm, input.count > 1 ? `${input.name} ${i}` : input.name,
        attrs, now, now)
    }
    await pg.query(
      `insert into asset (id, farm_id, type, name, attributes, created_at, updated_at)
       values ${tuples.join(', ')}`,
      values,
    )
  }
  return ids
}

// ------------------------------------------------------------------ names

/**
 * Each store, item name or kind in use on this farm's purchases, with how
 * many use it — what the Buy sheet suggests from, and what Settings' Tidy
 * up names lists. Kinds include the ones not used yet, at zero, so a merge
 * can go into any kind the farm has.
 */
export async function nameUsage(kind: NameKind): Promise<NameUse[]> {
  const pg = await db()
  const { rows } = await pg.query<{ name: string; count: number }>(NAME_USAGE_SQL[kind])
  const used = rows.filter((r) => r.name).map((r) => ({ name: r.name, count: Number(r.count) || 0 }))
  if (kind !== 'kind') return used
  const terms = await listTerms('material')
  return [...used, ...terms.filter((t) => !used.some((u) => u.name === t)).map((t) => ({ name: t, count: 0 }))]
}

/** Every use of `from` becomes `into` — see MERGE_NAME_SQL. */
export async function mergeNames(kind: NameKind, from: string, into: string): Promise<void> {
  if (!from || !into || from === into) return
  const pg = await db()
  for (const sql of MERGE_NAME_SQL[kind]) await pg.query(sql, [from, into])
}

// --------------------------------------------------------- farm settings

/** A farm-wide setting's value, or null — see settingsSql.ts. */
export async function getFarmSetting(setting: string): Promise<string | null> {
  const pg = await db()
  const { rows } = await pg.query<{ value: string }>(GET_SETTING_SQL, [setting])
  return rows[0]?.value || null
}

/** Sets a farm-wide setting for every member's phone, or clears it (null). */
export async function setFarmSetting(setting: string, value: string | null): Promise<void> {
  const pg = await db()
  await pg.query(CLEAR_SETTING_SQL, [setting])
  if (value) await pg.query(SET_SETTING_SQL, [crypto.randomUUID(), setting, value, new Date().toISOString()])
}
