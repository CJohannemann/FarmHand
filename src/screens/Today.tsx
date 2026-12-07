import { Fragment, useEffect, useState } from 'react'
import { useSave } from '../lib/useSave'
import { useAsync } from '../lib/useAsync'
import {
  CATEGORIZABLE_MATERIALS, createHarvest, createLog, createPurchase, createTerm, expectedBirths, heatRecords,
  lastHarvestWorth, lastWeights,
  listAssets, listContacts, listTerms, lotBalances, lotIsUsedUp, plannedLogs, recentLogs,
  completeWeightSale, nameUsage, pendingWeightSales, recordDisposition, sellAsset, setLotCategory,
  type LotBalance, type WeightSale, type WeightSalePart,
} from '../db/queries'
import { shareLabel, weightSalePrice } from '../lib/saleCost'
import type { Asset, AssetType, LogWithDetail } from '../db/types'
import type { PreparedImage } from '../lib/image'
import { useMembersMap } from '../lib/members'
import { ReceiptCapture } from './ReceiptCapture'
import { QuickBuy, type DetailedStart } from './QuickBuy'
import { DateField, dateToSave, todayKey } from './DateField'
import { linesFromScan } from '../lib/scanToForm'
import { InputForm } from './AssetDetail'
import { NameInput } from './NameInput'
import { SERVICE_MATERIALS, quickPurchaseName } from '../lib/purchaseKinds'
import { NEW_PROJECT, ProjectSelect, resolveProject } from './ProjectSelect'
import { HARVESTS, tilesFor, type HarvestSpec } from '../lib/tiles'
import {
  formatMoney, formatQty, ignoreArrowKeysOnNumberInput,
  ignoreScrollOnNumberInput, onNumericChange,
} from '../lib/numeric'
import { dueLabel, heatIsNear, heatOutlook, pluralSpecies, upcomingBirth } from '../lib/husbandry'
import { groupUnits } from '../lib/units'
import { getFarmLocation } from '../lib/weather'
import { Sheet } from './Sheet'
import { AssetSelect, OTHER } from './AssetSelect'
import {
  AnimalSaleFields, animalSaleInput, animalSaleReady, EMPTY_ANIMAL_SALE, type AnimalSaleDraft,
} from './AnimalSaleFields'
import { BuyerSelect, EMPTY_BUYER_DRAFT, resolveBuyer, type BuyerDraft } from './BuyerSelect'
import { LogList } from './LogList'
import { EditLog } from './EditLog'
import { TaskList, type BirthRow } from './TaskList'
import { ChoreSheet } from './ChoreSheet'
import { Calendar } from './Calendar'
import { Search } from './Search'
import { WeatherPlace, WeatherStrip } from './Weather'

export function Today({ onGoToStock, onGoToAnimal }: {
  onGoToStock: () => void
  /** Opens one animal's own profile on the Inventory tab. */
  onGoToAnimal: (assetId: string) => void
}) {
  const [open, setOpen] = useState<string | null>(null)
  const [editing, setEditing] = useState<LogWithDetail | null>(null)
  // The chore whose details are open, if any — the same sheet the Plan
  // tile and "+ Add a chore" open empty.
  const [chore, setChore] = useState<LogWithDetail | null>(null)
  // The month calendar, rendered in this screen's place rather than as a
  // tab of its own — the same shape Stock uses to open an animal's profile.
  const [calendar, setCalendar] = useState(false)
  // Search, rendered in this screen's place the same way.
  const [searching, setSearching] = useState(false)
  // Today and yesterday only. This is the Today screen — a list still
  // showing last month's feeding because nothing has happened since is
  // answering a question nobody asked here. The whole history is one tap
  // away under Analytics > Records, which is what the empty state says.
  //
  // The cap is a safety valve rather than the point: two days of a busy
  // farm is rarely twenty entries, but it should not be able to push the
  // tab bar off the bottom of the screen if it is.
  const recent = useAsync(() => recentLogs(20, 2), [])
  const membersById = useMembersMap()
  const tasks = useAsync(() => plannedLogs(), [])
  // Who is due, drawn from the breeding logs rather than from a planned
  // task written at the same time: moving a breeding date moves the due
  // date with it, and a breeding deleted takes its row off the list.
  // Nothing to keep in step, and nothing left behind.
  const births = useAsync(() => expectedBirths(), [])
  // Heats to watch for — worked out from the heat and breeding logs the
  // same way, so a heat recorded or deleted moves these with it.
  const heats = useAsync(() => heatRecords(), [])
  const assets = useAsync(() => listAssets(), [])
  // Animals sold by hanging weight whose weight is not back yet. Easy to
  // forget otherwise: the animal has left, nothing on the farm is waiting
  // on it, and the sale sits in Records with no price.
  const weightSales = useAsync(() => pendingWeightSales(), [])
  const [weighing, setWeighing] = useState<WeightSale | null>(null)
  // Held here rather than inside WeatherPlace so that saving a location in
  // the strip's picker can refresh the place name above it — see
  // WeatherPlace's own comment for why its private copy never could.
  const farmLoc = useAsync(() => getFarmLocation(), [])

  // Tiles follow the farm: no Eggs button without birds, no Honey without bees.
  const tiles = tilesFor(assets.data ?? [])
  const harvest = open ? HARVESTS[open] : undefined

  const done = () => {
    setOpen(null); setChore(null)
    recent.reload(); tasks.reload(); assets.reload(); births.reload(); heats.reload(); weightSales.reload()
  }

  const dueRows: BirthRow[] = (births.data ?? [])
    .map((b) => upcomingBirth(b))
    .filter((b) => b !== null)
    .sort((a, b) => a.days - b.days)
    .map((b) => ({
      assetId: b.assetId,
      species: b.species,
      title: `${b.name} due to ${b.term.verb}`,
      when: [
        `${b.due.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })} · ${dueLabel(b.days)}`,
        b.sire ? `by ${b.sire}` : '',
      ].filter(Boolean).join(' · '),
      late: b.days < 0,
    }))

  // Only inside the few days she wants watching — see heatIsNear.
  const heatRows: BirthRow[] = (heats.data ?? [])
    .map((h) => ({ h, o: heatOutlook(h) }))
    .filter((x) => x.o !== null && heatIsNear(x.o))
    .sort((a, b) => a.o!.days - b.o!.days)
    .map(({ h, o }) => ({
      assetId: h.assetId,
      species: h.species,
      title: o!.kind === 'return' ? `Watch ${h.name} for a return to heat` : `${h.name} may come into heat`,
      when: `around ${o!.date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })} · ${
        o!.days < 0 ? (o!.days === -1 ? 'yesterday' : `${-o!.days} days ago`) : dueLabel(o!.days)}`,
      late: false,
    }))

  // What the Calendar card says it is holding. Counted off what this screen
  // has already loaded rather than a query of its own — the point is a
  // reason to tap, not a second source of truth.
  const monthEnd = new Date(new Date().getFullYear(), new Date().getMonth() + 1, 0, 23, 59, 59)
  const choresThisMonth = (tasks.data ?? [])
    .filter((t) => new Date(t.timestamp) <= monthEnd).length
  // dueRows is already only what upcomingBirth() lets through — inside its
  // ~30-day lead window — so "still coming" is the whole count minus the
  // overdue ones. No date arithmetic of its own to get wrong.
  const birthsComing = dueRows.filter((b) => !b.late).length
  const calendarSummary = [
    choresThisMonth > 0
      ? `${choresThisMonth} ${choresThisMonth === 1 ? 'chore' : 'chores'}` : '',
    birthsComing > 0
      ? `${birthsComing} due to give birth` : '',
    heatRows.length > 0
      ? `${heatRows.length} to watch for heat` : '',
  ].filter(Boolean).join(' · ')

  if (searching) {
    return <Search onBack={() => setSearching(false)} onOpenAsset={onGoToAnimal} />
  }

  if (calendar) {
    return (
      <Calendar onBack={() => { setCalendar(false); tasks.reload() }}
        onOpenAnimal={onGoToAnimal} />
    )
  }

  return (
    <div className="screen">
      {/* Search rides on the title line rather than taking a row of its
          own. As a full-width row it sat between the date and the farm's
          place name — three stacked lines of left-aligned text competing
          before the screen had said anything, which read as clutter. A
          magnifier costs no height at all. */}
      <div className="screenhead">
        <h1>Today</h1>
        <button className="icon searchbtn" aria-label="Search"
          onClick={() => setSearching(true)}>🔍</button>
      </div>
      <p className="tagline">
        {new Date().toLocaleDateString(undefined,
          { weekday: 'long', month: 'long', day: 'numeric' })}
      </p>
      <WeatherPlace placeName={farmLoc.data?.placeName ?? null} />

      <WeatherStrip onLocationChanged={farmLoc.reload} />

      <div className="tiles">
        {tiles.map((t) => (
          <button key={t.kind} className="tile" onClick={() => setOpen(t.kind)}>
            <span className="glyph">{t.glyph}</span>
            {t.label}
          </button>
        ))}
      </div>

      {assets.data && assets.data.length === 0 && (
        <div className="empty" style={{ marginTop: '0.75rem' }}>
          <p style={{ margin: '0 0 0.75rem' }}>
            Buy, Note and Plan work for any farm — but the rest show up once
            you add what you keep: eggs once there are birds, milk once there
            is a cow, picking once something is planted.
          </p>
          <button className="primary" onClick={onGoToStock}>+ Add to your inventory</button>
        </div>
      )}

      {/*
        Chores sit above Recent, and stay on screen even when the list is
        empty: "what still needs doing" is the question this screen exists
        to answer, and an empty list is worth saying out loud rather than
        leaving the screen silent about it.

        No "add" control of its own — the Chore tile above opens the same
        sheet, and two ways to do one thing a thumb's width apart reads as
        two different things.
      */}
      {(weightSales.data ?? []).length > 0 && (
        <>
          <h2 className="section">Waiting on butcher weight</h2>
          <ul className="assetlist">
            {weightSales.data!.map((w) => (
              <li key={w.key}>
                <button className="assetrow" onClick={() => setWeighing(w)}>
                  <span className="asset-name">{w.names.join(', ')}</span>
                  <span className="asset-meta">
                    {[partsSummary(w), `${formatMoney(w.ratePerLb)}/lb`].filter(Boolean).join(' · ')}
                    <span className="chev">›</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}

      <h2 className="section">Farm chores</h2>
      <TaskList
        tasks={tasks.data ?? []}
        births={[...dueRows, ...heatRows]}
        onOpen={setChore}
        onOpenAnimal={onGoToAnimal}
        onChanged={() => { tasks.reload(); recent.reload() }}
      />
      {!tasks.loading && (tasks.data ?? []).length === 0 && dueRows.length === 0 && heatRows.length === 0 && (
        <p className="empty">
          Nothing on the list. Tap <strong>Chore</strong> above to add one —
          fencing, worming, a vet appointment, anything that needs doing.
        </p>
      )}

      {/* The whole month, one tap away. The list above is "what's next";
          this is "what does the month look like" — a different question,
          and one a list sorted soonest-first cannot answer. */}
      <ul className="assetlist" style={{ marginTop: '0.75rem' }}>
        <li>
          <button className="assetrow" onClick={() => setCalendar(true)}>
            <span className="asset-name">Calendar</span>
            <span className="asset-meta">
              {calendarSummary || 'Nothing planned yet'}
              <span className="chev">›</span>
            </span>
          </button>
        </li>
      </ul>

      <h2 className="section">Recent</h2>
      <LogList logs={recent.data ?? []} loading={recent.loading} onSelect={setEditing}
        membersById={membersById}
        empty="Nothing in the last couple of days. Everything you have ever logged is under Analytics > Records." />

      {editing && (
        <EditLog log={editing} onClose={() => setEditing(null)}
          onChanged={() => { setEditing(null); recent.reload() }} />
      )}

      {harvest && (
        <ProduceForm spec={harvest} onDone={done} onClose={() => setOpen(null)} />
      )}
      {weighing && (
        <WeightSaleSheet sale={weighing} onClose={() => setWeighing(null)}
          onDone={() => { setWeighing(null); done() }} />
      )}
      {open === 'feed'   && <FeedForm   onDone={done} onClose={() => setOpen(null)} />}
      {open === 'sell'   && <SellForm   onDone={done} onClose={() => setOpen(null)} />}
      {open === 'vet'    && <VetForm    onDone={done} onClose={() => setOpen(null)} />}
      {open === 'weigh'  && <WeighDayForm onDone={done} onClose={() => setOpen(null)} />}
      {open === 'buy'    && <BuySheet   onDone={done} onClose={() => setOpen(null)} />}
      {open === 'note'   && <NoteForm   onDone={done} onClose={() => setOpen(null)} />}
      {open === 'plan'   && <ChoreSheet onDone={done} onClose={() => setOpen(null)} />}
      {chore && (
        <ChoreSheet chore={chore} onDone={done} onClose={() => setChore(null)} />
      )}
    </div>
  )
}

type FormProps = { onDone: () => void; onClose: () => void }

/**
 * Eggs, milk, honey and picking are the same act: something the farm keeps
 * yielded something, and carried on existing. One form, four labels.
 *
 * Goes through createHarvest() (not a bare quantity log) so it adds to a
 * running "on hand" lot the way a harvest anywhere else in the app does —
 * eggs collected here and never seen again in Stores was exactly the gap
 * reported: this was writing a diary entry, not stock.
 */
function ProduceForm({ spec, onDone, onClose }: FormProps & { spec: HarvestSpec }) {
  const [amount, setAmount] = useState('')
  const [asset, setAsset] = useState('')
  const n = Number(amount)
  // 'pick' (produce, from a planting) has no producibleMaterial concept —
  // the type filter below already restricts it to plantings, which is all
  // the narrowing it needs.
  const producing =
    spec.kind === 'eggs' ? 'eggs' as const :
    spec.kind === 'milk' ? 'milk' as const :
    spec.kind === 'honey' ? 'honey' as const :
    undefined

  // Milk fed to the calves, cull produce to the pigs: what one unit is
  // worth when it's fed, so it costs them something. Optional, and it
  // starts at what was used last time, so the daily milking doesn't ask
  // again. Not on eggs or honey, which a farm rarely feeds.
  const priced = spec.kind === 'milk' || spec.kind === 'pick'
  const last = useAsync(
    () => (priced ? lastHarvestWorth(spec.material, asset || null) : Promise.resolve(null)),
    [priced, spec.material, asset],
  )
  const [worth, setWorth] = useState<string | null>(null)
  const worthShown = worth ?? (last.data != null ? last.data.toFixed(2) : '')

  const save = async () => {
    await createHarvest({
      sourceId: asset || undefined,
      outputName: spec.title,
      material: spec.material,
      amount: n,
      unit: spec.unit,
      measure: spec.measure,
      value: priced && Number(worthShown) > 0 ? Number(worthShown) * n : undefined,
    })
    onDone()
  }
  const { run, busy, error } = useSave(save)

  return (
    <Sheet title={spec.title} onClose={onClose}>
      <label className="field">
        <span>{spec.prompt}</span>
        <input
          type="number" inputMode={spec.measure === 'count' ? 'numeric' : 'decimal'}
          min="0" autoFocus value={amount}
          onChange={onNumericChange(setAmount, { integer: spec.measure === 'count' })}
          onWheel={ignoreScrollOnNumberInput}
          onKeyDown={ignoreArrowKeysOnNumberInput} placeholder={spec.placeholder}
        />
      </label>
      <AssetSelect value={asset} onChange={setAsset} types={spec.from} producing={producing}
        label="Where from? (optional)" autoSelectSingle />
      {priced && (
        <label className="field">
          <span>Worth per {spec.unit} ($, optional)</span>
          <input type="number" inputMode="decimal" min="0" value={worthShown}
            onChange={onNumericChange((v: string) => setWorth(v))}
            onWheel={ignoreScrollOnNumberInput} onKeyDown={ignoreArrowKeysOnNumberInput}
            placeholder={spec.kind === 'milk' ? '4.50' : '2.00'} />
          <small className="hint">
            What it's charged at if it's fed to animals
            {last.data != null ? ' — the same as last time' : '; leave it blank if none of it is'}.
          </small>
        </label>
      )}
      <button className="primary" disabled={busy || !(n > 0)} onClick={run}>{busy ? "Saving…" : "Save"}</button>
      {error && <p className="error">{error}</p>}
    </Sheet>
  )
}

/**
 * Selling out of Stores, in one tap from the first screen.
 *
 * This is not a new way to record a sale — it is the same
 * recordDisposition() the lot's own sheet on Inventory writes, reached
 * without going to find the lot first. That sheet still exists and still
 * does more (gave it away, fed it back, spoiled); this one does the thing
 * a farm does weekly, and defaults to it rather than opening on "ate it at
 * home" and making every sale start with a correction.
 *
 * Livestock is deliberately not on the list. Selling an animal ends it —
 * it archives the record and closes out its costs — which is a different
 * act from selling a dozen eggs, and belongs where the animal's other
 * endings are rather than on a tile meant for the routine. The hint below
 * says where to find it instead of leaving someone hunting.
 *
 * Purchased stock is left off too. "Sold what?" is asking what the farm
 * produced and sold, not offering back the pig feed it bought last week —
 * that read as the app not knowing the difference between the two. Selling
 * a purchased lot (a farm reselling part of a hay load) is still possible,
 * just from that lot's own sheet on Inventory rather than this shortcut.
 */
/**
 * The butcher's weight is back: enter it, see what the sale comes to, save.
 * The weight and the price both land on the original sale, so it reads in
 * Records as a finished sale and drops off Today's list.
 */
function WeightSaleSheet({ sale, onDone, onClose }: FormProps & { sale: WeightSale }) {
  const [lb, setLb] = useState('')
  const n = Number(lb)
  const { run, busy, error } = useSave(async () => {
    await completeWeightSale(sale, n)
    onDone()
  })
  const split = sale.parts.length > 1 || sale.parts.some((p) => p.share < 0.999)
  const owed = (p: WeightSalePart) => weightSalePrice({ ratePerLb: sale.ratePerLb, share: p.share }, n)
  return (
    <Sheet title={`${sale.names.join(', ')} — hanging weight`} onClose={onClose}>
      <p className="hint">
        Sold {new Date(sale.timestamp).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}
        {' '}at {formatMoney(sale.ratePerLb)}/lb{partsSummary(sale) ? ` — ${partsSummary(sale)}` : ''}.
      </p>
      <label className="field">
        <span>Hanging weight of the whole carcass (lb)</span>
        <input type="number" inputMode="decimal" min="0" autoFocus value={lb}
          onChange={onNumericChange(setLb)} onWheel={ignoreScrollOnNumberInput}
          onKeyDown={ignoreArrowKeysOnNumberInput} placeholder="180" />
      </label>
      {n > 0 && sale.parts.map((p) => (
        <div className="costbox" key={p.logId} style={{ marginBottom: '0.75rem' }}>
          <div className="costrow">
            <span>
              {split ? `${shareLabel(p.share)} · ` : ''}{formatQty(n * p.share)} lb × {formatMoney(sale.ratePerLb)}
            </span>
            <span>{formatMoney(sale.ratePerLb * n * p.share)}</span>
          </div>
          <div className="costrow strong">
            <span>{p.buyer ? `${p.buyer} owes you` : 'They owe you'}</span>
            <span>{formatMoney(owed(p))}</span>
          </div>
          {/* The butcher is paid by the buyer, not through the farm — shown
              only so the all-in figure is there to quote next time. */}
          {p.butcherCost > 0 && (
            <>
              <div className="costrow">
                <span>Butcher (they pay)</span><span>{formatMoney(p.butcherCost)}</span>
              </div>
              <div className="costrow">
                <span>All in for them · {formatMoney((owed(p) + p.butcherCost) / (n * p.share))}/lb</span>
                <span>{formatMoney(owed(p) + p.butcherCost)}</span>
              </div>
            </>
          )}
        </div>
      ))}
      <button className="primary" disabled={busy || !(n > 0)} onClick={run}>
        {busy ? 'Saving…' : 'Save'}
      </button>
      {error && <p className="error">{error}</p>}
    </Sheet>
  )
}

/** "Smith ½, Jones ½" — who is waiting on this carcass, and for how much of it. */
function partsSummary(sale: WeightSale): string {
  const whole = sale.parts.length === 1 && sale.parts[0].share > 0.999
  return sale.parts
    .map((p) => [p.buyer, whole ? '' : shareLabel(p.share)].filter(Boolean).join(' '))
    .filter(Boolean).join(', ')
}

/** Prefixes an animal's id in the Sell picker, which also lists lots. */
const ANIMAL_PREFIX = 'animal:'

/**
 * Selling anything: produce out of Stores, or an animal. An animal used to
 * be sellable only from Close out on its own page, so the one button on
 * this screen labelled Sell offered eggs and hay and never the pig being
 * sold — which read as the app having no way to sell an animal at all.
 * Picking an animal here records the same sale Close out does.
 */
function SellForm({ onDone, onClose }: FormProps) {
  const [picked, setPicked] = useState('')
  const [amount, setAmount] = useState('')
  const [price, setPrice] = useState('')
  const [sale, setSale] = useState<AnimalSaleDraft>(EMPTY_ANIMAL_SALE)
  const [notes, setNotes] = useState('')
  const [date, setDate] = useState(todayKey())
  const [buyerId, setBuyerId] = useState('')
  const [buyerDraft, setBuyerDraft] = useState<BuyerDraft>(EMPTY_BUYER_DRAFT)
  const { data: lots } = useAsync(() => lotBalances(), [])
  const { data: assets } = useAsync(() => listAssets(['animal', 'group']), [])
  const { data: contacts } = useAsync(() => listContacts(), [])

  const animalId = picked.startsWith(ANIMAL_PREFIX) ? picked.slice(ANIMAL_PREFIX.length) : null
  const lot = animalId ? '' : picked

  // Same rule as the feed picker: what is actually still there, plus
  // whatever is already selected so a lot cannot vanish mid-edit.
  const sellable = (lots ?? []).filter((l) =>
    l.origin !== 'purchased' && (!lotIsUsedUp(l) || l.id === lot))
  const selected = sellable.find((l) => l.id === lot)
  const unit = selected?.unit ?? 'lb'
  const n = Number(amount)
  // Only where there is a balance to exceed: a lot bought without its
  // amount recorded has no ceiling to warn about, and treating an unknown
  // as zero would block a sale that is perfectly real.
  const over = !!selected && selected.came_in > 0 && n > selected.remaining + 0.001

  // Every animal still here, group members included — two pigs out of a
  // pen of four are sold one at a time, to different buyers.
  const animals = (assets ?? []).filter((a) => a.status === 'active' && !a.attributes?.external)
  const bySpecies = new Map<string, Asset[]>()
  for (const a of animals) {
    const sp = String(a.attributes?.species ?? '').trim() || 'Other'
    const list = bySpecies.get(sp)
    if (list) list.push(a); else bySpecies.set(sp, [a])
  }
  const speciesGroups = [...bySpecies].sort(([a], [b]) => a.localeCompare(b))

  // One thing to sell is not a choice worth making someone make — same
  // reasoning as the "Where from?" picker on an egg collection.
  useEffect(() => {
    if (!picked && sellable.length === 1 && animals.length === 0) setPicked(sellable[0].id)
  }, [picked, sellable.length, animals.length])

  const save = async () => {
    if (animalId) {
      await sellAsset({
        timestamp: dateToSave(date),
        assetId: animalId, ...await animalSaleInput(sale, contacts ?? []),
        notes: notes.trim() || undefined,
      })
    } else {
      const buyer = await resolveBuyer(contacts ?? [], buyerId, buyerDraft)
      await recordDisposition({
        timestamp: dateToSave(date),
        lotId: lot,
        kind: 'sold',
        amount: n,
        unit,
        value: Number(price) > 0 ? Number(price) : undefined,
        buyer,
        notes: notes.trim() || undefined,
      })
    }
    onDone()
  }
  const { run, busy, error } = useSave(save)
  const ready = animalId ? animalSaleReady(sale) : !!lot && n > 0

  return (
    <Sheet title="Sold" onClose={onClose}>
      <label className="field">
        <span>Sold what?</span>
        <select value={picked} onChange={(e) => setPicked(e.target.value)}>
          <option value="">— pick one —</option>
          {speciesGroups.map(([sp, list]) => (
            <optgroup key={sp} label={sp === 'Other' ? 'Animals' : pluralSpecies(sp)}>
              {list.map((a) => (
                <option key={a.id} value={ANIMAL_PREFIX + a.id}>
                  {/* Selling a group sells every animal in it; said out
                      loud, since it sits a row away from one of them. */}
                  {a.type === 'group' ? `${a.name} — the whole group` : a.name}
                </option>
              ))}
            </optgroup>
          ))}
          {sellable.length > 0 && (
            <optgroup label="From stores">
              {sellable.map((l) => (
                <option key={l.id} value={l.id}>{lotLabel(l)}</option>
              ))}
            </optgroup>
          )}
        </select>
        {sellable.length === 0 && animals.length === 0 && (
          <small className="hint">
            Nothing to sell yet — collecting eggs, milk, honey or produce puts it
            here, and so does adding animals under Inventory.
          </small>
        )}
      </label>

      {animalId ? (
        <AnimalSaleFields draft={sale} onDraft={setSale} contacts={contacts ?? []} />
      ) : (
        <>
          <div className="pair">
            <label className="field">
              <span>How much{selected ? ` (${unit})` : ''}</span>
              <input type="number" inputMode="decimal" min="0" value={amount}
                onChange={onNumericChange(setAmount)} onWheel={ignoreScrollOnNumberInput}
                onKeyDown={ignoreArrowKeysOnNumberInput} placeholder="24" />
            </label>
            <label className="field">
              <span>For ($)</span>
              <input type="number" inputMode="decimal" min="0" value={price}
                onChange={onNumericChange(setPrice)} onWheel={ignoreScrollOnNumberInput}
                onKeyDown={ignoreArrowKeysOnNumberInput} placeholder="8" />
            </label>
          </div>

          {selected && selected.came_in > 0 && (
            <p className={over ? 'hint warn' : 'hint'}>
              {over
                ? `Only ${formatQty(selected.remaining)} ${unit} left — saving this `
                  + 'anyway takes the balance below zero.'
                : `${formatQty(selected.remaining)} ${unit} on hand.`}
            </p>
          )}
        </>
      )}

      {/* An animal's buyers are part of its sale fields above — there can
          be more than one of them. */}
      {!animalId && (
        <BuyerSelect contacts={contacts ?? []} buyerId={buyerId} onBuyerId={setBuyerId}
          draft={buyerDraft} onDraft={setBuyerDraft} />
      )}

      <label className="field">
        <span>Note (optional)</span>
        <input value={notes} onChange={(e) => setNotes(e.target.value)}
          placeholder={animalId ? 'Picked up Saturday' : 'Half off for cash'} />
      </label>

      <DateField value={date} onChange={setDate} />
      <button className="primary" disabled={busy || !ready} onClick={run}>
        {busy ? 'Saving…' : 'Save'}
      </button>
      {error && <p className="error">{error}</p>}
    </Sheet>
  )
}

const SPECIES_PREFIX = 'species:'

/** Animals and groups eligible to be fed — same filter AssetSelect applies. */
function feedEligible(assets: Asset[]): Asset[] {
  return assets.filter((a) => a.status === 'active' && !a.parent_id && !a.attributes?.external)
}

interface SubjectOption { value: string; label: string }
/** A run of options under one heading — null label renders with no
 * <optgroup> wrapper, for the whole-herd section at the top. */
interface SubjectGroup { label: string | null; options: SubjectOption[] }

/**
 * "Fed what?" needs an option a dropdown of individuals doesn't have: the
 * whole herd. A round bale isn't eaten by one cow, and picking just one to
 * stand in for all five would charge that one animal the cost of feeding
 * the other four.
 *
 * Every such whole-herd option — "All cattle (5)", a named group like
 * "Spring layers" — sits together at the top, ahead of any individual, so
 * the choice that keeps a bale's cost from landing on one animal is the
 * first thing offered rather than buried inside its own species. Below
 * that, individuals are grouped by species (an <optgroup> each) instead of
 * running together alphabetically by name, which is how a farm actually
 * thinks about "who's eating this" — cattle as a set, then which cow.
 */
function feedSubjectOptions(assets: Asset[]): SubjectGroup[] {
  const eligible = feedEligible(assets)
  const bySpecies = new Map<string, Asset[]>()
  const noSpecies: Asset[] = []
  for (const a of eligible) {
    if (a.type !== 'animal') continue
    const species = String(a.attributes?.species ?? '').trim()
    if (!species) { noSpecies.push(a); continue }
    const list = bySpecies.get(species)
    if (list) list.push(a); else bySpecies.set(species, [a])
  }
  const sortedSpecies = [...bySpecies].sort(([a], [b]) => a.localeCompare(b))

  const wholeHerd: SubjectOption[] = []
  for (const [species, members] of sortedSpecies) {
    if (members.length > 1) {
      wholeHerd.push({
        value: SPECIES_PREFIX + species,
        label: `All ${pluralSpecies(species)} (${members.length})`,
      })
    }
  }
  for (const g of eligible) {
    if (g.type === 'group') wholeHerd.push({ value: g.id, label: g.name })
  }

  const groups: SubjectGroup[] = []
  if (wholeHerd.length > 0) groups.push({ label: null, options: wholeHerd })
  for (const [species, members] of sortedSpecies) {
    groups.push({ label: pluralSpecies(species), options: members.map((m) => ({ value: m.id, label: m.name })) })
  }
  if (noSpecies.length > 0) {
    groups.push({ label: 'Other', options: noSpecies.map((a) => ({ value: a.id, label: a.name })) })
  }
  return groups
}

/**
 * Checkboxes for "which animals": whole herds and "All Goats (7)" first,
 * then each animal under its species — the same choices "Fed what?" has
 * always offered, more than one at a time.
 */
function SubjectChecklist({ label, groups, values, onChange }: {
  label: string
  groups: SubjectGroup[]
  values: string[]
  onChange: (v: string[]) => void
}) {
  const toggle = (v: string) => onChange(values.includes(v) ? values.filter((x) => x !== v) : [...values, v])
  return (
    <div className="field">
      <span>{label}</span>
      <div className="checklist">
        {groups.map((g, i) => (
          <fieldset key={g.label ?? `all-${i}`}>
            {g.label && <legend>{g.label}</legend>}
            {g.options.map((o) => (
              <label key={o.value} className="check">
                <input type="checkbox" checked={values.includes(o.value)} onChange={() => toggle(o.value)} />
                <span>{o.label}</span>
              </label>
            ))}
          </fieldset>
        ))}
        {groups.length === 0 && <p className="hint">Nothing added yet — see Inventory.</p>}
      </div>
    </div>
  )
}

/** Every animal and herd covered by the boxes ticked, once each. */
function subjectIdsFor(assets: Asset[], picked: string[]): string[] {
  return [...new Set(picked.flatMap((p) => feedSubjectIds(assets, p)))]
}

/** Expands a picked "Fed what?" value into the real asset ids it covers. */
function feedSubjectIds(assets: Asset[], picked: string): string[] {
  if (!picked) return []
  if (!picked.startsWith(SPECIES_PREFIX)) return [picked]
  const species = picked.slice(SPECIES_PREFIX.length)
  return feedEligible(assets)
    .filter((a) => a.type === 'animal' && String(a.attributes?.species ?? '') === species)
    .map((a) => a.id)
}

/**
 * What the Feeding sheet will offer to draw from. Minerals are put out for
 * stock the same way feed is — a block that never appears here is one whose
 * cost never reaches the animals that ate it.
 */
const FEED_MATERIALS = ['Feed', 'Hay', 'Mineral']
/**
 * What the farm produced itself that also gets fed: milk to the calves or
 * piglets, cull produce or its own grain to the pigs. Only what the farm
 * made (origin 'produced') — bought canning tomatoes aren't feed.
 */
const FED_PRODUCE = ['Milk', 'Produce']

/** "Sep 5" — enough to tell one bag from the next without crowding the row. */
const shortDate = (iso: string) =>
  new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })

/**
 * Seven bags all called "Pig feed" are indistinguishable by name alone —
 * which is exactly what the picker used to show. What separates them is
 * how much is left, when it was bought, and who from, so the row carries
 * all three where they're known.
 */
function lotLabel(l: LotBalance): string {
  const parts: string[] = []
  // came_in is 0 both for "bought nothing" and for "bought, amount not
  // recorded" — only claim a balance when something was actually counted.
  if (l.came_in > 0) {
    parts.push(l.remaining > 0
      ? `${formatQty(l.remaining)} ${l.unit ?? ''} left`.replace('  ', ' ')
      : 'used up')
  }
  if (l.acquired) parts.push(shortDate(l.acquired))
  if (l.supplier) parts.push(l.supplier)
  return parts.length > 0 ? `${l.name} — ${parts.join(' · ')}` : l.name
}

/**
 * Splits the lot list into labelled sections, one per kind of stock the feed
 * was bought for — the divider a long undifferentiated list was crying out
 * for, and <optgroup> is the only thing a <select> will take one from.
 *
 * Grouping on the purchase category rather than the lot's name is what puts
 * "Chicken feed" and "Chicken Scratch" under one heading instead of filing
 * them apart alphabetically.
 *
 * Row order inside each section is left exactly as lotBalances() returned
 * it — on hand first, then by name, then oldest first within a name.
 * Untagged lots fall to a General section at the end, the same place
 * Inventory puts animals with no species set.
 */
function groupFeedLots(lots: LotBalance[]): { label: string; lots: LotBalance[] }[] {
  const buckets = new Map<string, LotBalance[]>()
  for (const l of lots) {
    const key = l.category?.trim() || ''
    const bucket = buckets.get(key)
    if (bucket) bucket.push(l)
    else buckets.set(key, [l])
  }
  return [...buckets.entries()]
    .sort(([a], [b]) => {
      if (a === '') return 1
      if (b === '') return -1
      return a.localeCompare(b)
    })
    .map(([key, lots]) => ({
      label: key ? pluralSpecies(key) : 'General',
      lots,
    }))
}

/**
 * Feeding from a lot draws it down for real — the amount here is what
 * lotBalances() reads back as "went out", so Stores shows what is actually
 * left instead of just what was ever bought. The unit rides whatever the
 * lot was bought in (round bales, pounds, whatever) rather than assuming lb.
 */
/** One feed on the Feeding sheet: which bag, who it's for, how much. */
interface FeedLine { lot: string; amount: string; category: string }

function FeedForm({ onDone, onClose }: FormProps) {
  // Who ate it: as many as were fed — one bale to the cows and the horses.
  const [subjects, setSubjects] = useState<string[]>([])
  // Grain and hay at the same feeding, feed and a mineral: as many lines as
  // went out. Each is saved as its own feeding record (see save), so a
  // feed's own amount and unit stay on its own record.
  const [lines, setLines] = useState<FeedLine[]>([{ lot: '', amount: '', category: '' }])
  const { data: lots } = useAsync(() => lotBalances(), [])
  const { data: candidates } = useAsync(() => listAssets(['animal', 'group']), [])
  const { data: species } = useAsync(() => listTerms('species'), [])
  const chosenLots = lines.map((l) => l.lot)
  // Edible, and still actually there. A bag that has been fed out is not a
  // thing you can feed from, and leaving it in the list is one more
  // identical-looking row to pick the wrong one out of.
  //
  // lotIsUsedUp draws the one distinction that matters here: a lot bought
  // without its amount recorded has no balance to run out and stays
  // pickable, while one drawn to nothing — or one whose incoming record was
  // deleted out from under it — does not.
  //
  // Safe to hide because a balance is derived from logs, never stored:
  // deleting the feeding that emptied a lot puts it straight back here.
  // Verified in db/test/verify-local.mjs.
  const feedLots = (lots ?? []).filter((l) =>
    (FEED_MATERIALS.includes(l.material ?? '')
      || (FED_PRODUCE.includes(l.material ?? '') && l.origin === 'produced'))
    && (!lotIsUsedUp(l) || chosenLots.includes(l.id)))
  const feedGroups = groupFeedLots(feedLots)

  const optionGroups = feedSubjectOptions(candidates ?? [])
  const options = optionGroups.flatMap((g) => g.options)
  // One thing to feed on the whole farm: ticked already.
  useEffect(() => {
    if (subjects.length === 0 && options.length === 1) setSubjects([options[0].value])
  }, [subjects.length, options.length])
  const subjectIds = subjectIdsFor(candidates ?? [], subjects)

  const setLine = (i: number, patch: Partial<FeedLine>) =>
    setLines(lines.map((l, j) => (j === i ? { ...l, ...patch } : l)))
  // Which stock the chosen lot is for, settable right here rather than only
  // back on the purchase. A bale bought by the load isn't obviously for one
  // species when it's paid for — it becomes so the first time it's fed —
  // and that is the moment someone is actually looking at it. Follows the
  // lot: picking one fills in what it's already tagged with.
  const pickLot = (i: number, lotId: string) =>
    setLine(i, { lot: lotId, category: lots?.find((l) => l.id === lotId)?.category ?? '' })

  const save = async () => {
    // No feed picked at all still records that they were fed.
    const toSave = lines.some((l) => l.lot) ? lines.filter((l) => l.lot) : [lines[0]]
    for (const line of toSave) {
      const selected = lots?.find((l) => l.id === line.lot)
      const unit = selected?.unit ?? 'lb'
      await createLog({
        type: 'input_application',
        name: 'Fed',
        assets: [
          ...subjectIds.map((id) => ({ id, role: 'subject' as const })),
          ...(line.lot ? [{ id: line.lot, role: 'input' as const,
                amount: Number(line.amount) > 0 ? Number(line.amount) : undefined, unit }] : []),
        ],
        quantities: Number(line.amount) > 0
          ? [{ measure: 'weight' as const, value: Number(line.amount), unit }]
          : [],
      })
      // Only when it actually changed — an untouched dropdown shouldn't
      // write to the lot on every feeding.
      if (selected && line.category !== (selected.category ?? '')) {
        await setLotCategory(selected.id, line.category || null)
      }
    }
    onDone()
  }
  const { run, busy, error } = useSave(save)
  const picked = lines.filter((l) => l.lot).length

  return (
    <Sheet title="Feeding" onClose={onClose}>
      <SubjectChecklist label="Fed what? — tick all that ate it" groups={optionGroups}
        values={subjects} onChange={setSubjects} />
      {lines.map((line, i) => {
        const selected = lots?.find((l) => l.id === line.lot)
        const unit = selected?.unit ?? 'lb'
        return (
          <Fragment key={i}>
            <label className="field">
              <span>{i === 0 ? 'Which feed? (optional)' : 'And which feed?'}</span>
              <select value={line.lot} onChange={(e) => pickLot(i, e.target.value)}>
                <option value="">— none —</option>
                {/* One <optgroup> per kind of stock, so a long list reads as
                    sections rather than one run of near-identical rows. A
                    single section would just be a heading over the whole
                    list, so the grouping only earns its place once there's
                    more than one. */}
                {feedGroups.length > 1
                  ? feedGroups.map((g) => (
                    <optgroup key={g.label} label={g.label}>
                      {g.lots.map((l) => (
                        <option key={l.id} value={l.id}>{lotLabel(l)}</option>
                      ))}
                    </optgroup>
                  ))
                  : feedLots.map((l) => (
                    <option key={l.id} value={l.id}>{lotLabel(l)}</option>
                  ))}
              </select>
            </label>
            {selected && (
              <label className="field">
                <span>For (optional)</span>
                <select value={line.category} onChange={(e) => setLine(i, { category: e.target.value })}>
                  <option value="">General — not just one kind of stock</option>
                  {(species ?? []).map((s) => <option key={s} value={s}>{s}</option>)}
                </select>
                <small className="hint">
                  Sticks to this {(selected.material ?? 'feed').toLowerCase()}, so it
                  stays under that heading next time.
                </small>
              </label>
            )}
            <label className="field">
              <span>Quantity ({unit}, optional)</span>
              <input type="number" inputMode="decimal" min="0" value={line.amount}
                onChange={onNumericChange((v: string) => setLine(i, { amount: v }))}
                onWheel={ignoreScrollOnNumberInput}
                onKeyDown={ignoreArrowKeysOnNumberInput} placeholder="25" />
              {(selected && selected.came_in > 0) || lines.length > 1 ? (
                <small className="hint">
                  {selected && selected.came_in > 0 ? `${formatQty(selected.remaining)} ${selected.unit} on hand` : ''}
                  {selected && selected.came_in > 0 && lines.length > 1 ? ' · ' : ''}
                  {lines.length > 1 && (
                    <button type="button" className="linkish"
                      onClick={() => setLines(lines.filter((_, j) => j !== i))}>
                      Remove
                    </button>
                  )}
                </small>
              ) : null}
            </label>
          </Fragment>
        )
      })}
      {lines.every((l) => l.lot) && (
        <button type="button" className="linkish" style={{ marginBottom: '1rem' }}
          onClick={() => setLines([...lines, { lot: '', amount: '', category: '' }])}>
          + Another feed at this feeding
        </button>
      )}
      <button className="primary" disabled={busy || subjectIds.length === 0} onClick={run}>
        {busy ? "Saving…" : picked > 1 ? `Save ${picked} feeds` : "Save"}
      </button>
      {error && <p className="error">{error}</p>}
    </Sheet>
  )
}

/**
 * Vet/Med for several animals at once — a pen wormed, a herd vaccinated,
 * every goat's hooves trimmed — instead of the same visit typed on each
 * animal's page. The same form as an animal's own Vet/Med (InputForm):
 * what was done, medicine from Stores, a bill if there was one, the date.
 * It goes on every animal ticked, the medicine and any bill split evenly.
 */
function VetForm({ onDone, onClose }: FormProps) {
  const { data: candidates } = useAsync(() => listAssets(['animal', 'group']), [])
  const [picked, setPicked] = useState<string[]>([])
  const subjectIds = subjectIdsFor(candidates ?? [], picked)
  return (
    <InputForm subjects={subjectIds} vocabulary="treatment" drawsOn="animal" title="Vet/Med"
      notesPlaceholder="Wormed the whole pen with Ivomec, 1 cc per 110 lb."
      onDone={onDone} onClose={onClose}
      picker={
        <>
          <SubjectChecklist label="Which animals? — tick all" groups={feedSubjectOptions(candidates ?? [])}
            values={picked} onChange={setPicked} />
          {subjectIds.length > 1 && (
            <p className="hint">{subjectIds.length} animals — any medicine and bill are split evenly between them.</p>
          )}
        </>
      } />
  )
}

/**
 * Weigh day: a pen of hogs or the calves at weaning across the scale, in
 * one sheet. Tick who's being weighed ("All Pigs (8)" or individuals),
 * and each gets a box, its last weight beside it so a slip of the thumb
 * (18 for 180) shows before saving. Each weight is its own weigh-in on
 * that animal's Growth chart — the same record its own Weigh button
 * makes. A box left empty records nothing.
 */
function WeighDayForm({ onDone, onClose }: FormProps) {
  const { data: candidates } = useAsync(() => listAssets(['animal', 'group']), [])
  const { data: last } = useAsync(() => lastWeights(), [])
  const [picked, setPicked] = useState<string[]>([])
  const [weights, setWeights] = useState<Record<string, string>>({})
  const [date, setDate] = useState(todayKey())
  // Animals one by one only: a herd or flock record isn't one animal's weight.
  const all = candidates ?? []
  const groupIds = new Set(all.filter((a) => a.type === 'group').map((a) => a.id))
  const options = feedSubjectOptions(all)
    .map((g) => ({ ...g, options: g.options.filter((o) => !groupIds.has(o.value)) }))
    .filter((g) => g.options.length > 0)
  const ids = subjectIdsFor(all, picked).filter((id) => !groupIds.has(id))
  const byId = new Map(all.map((a) => [a.id, a]))
  const weighed = ids.filter((id) => Number(weights[id]) > 0)

  const save = async () => {
    for (const id of weighed) {
      await createLog({
        type: 'weight',
        name: 'Weight recorded',
        // Noon on the day, as an animal's own Weigh button saves it.
        timestamp: new Date(`${date}T12:00:00`),
        assets: [{ id, role: 'subject' }],
        quantities: [{ measure: 'weight', value: Number(weights[id]), unit: 'lb' }],
      })
    }
    onDone()
  }
  const { run, busy, error } = useSave(save)

  return (
    <Sheet title="Weigh day" onClose={onClose}>
      <SubjectChecklist label="Who's being weighed? — tick all" groups={options}
        values={picked} onChange={setPicked} />
      {ids.length > 0 && <h2 className="section">Weights (lb)</h2>}
      {ids.map((id) => {
        const prev = last?.[id]
        const n = Number(weights[id])
        return (
          <label className="field" key={id}>
            <span>{byId.get(id)?.name ?? 'Animal'}</span>
            <input type="number" inputMode="decimal" min="0" value={weights[id] ?? ''}
              onChange={onNumericChange((v: string) => setWeights({ ...weights, [id]: v }))}
              onWheel={ignoreScrollOnNumberInput} onKeyDown={ignoreArrowKeysOnNumberInput}
              placeholder="" />
            <small className="hint">
              {prev
                ? `Last ${formatQty(prev.value)} ${prev.unit} on ${shortDate(prev.timestamp)}${n > 0
                    ? ` · ${n >= prev.value ? '+' : ''}${formatQty(n - prev.value)} lb` : ''}`
                : 'First weigh-in'}
            </small>
          </label>
        )
      })}
      <DateField value={date} onChange={setDate} />
      <button className="primary" disabled={busy || weighed.length === 0} onClick={run}>
        {busy ? 'Saving…' : weighed.length > 1 ? `Save ${weighed.length} weights` : 'Save'}
      </button>
      {error && <p className="error">{error}</p>}
    </Sheet>
  )
}

/**
 * A note is about a thing on the farm, not a bag it was fed from — "About
 * what?" left unfiltered offered every purchased lot alongside the animals,
 * and seven bags all called "Pig feed" buried the one cow anyone was
 * actually trying to pick. Stores has its own note-taking (the lot's own
 * sheet on Inventory), so it's left off here the same way Feed materials
 * are left off AssetSelect's other unfiltered pickers.
 */
const NOTE_SUBJECT_TYPES: AssetType[] =
  ['animal', 'group', 'planting', 'land', 'structure', 'equipment']

function NoteForm({ onDone, onClose }: FormProps) {
  const [text, setText] = useState('')
  const [asset, setAsset] = useState('')

  const save = async () => {
    await createLog({
      type: 'observation',
      name: 'Note',
      notes: text,
      assets: asset ? [{ id: asset, role: 'subject' }] : [],
    })
    onDone()
  }
  const { run, busy, error } = useSave(save)

  return (
    <Sheet title="Note" onClose={onClose}>
      <label className="field">
        <span>What happened?</span>
        <textarea rows={4} autoFocus value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Third calf looks off — watching her." />
      </label>
      <AssetSelect value={asset} onChange={setAsset} types={NOTE_SUBJECT_TYPES}
        label="About what? (optional)" />
      <button className="primary" disabled={busy || !text.trim()} onClick={run}>{busy ? "Saving…" : "Save"}</button>
      {error && <p className="error">{error}</p>}
    </Sheet>
  )
}

/** One line of a multi-item trip — everything BuyForm asks per item, kept as
 * strings the way the inputs themselves hold them until save() parses them. */
interface PurchaseLine {
  material: string
  category: string
  name: string
  amount: string
  unit: string
  cost: string
}

/**
 * One trip to the store is rarely one thing bought — pig feed, chicken feed
 * and scratch on the same receipt, say. Supplier and the receipt photo are
 * asked once and shared; each item still becomes its own purchase (own lot,
 * own accurate cost) rather than splitting one total evenly across them,
 * which is right for several animals bought as a batch but wrong here — a
 * $180 receipt of three differently-priced bags isn't three $60 bags.
 */
/**
 * The Buy tile: the quick receipt sheet first (QuickBuy), and the
 * line-by-line one when a receipt is worth breaking down.
 */
function BuySheet({ onDone, onClose }: FormProps) {
  const [detailed, setDetailed] = useState(false)
  // A scanned receipt split into lines, handed from the quick sheet.
  const [start, setStart] = useState<DetailedStart | undefined>()
  // Bumped when the line-by-line sheet should start over — a different
  // receipt, not the same one opened again.
  const [round, setRound] = useState(0)
  const [opened, setOpened] = useState(false)
  // Both sheets stay mounted, only one shown. Swapping one for the other
  // threw the first away: "‹ Just the receipt total" lost the photo, the
  // scan and everything filled in, and meant photographing it again; going
  // back to the lines lost what had been removed or changed there.
  return (
    <>
      <div hidden={detailed}>
        <QuickBuy onDone={onDone} onClose={onClose}
          onDetailed={(st) => {
            // The same receipt again keeps its lines as they were left;
            // a new scan (or a scan where there was none) starts fresh.
            if (st?.scan !== start?.scan || (!st && start)) { setStart(st); setRound((r) => r + 1) }
            setOpened(true)
            setDetailed(true)
          }} />
      </div>
      {opened && (
        <div hidden={!detailed}>
          <BuyForm key={round} onDone={onDone} onClose={onClose} start={start}
            onQuick={() => setDetailed(false)} />
        </div>
      )}
    </>
  )
}

function BuyForm({ onDone, onClose, onQuick, start }: FormProps & {
  onQuick: () => void
  /** Lines, store, photo and date from a scanned receipt, split by kind. */
  start?: DetailedStart
}) {
  const [material, setMaterial] = useState('Feed')
  // "Other" reveals this, and typing here adds it to the farm's own list
  // for next time — the same thing the Species picker does when you are
  // raising something the seed list never guessed.
  const [materialOther, setMaterialOther] = useState('')
  const [category, setCategory] = useState('')
  const [name, setName] = useState('')
  const [amount, setAmount] = useState('')
  const [unit, setUnit] = useState('lb')
  const [cost, setCost] = useState('')
  const [items, setItems] = useState<PurchaseLine[]>(start?.lines ?? [])
  // Whether the form for a line is open. Typing a purchase in by hand it
  // always is. Coming from a scanned receipt, the lines are already there,
  // so it waits behind "+ Add another line" (or a tap on a line to change
  // it) — open, it read as though the parts on the receipt had become feed.
  const [composing, setComposing] = useState(!(start?.lines?.length))
  // Once the receipt is listed item by item, offering it again would only
  // put back what was removed.
  const [everyShown, setEveryShown] = useState(false)
  const [receipt, setReceipt] = useState<PreparedImage | null>(start?.receipt ?? null)
  const [supplier, setSupplier] = useState(start?.supplier ?? '')
  // The receipt's date when a scan read one; today otherwise, changeable.
  const [date, setDate] = useState(start?.date || todayKey())
  const [project, setProject] = useState('')
  const [projectName, setProjectName] = useState('')
  const { data: materials } = useAsync(() => listTerms('material'), [])
  const { data: units } = useAsync(() => listTerms('unit'), [])
  const { data: species } = useAsync(() => listTerms('species'), [])
  const { data: storesUsed } = useAsync(() => nameUsage('store'), [])
  const { data: itemsUsed } = useAsync(() => nameUsage('item'), [])
  const { data: kindsUsed } = useAsync(() => nameUsage('kind'), [])
  const resolvedMaterial = material === OTHER ? materialOther.trim() : material
  const categorizable = CATEGORIZABLE_MATERIALS.includes(resolvedMaterial)

  // The item being composed right now, if it's actually fillable. Cost is
  // the one field every purchase needs (see the hint below it), so a blank
  // or zero cost means there's nothing here worth adding — not a half-typed
  // row to carry along.
  //
  // A half-typed "Other" has no material yet, which is not a line either.
  const draft = (): PurchaseLine | null => (Number(cost) > 0 && resolvedMaterial ? {
    material: resolvedMaterial, category: categorizable && category ? category : '',
    // Left blank, named the way the quick sheet names it ("Pig feed"), so
    // the two sheets never disagree about what the same thing is called.
    name: name.trim() || quickPurchaseName(resolvedMaterial, categorizable ? category : null),
    amount, unit, cost,
  } : null)

  const clearForm = () => {
    setMaterial('Feed'); setMaterialOther(''); setCategory('')
    setName(''); setAmount(''); setUnit('lb'); setCost('')
  }
  const addItem = () => {
    const d = draft()
    if (!d) return
    setItems([...items, d])
    clearForm()
    // Back to the list when there is one to go back to.
    if (start?.lines?.length) setComposing(false)
  }
  const removeItem = (i: number) => setItems(items.filter((_, x) => x !== i))
  // A line back into the form, to change it: out of the list until it is
  // added again, the same way a line being typed is.
  const editItem = (i: number) => {
    const it = items[i]
    const known = (materials ?? []).includes(it.material)
    setMaterial(known ? it.material : OTHER); setMaterialOther(known ? '' : it.material)
    setCategory(it.category); setName(it.name)
    setAmount(it.amount); setUnit(it.unit || 'lb'); setCost(it.cost)
    removeItem(i)
    setComposing(true)
  }

  const save = async () => {
    const d = composing ? draft() : null
    const all = d ? [...items, d] : items
    // A material typed into "Other" joins the farm's own list, so it is
    // there to pick next time rather than retyped every month.
    for (const it of all) {
      if (!(materials ?? []).includes(it.material)) {
        await createTerm('material', it.material)
      }
    }
    const projectId = await resolveProject(project, projectName)
    for (const it of all) {
      await createPurchase({
        material: it.material,
        name: it.name,
        amount: Number(it.amount) || undefined,
        unit: it.unit,
        cost: Number(it.cost),
        supplier: supplier.trim() || undefined,
        category: it.category || undefined,
        receipt: receipt ?? undefined,
        projectId: projectId ?? undefined,
        timestamp: dateToSave(date),
        // Work on the place, not stock — keeps it out of Stores.
        origin: SERVICE_MATERIALS.includes(it.material) ? 'service' : undefined,
      })
    }
    onDone()
  }
  const { run, busy, error } = useSave(save)
  const total = items.length + (composing && draft() ? 1 : 0)

  return (
    <Sheet title="Purchase" onClose={onClose}>
      <button type="button" className="linkish" style={{ marginBottom: '0.75rem' }} onClick={onQuick}>
        ‹ Just the receipt total
      </button>
      <p className="hint">
        {start?.lines?.length
          ? 'Read off the receipt — each saved as its own purchase. Tap one to change it.'
          : 'One line per thing bought, each with its own price — for feed or hay you want to track by the pound, or a receipt you want split up.'}
      </p>

      {items.length > 0 && (
        <ul className="loglist buy-lines">
          {items.map((it, i) => (
            <li key={i}>
              <button type="button" className="logrow" onClick={() => editItem(i)}>
                <div className="log-main">
                  <span className="log-type">{it.name}</span>
                  <span className="log-qty">{formatMoney(Number(it.cost))}</span>
                </div>
                <div className="log-sub">
                  {[it.material, it.category, Number(it.amount) > 0 ? `${it.amount} ${it.unit}` : '']
                    .filter(Boolean).join(' · ')}
                </div>
              </button>
              <button type="button" className="linkish" aria-label={`Remove ${it.name}`}
                onClick={() => removeItem(i)}>
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}

      {start?.lines?.length ? (() => {
        // What is being recorded against what the receipt came to. Each
        // line's price carries its share of the tax, so a line removed
        // (something picked up for someone else) takes its tax with it.
        const cents = (n: number) => Math.round(n * 100)
        const recording = items.reduce((t, it) => t + cents(Number(it.cost)), 0)
        const receiptTotal = cents(start.scan?.total ?? start.lines.reduce((t, l) => t + Number(l.cost), 0))
        const leftOff = receiptTotal - recording
        // Grouped lines (feed, building supplies) hide the item inside;
        // listing every item lets just that one be taken out.
        const everyItem = start.scan ? linesFromScan(start.scan, units ?? [], { everyItem: true }) : []
        return (
          <>
            <p className="hint">
              {leftOff > 0
                ? <>Recording <strong>{formatMoney(recording / 100)}</strong> of the {formatMoney(receiptTotal / 100)} receipt
                    — {formatMoney(leftOff / 100)} left off, its tax included.</>
                : <>Recording <strong>{formatMoney(recording / 100)}</strong>, the whole receipt with its tax.
                    {' '}Remove anything that isn't yours and its share of the tax comes off with it.</>}
            </p>
            {!everyShown && everyItem.length > start.lines.length && (
              <button type="button" className="linkish" style={{ marginBottom: '0.75rem' }}
                onClick={() => { setItems(everyItem); setComposing(false); setEveryShown(true) }}>
                Show every item separately ({everyItem.length})
              </button>
            )}
          </>
        )
      })() : null}

      {!composing && (
        <button type="button" className="linkish" style={{ marginBottom: '1rem' }}
          onClick={() => { clearForm(); setComposing(true) }}>
          + Add another line
        </button>
      )}

      {composing && (<>
      <label className="field">
        <span>What kind?</span>
        <select value={material} onChange={(e) => {
          setMaterial(e.target.value)
          if (e.target.value !== OTHER) setMaterialOther('')
        }}>
          {(materials ?? []).map((m) => <option key={m} value={m}>{m}</option>)}
          <option value={OTHER}>Other — something else</option>
        </select>
      </label>

      {material === OTHER && (
        <NameInput label="What is it?" value={materialOther} onChange={setMaterialOther}
          used={kindsUsed ?? []} placeholder="Twine" autoFocus noun="kind" />
      )}

      {SERVICE_MATERIALS.includes(resolvedMaterial) && (
        <p className="hint">
          Recorded as money spent, not as stock — this is work on the place
          rather than something to draw down, so it stays out of Stores.
        </p>
      )}
      {categorizable && (
        <label className="field">
          <span>For (optional)</span>
          <select value={category} onChange={(e) => setCategory(e.target.value)}>
            <option value="">General — not just one kind of stock</option>
            {(species ?? []).map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
          <small className="hint">
            Lets Analytics tell you what feed cost each kind of stock, not
            just feed as a whole.
          </small>
        </label>
      )}
      <NameInput label="Name it (optional)" value={name} onChange={setName}
        used={itemsUsed ?? []} noun="item"
        placeholder={quickPurchaseName(resolvedMaterial || 'Feed', categorizable ? category : null)} />
      <div className="pair">
        <label className="field">
          <span>Quantity</span>
          <input type="number" inputMode="decimal" min="0" value={amount}
            onChange={onNumericChange(setAmount)} onWheel={ignoreScrollOnNumberInput}
            onKeyDown={ignoreArrowKeysOnNumberInput} placeholder="600" />
        </label>
        <label className="field">
          <span>Unit</span>
          <select value={unit} onChange={(e) => setUnit(e.target.value)}>
            {/* Sectioned, not alphabetical: the flat list filed "hour"

                between "head" and "jar". See groupUnits. */}

            {groupUnits(units ?? []).map((g) => (

              <optgroup key={g.label} label={g.label}>

                {g.units.map((u) => <option key={u} value={u}>{u}</option>)}

              </optgroup>

            ))}
          </select>
        </label>
      </div>
      <label className="field">
        <span>What did it cost ($)</span>
        <input type="number" inputMode="decimal" min="0" value={cost}
          onChange={onNumericChange(setCost)} onWheel={ignoreScrollOnNumberInput}
          onKeyDown={ignoreArrowKeysOnNumberInput} placeholder="340" />
      </label>

      <button type="button" className="linkish" disabled={!(Number(cost) > 0)} onClick={addItem}>
        {start?.lines?.length ? 'Add this line to the list' : '+ Bought something else in the same order'}
      </button>
      </>)}

      <NameInput label="Store (optional)" value={supplier} onChange={setSupplier}
        used={storesUsed ?? []} placeholder="Co-op" noun="store" />
      <DateField value={date} onChange={setDate} label={start?.date ? 'Receipt date' : 'Date'} />
      <ProjectSelect value={project} onChange={setProject}
        newName={projectName} onNewName={setProjectName} />
      <ReceiptCapture onChange={setReceipt} value={receipt} />
      {items.length > 0 && (
        <p className="hint">
          Supplier, project and receipt apply to all {total} items above.
        </p>
      )}

      <button className="primary"
        disabled={busy || total === 0 || (project === NEW_PROJECT && !projectName.trim())}
        onClick={run}>
        {busy ? 'Saving…' : total > 1 ? `Save ${total} items` : 'Save'}
      </button>
      {error && <p className="error">{error}</p>}
    </Sheet>
  )
}
