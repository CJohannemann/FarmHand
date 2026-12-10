import { useEffect, useState } from 'react'
import { useAsync } from '../lib/useAsync'
import {
  addReceipt, CATEGORIZABLE_MATERIALS, deleteLog, deleteReceipt, listContacts, logBuyerFor, setLogBuyer, inputsFor, listTerms, lotBalances, purchaseLotFor, quantitiesFor,
  setInputAmount, nameUsage, setLotSupplier,
  receiptsForLog, saleTermsFor, serviceCostFor, setLotCategory, setQuantity, setSaleByWeight,
  setSalePrice, purchaseProjectFor, setPurchaseItem, setPurchasesProject,
  stampEdited, updateLog,
} from '../db/queries'
import { shareLabel, weightSalePrice } from '../lib/saleCost'
import type { LogWithDetail, Measure } from '../db/types'
import type { PreparedImage } from '../lib/image'
import {
  formatMoney, formatQty, hasNumericValue, ignoreArrowKeysOnNumberInput, ignoreScrollOnNumberInput, sanitizeNumeric,
} from '../lib/numeric'
import { measureForUnit } from '../lib/units'
import { AssetSelect, OTHER } from './AssetSelect'
import { NameInput } from './NameInput'
import { BuyerSelect, EMPTY_BUYER_DRAFT, resolveBuyer, type BuyerDraft } from './BuyerSelect'
import { ReceiptCapture } from './ReceiptCapture'
import { ImageViewer } from './ImageViewer'
import { NEW_PROJECT, ProjectSelect, resolveProject } from './ProjectSelect'
import { fetchReceiptData } from '../lib/receipts'
import { dataUrl } from '../lib/image'
import { Sheet } from './Sheet'

const forInput = (iso: string) => {
  const d = new Date(iso)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

export function EditLog({
  log, onClose, onChanged,
}: {
  // Only what this form actually reads — both Records' full LogWithDetail
  // and AssetDetail's leaner AssetEvent (one row per subject/input/output
  // role on a log, not per log) carry all of this.
  log: Pick<LogWithDetail, 'id' | 'name' | 'notes' | 'timestamp'> & { type?: string }
  onClose: () => void
  onChanged: () => void
}) {
  const [name, setName] = useState(log.name ?? '')
  const [notes, setNotes] = useState(log.notes ?? '')
  const [date, setDate] = useState(forInput(log.timestamp))
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)

  const qtys = useAsync(() => quantitiesFor(log.id), [log.id])
  const [edited, setEdited] = useState<Record<string, string>>({})
  // A sale or purchase closed out with the price left blank got no price
  // row at all — without this, there was no way back to add it, and it
  // stayed invisible to Analytics for good.
  const canAddPrice = log.type === 'sale' || log.type === 'purchase'
  const hasPrice = (qtys.data ?? []).some((q) => q.measure === 'price')
  const [newPrice, setNewPrice] = useState('')

  // A sale priced by the pound of hanging weight — set up here after the
  // fact for a pig closed out with a blank price, or corrected when the
  // rate or the butcher's weight was typed wrong. Whichever way it was sold
  // is where this opens.
  const terms = useAsync(
    () => (log.type === 'sale' ? saleTermsFor(log.id) : Promise.resolve(null)),
    [log.id, log.type],
  )
  const [byWeight, setByWeight] = useState(false)
  const [rate, setRate] = useState('')
  const [hang, setHang] = useState('')
  const [fee, setFee] = useState('')
  // What the buyer owes the farm. The butcher's bill sits beside it, never
  // in it: the buyer pays the butcher, so it is no part of the farm's money.
  const [meat, setMeat] = useState('')
  useEffect(() => {
    const t = terms.data
    if (!t) return
    setMeat(t.price != null ? String(t.price) : '')
    setByWeight(t.byWeight)
    setRate(t.ratePerLb != null ? String(t.ratePerLb) : '')
    setHang(t.hangingLb != null ? String(Math.round(t.hangingLb * 100) / 100) : '')
    setFee(t.butcherCost > 0 ? String(t.butcherCost) : '')
  }, [terms.data])
  const share = terms.data?.share ?? 1
  const weightPriced = log.type === 'sale' && byWeight
  // Every sale is priced through the two modes below once its terms have
  // loaded — the raw price row and the one-off "Sold for" field would only
  // be a second, disagreeing way to type the same number.
  const salePriced = log.type === 'sale' && !!terms.data
  const preview = weightPriced && Number(rate) > 0 && Number(hang) > 0
    ? weightSalePrice({ ratePerLb: Number(rate), share }, Number(hang))
    : null

  // A purchase that bought Feed or Hay gets the same "For" field BuyForm
  // offers when the purchase is first recorded — the category didn't exist
  // yet for anything bought before this shipped, and this is the only way
  // back to it without retyping the whole purchase.
  const lot = useAsync(
    () => (log.type === 'purchase' ? purchaseLotFor(log.id) : Promise.resolve(null)),
    [log.id, log.type],
  )
  const { data: species } = useAsync(() => listTerms('species'), [])
  const { data: kinds } = useAsync(() => listTerms('material'), [])
  // The kind it is filed under — Analytics and the tax export add up by it.
  const [kind, setKind] = useState('')
  useEffect(() => { setKind(lot.data?.material ?? '') }, [lot.data])
  const kindOptions = [...new Set([...(kinds ?? []), ...(kind ? [kind] : [])])]
    .sort((a, b) => a.localeCompare(b))
  const categorizable = Boolean(kind && CATEGORIZABLE_MATERIALS.includes(kind))
  const [category, setCategory] = useState('')
  useEffect(() => { setCategory(lot.data?.category ?? '') }, [lot.data])

  // The lot's own name, which is what Stores lists — not this log's.
  //
  // They are separate strings and always have been: createPurchase names
  // the log "Bought X" and the lot plain "X". So renaming the record here
  // renamed the history entry and left Stores showing whatever the lot was
  // first called. Reported exactly that way — a purchase re-typed as
  // "Cracked corn" that stayed "Feed" in Stores forever, with no way back
  // to it short of deleting the purchase and starting again.
  const [lotName, setLotName] = useState('')
  useEffect(() => { setLotName(lot.data?.name ?? '') }, [lot.data])

  // A med visit or repair with no lot of its own charges a one-off service
  // lot instead, whose price lives on that lot's own purchase log rather
  // than this one — so editing it here has to reach over and update that
  // other log, not this one's own (nonexistent) quantities.
  const serviceCost = useAsync(
    () => (log.type === 'input_application' ? serviceCostFor(log.id) : Promise.resolve(null)),
    [log.id, log.type],
  )
  const [cost, setCost] = useState('')

  // Where a purchase was bought: left off, or spelled differently from the
  // farm's usual name. Offers the stores already used, like the Buy sheet.
  const storesUsed = useAsync(() => (log.type === 'purchase' ? nameUsage('store') : Promise.resolve([])), [log.type])
  const [store, setStore] = useState<string | null>(null)

  // Who it went to: a sale, or eggs sold, given away or traded out of
  // Stores. Settable after the fact — left off when it was entered, or the
  // wrong one picked — with the same picker the Sell sheet uses.
  const buyerInfo = useAsync(
    () => (log.type === 'sale' || log.type === 'disposition' ? logBuyerFor(log.id) : Promise.resolve(null)),
    [log.id, log.type],
  )
  const hasBuyer = log.type === 'sale'
    || (log.type === 'disposition' && ['sold', 'given', 'traded', 'Sold'].includes(buyerInfo.data?.disposition ?? (log.name ?? '')))
  const contacts = useAsync(() => (hasBuyer ? listContacts() : Promise.resolve([])), [hasBuyer])
  const [buyerId, setBuyerId] = useState('')
  const [buyerDraft, setBuyerDraft] = useState<BuyerDraft>(EMPTY_BUYER_DRAFT)
  const [buyerReady, setBuyerReady] = useState(false)
  // Only a buyer actually changed is saved — so opening and saving a sale
  // never turns a name typed before buyers were kept into a new contact.
  const [buyerTouched, setBuyerTouched] = useState(false)
  const currentBuyer = buyerInfo.data?.buyer ?? null
  // Starts on the buyer the record already has, once both have loaded:
  // picked from the list when they're in it, as "someone new" with their
  // name filled in when they aren't (a buyer typed before contacts kept).
  useEffect(() => {
    if (buyerReady || !hasBuyer || !buyerInfo.data || !contacts.data) return
    const name = buyerInfo.data.buyer?.trim() ?? ''
    const match = contacts.data.find((c) => c.name.trim().toLowerCase() === name.toLowerCase())
    setBuyerId(!name ? '' : match ? match.id : OTHER)
    if (name && !match) setBuyerDraft({ ...EMPTY_BUYER_DRAFT, name })
    setBuyerReady(true)
  }, [buyerReady, hasBuyer, buyerInfo.data, contacts.data])

  // What a feeding, vet visit or maintenance record used from Stores, and
  // how much of each — editable, and more can be added (the filter
  // forgotten when the oil change was logged). Not removable: see
  // setInputAmount for why a removal couldn't sync.
  const usesStores = log.type === 'input_application'
  const inputs = useAsync(
    () => (usesStores ? inputsFor(log.id) : Promise.resolve([])), [log.id, usesStores],
  )
  const stores = useAsync(() => (usesStores ? lotBalances() : Promise.resolve([])), [usesStores])
  const [inputEdits, setInputEdits] = useState<Record<string, string>>({})
  const [added, setAdded] = useState<{ lot: string; used: string }[]>([])
  const onRecord = new Set((inputs.data ?? []).map((i) => i.assetId))
  useEffect(() => {
    setCost(serviceCost.data ? String(serviceCost.data.value) : '')
  }, [serviceCost.data])

  // A photo taken later for a purchase logged without one — the same gap
  // canAddPrice already closes for a price left blank, but for the receipt
  // itself. Only offered once, same as the price field: a purchase with a
  // receipt already attached isn't missing anything to add back.
  const receipts = useAsync(
    () => (log.type === 'purchase' ? receiptsForLog(log.id) : Promise.resolve([])),
    [log.id, log.type],
  )
  // A wrong photo, or a better one: taken off here (and gone on Save), and
  // with none left a new one can be added in its place.
  const [removedReceipts, setRemovedReceipts] = useState<string[]>([])
  const keptReceipts = (receipts.data ?? []).filter((r) => !removedReceipts.includes(r.id))
  const canAddReceipt = log.type === 'purchase' && !receipts.loading && keptReceipts.length === 0

  // Which project a purchase went towards — set here for one bought before
  // the project existed, or to move it off the wrong one.
  const projectOf = useAsync(
    () => (log.type === 'purchase' ? purchaseProjectFor(log.id) : Promise.resolve(null)),
    [log.id, log.type],
  )
  const [project, setProject] = useState('')
  const [projectName, setProjectName] = useState('')
  useEffect(() => { setProject(projectOf.data ?? '') }, [projectOf.data])
  const [newReceipt, setNewReceipt] = useState<PreparedImage | null>(null)

  const save = async () => {
    setBusy(true)
    // Tracked separately from the writes themselves: Save is tapped on a
    // record nobody actually touched (opened, looked, closed) far more often
    // than one that changed, and stamping edited_by/edited_at on every tap
    // regardless would make "has this been edited?" meaningless.
    let changed = false

    const trimmedName = name.trim() || null
    const trimmedNotes = notes.trim() || null
    if (trimmedName !== log.name || trimmedNotes !== log.notes
        || date !== forInput(log.timestamp)) {
      changed = true
    }
    await updateLog(log.id, {
      name: trimmedName,
      notes: trimmedNotes,
      // Keep the original time of day; only the date is editable here.
      timestamp: new Date(`${date}T${new Date(log.timestamp).toTimeString().slice(0, 8)}`),
    })
    for (const [id, raw] of Object.entries(edited)) {
      const q = (qtys.data ?? []).find((x) => x.id === id)
      // Worked out from the weight below instead, when priced by weight.
      if (q && salePriced && isWeightPricedQty(q)) continue
      if (q && hasNumericValue(raw) && Number(raw) !== q.value) {
        await setQuantity(log.id, q.measure as Measure, Number(raw))
        changed = true
      }
    }
    if (weightPriced && Number(rate) > 0) {
      const t = terms.data
      const before = [t?.byWeight, t?.ratePerLb, t?.butcherCost, t?.hangingLb]
      const after = [true, Number(rate), Number(fee) || 0, Number(hang) > 0 ? Number(hang) : null]
      if (before.some((v, i) => Math.abs(Number(v ?? -1) - Number(after[i] ?? -1)) > 0.001)) {
        await setSaleByWeight(log.id, {
          ratePerLb: Number(rate),
          butcherCost: Number(fee) || 0,
          hangingLb: Number(hang) > 0 ? Number(hang) : undefined,
        })
        changed = true
      }
    } else if (salePriced && !byWeight) {
      const t = terms.data!
      const newFee = Number(fee) || 0
      const wasMeat = t.price
      const changedTerms = t.byWeight || Math.abs(newFee - t.butcherCost) > 0.001
        || (hasNumericValue(meat) && (wasMeat == null || Math.abs(Number(meat) - wasMeat) > 0.001))
      if (hasNumericValue(meat) && changedTerms) {
        await setSalePrice(log.id, { price: Number(meat), butcherCost: newFee })
        changed = true
      }
    } else if (canAddPrice && !hasPrice && hasNumericValue(newPrice)) {
      await setQuantity(log.id, 'price', Number(newPrice), 'USD')
      changed = true
    }
    if (categorizable && lot.data && category !== (lot.data.category ?? '')) {
      await setLotCategory(lot.data.assetId, category || null)
      changed = true
    }
    if (lot.data && ((lotName.trim() && lotName.trim() !== lot.data.name)
        || (kind && kind !== (lot.data.material ?? '')))) {
      // Renames the record with it: "Paid for gates".
      await setPurchaseItem(log.id, lot.data.assetId, {
        item: lotName.trim() || lot.data.name, kind: kind || lot.data.material || '',
      })
      changed = true
    }
    for (const it of inputs.data ?? []) {
      const raw = inputEdits[it.assetId]
      if (raw === undefined) continue
      const next = hasNumericValue(raw) ? Number(raw) : null
      if (next !== (it.amount == null ? null : Number(it.amount))) {
        await setInputAmount(log.id, it.assetId, next, it.unit)
        changed = true
      }
    }
    for (const a of added) {
      if (!a.lot || onRecord.has(a.lot)) continue
      const lotRow = (stores.data ?? []).find((l) => l.id === a.lot)
      await setInputAmount(log.id, a.lot, Number(a.used) > 0 ? Number(a.used) : null, lotRow?.unit ?? null)
      changed = true
    }
    if (hasBuyer && buyerReady && buyerTouched) {
      const next = (await resolveBuyer(contacts.data ?? [], buyerId, buyerDraft)) ?? null
      if ((next ?? '') !== (currentBuyer ?? '')) {
        await setLogBuyer(log.id, next)
        changed = true
      }
    }
    if (lot.data && store != null && store.trim() !== (lot.data.supplier ?? '')) {
      await setLotSupplier(lot.data.assetId, store.trim() || null)
      changed = true
    }
    if (serviceCost.data && hasNumericValue(cost)
        && Number(cost) !== serviceCost.data.value) {
      await setQuantity(serviceCost.data.purchaseLogId, 'price', Number(cost))
      changed = true
    }
    for (const id of removedReceipts) {
      await deleteReceipt(id)
      changed = true
    }
    if (canAddReceipt && newReceipt) {
      await addReceipt(log.id, newReceipt)
      changed = true
    }
    if (log.type === 'purchase' && !projectOf.loading && project !== (projectOf.data ?? '')) {
      const id = await resolveProject(project, projectName)
      if (id !== (projectOf.data ?? null)) {
        await setPurchasesProject([log.id], id)
        changed = true
      }
    }
    if (changed) await stampEdited(log.id)
    setBusy(false)
    onChanged()
  }

  const remove = async () => {
    setBusy(true)
    await deleteLog(log.id)
    setBusy(false)
    onChanged()
  }

  return (
    <Sheet title="Edit record" onClose={onClose}>
      {/* A purchase is named by what was bought — the record follows it,
          "Paid for gates" — so it gets "What it was" below instead. */}
      {!lot.data && (
        <label className="field">
          <span>What</span>
          <input value={name} onChange={(e) => setName(e.target.value)}
            placeholder="Eggs collected" />
        </label>
      )}

      <label className="field">
        <span>When</span>
        <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
      </label>

      {/* What was bought, and the kind it is filed under: "Gates", under
          Building supplies. The kind stays a short list so totals and the
          tax export add up; the detail goes in the name. */}
      {lot.data && (
        <>
          <label className="field">
            <span>What it was</span>
            <input value={lotName} onChange={(e) => setLotName(e.target.value)}
              placeholder={lot.data.name} />
            <small className="hint">
              {lot.data.origin === 'service'
                ? 'Gates, fence posts, a power bill — shows on the record and in Projects.'
                : 'What it is called in Inventory › Stores and on the record.'}
            </small>
          </label>
          <label className="field">
            <span>Kind</span>
            <select value={kind} onChange={(e) => setKind(e.target.value)}>
              {!kind && <option value="">Not set</option>}
              {kindOptions.map((k) => <option key={k} value={k}>{k}</option>)}
            </select>
            <small className="hint">
              What Analytics adds it up under. Too many kinds? Fold them
              together in Settings › Tidy up names.
            </small>
          </label>
        </>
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

      {serviceCost.data && (
        <label className="field">
          <span>Cost ($)</span>
          <input
            type="number" inputMode="decimal" min="0" value={cost}
            onChange={(e) => setCost(sanitizeNumeric(e.target.value))}
            onWheel={ignoreScrollOnNumberInput}
            onKeyDown={ignoreArrowKeysOnNumberInput}
          />
        </label>
      )}

      {log.type === 'sale' && terms.data && (
        <>
          <div className="chipwrap" style={{ marginBottom: '0.75rem' }}>
            <button type="button" className={!byWeight ? 'chip on' : 'chip'}
              onClick={() => setByWeight(false)}>
              Set price
            </button>
            <button type="button" className={byWeight ? 'chip on' : 'chip'}
              onClick={() => setByWeight(true)}>
              By hanging weight
            </button>
          </div>
          {!byWeight && (
            <div className="pair">
              <label className="field">
                <span>Price ($)</span>
                <input type="number" inputMode="decimal" min="0" value={meat}
                  onChange={(e) => setMeat(sanitizeNumeric(e.target.value))}
                  onWheel={ignoreScrollOnNumberInput}
                  onKeyDown={ignoreArrowKeysOnNumberInput} placeholder="450" />
              </label>
              <label className="field">
                <span>Butcher cost ($, they pay)</span>
                <input type="number" inputMode="decimal" min="0" value={fee}
                  onChange={(e) => setFee(sanitizeNumeric(e.target.value))}
                  onWheel={ignoreScrollOnNumberInput}
                  onKeyDown={ignoreArrowKeysOnNumberInput} placeholder="0" />
              </label>
            </div>
          )}
          {!byWeight && hasNumericValue(meat) && Number(fee) > 0 && (
            <p className="hint">
              All in for them, with the butcher: {formatMoney(Number(meat) + Number(fee))}.
              Only the {formatMoney(Number(meat))} counts as your income.
            </p>
          )}
          {byWeight && (
            <>
              <div className="pair">
                <label className="field">
                  <span>Price per lb ($)</span>
                  <input type="number" inputMode="decimal" min="0" value={rate}
                    onChange={(e) => setRate(sanitizeNumeric(e.target.value))}
                    onWheel={ignoreScrollOnNumberInput}
                    onKeyDown={ignoreArrowKeysOnNumberInput} placeholder="4.50" />
                </label>
                <label className="field">
                  <span>Hanging weight (lb)</span>
                  <input type="number" inputMode="decimal" min="0" value={hang}
                    onChange={(e) => setHang(sanitizeNumeric(e.target.value))}
                    onWheel={ignoreScrollOnNumberInput}
                    onKeyDown={ignoreArrowKeysOnNumberInput} placeholder="180" />
                </label>
              </div>
              <label className="field">
                <span>Butcher cost ($, they pay)</span>
                <input type="number" inputMode="decimal" min="0" value={fee}
                  onChange={(e) => setFee(sanitizeNumeric(e.target.value))}
                  onWheel={ignoreScrollOnNumberInput}
                  onKeyDown={ignoreArrowKeysOnNumberInput} placeholder="0" />
              </label>
              <p className="hint">
                {share < 0.999
                  ? `This buyer took ${shareLabel(share)} — enter the whole carcass's weight. `
                  : ''}
                {preview != null ? `They owe you ${formatMoney(preview)}${Number(fee) > 0
                  ? `; ${formatMoney(preview + Number(fee))} all in with the butcher` : ''}. ` : ''}
                {(terms.data.siblingIds.length > 0 && Number(hang) > 0)
                  ? 'The weight prices the other buyers\' parts of this animal too. ' : ''}
                Butcher cost isn't counted as your income — it's kept for quoting the next customer.
              </p>
            </>
          )}
        </>
      )}

      {usesStores && ((inputs.data ?? []).length > 0 || (stores.data ?? []).length > 0) && (
        <>
          <h2 className="section">Used from stores</h2>
          {(inputs.data ?? []).map((it) => (
            <label className="field" key={it.assetId}>
              <span>{it.name}{it.unit ? ` (${it.unit})` : ''}</span>
              <input type="number" inputMode="decimal" min="0"
                value={inputEdits[it.assetId] ?? (it.amount == null ? '' : String(it.amount))}
                placeholder="amount not recorded"
                onChange={(e) => setInputEdits({ ...inputEdits, [it.assetId]: sanitizeNumeric(e.target.value) })}
                onWheel={ignoreScrollOnNumberInput} onKeyDown={ignoreArrowKeysOnNumberInput} />
            </label>
          ))}
          {added.map((a, i) => {
            const sel = (stores.data ?? []).find((l) => l.id === a.lot)
            const counted = !!sel && measureForUnit(sel.unit) === 'count'
            return (
              <div key={i}>
                <AssetSelect value={a.lot} types={['lot']} label="And from stores"
                  onChange={(v) => {
                    const l = (stores.data ?? []).find((x) => x.id === v)
                    const one = !!l && measureForUnit(l.unit) === 'count' && Number(l.remaining) > 0
                    setAdded(added.map((x, j) => (j === i ? { lot: v, used: one ? '1' : '' } : x)))
                  }} />
                {a.lot && (
                  <label className="field">
                    <span>Quantity ({sel?.unit ?? 'used'}, optional)</span>
                    <input type="number" inputMode="decimal" min="0" value={a.used} placeholder={counted ? '1' : ''}
                      onChange={(e) => setAdded(added.map((x, j) => (j === i ? { ...x, used: sanitizeNumeric(e.target.value) } : x)))}
                      onWheel={ignoreScrollOnNumberInput} onKeyDown={ignoreArrowKeysOnNumberInput} />
                    {sel && <small className="hint">{formatQty(Number(sel.remaining))} {sel.unit} on hand</small>}
                  </label>
                )}
              </div>
            )
          })}
          {added.every((a) => a.lot) && (
            <button type="button" className="linkish" style={{ marginBottom: '1rem' }}
              onClick={() => setAdded([...added, { lot: '', used: '' }])}>
              + Something else from stores
            </button>
          )}
          {(inputs.data ?? []).length > 0 && (
            <p className="hint">
              To take something off this record, delete it and log it again —
              a removal wouldn't reach your other phones.
            </p>
          )}
        </>
      )}

      {hasBuyer && buyerReady && (
        <BuyerSelect contacts={contacts.data ?? []} buyerId={buyerId}
          onBuyerId={(v) => { setBuyerId(v); setBuyerTouched(true) }}
          draft={buyerDraft} onDraft={(d) => { setBuyerDraft(d); setBuyerTouched(true) }} />
      )}

      {(qtys.data ?? []).filter((q) => !(salePriced && isWeightPricedQty(q))).map((q) => (
        <label className="field" key={q.id}>
          <span>{q.measure === 'hours' ? 'Hour meter'
            : log.type === 'harvest' && q.measure === 'price' ? 'Worth of this harvest'
            : q.measure === 'price' && q.unit === 'USD'
              ? (log.type === 'purchase' ? 'Paid' : log.type === 'disposition' && hasBuyer && buyerInfo.data?.disposition !== 'sold' ? 'Worth' : 'Sold for')
            : q.label ?? (q.measure === 'count' || q.measure === 'weight' || q.measure === 'volume' ? 'Quantity' : q.measure)}
            {' '}({q.unit === 'USD' ? '$' : q.unit})</span>
          <input
            type="number" inputMode="decimal" min="0"
            value={edited[q.id] ?? String(q.value)}
            onChange={(e) =>
              setEdited({ ...edited, [q.id]: sanitizeNumeric(e.target.value) })}
            onWheel={ignoreScrollOnNumberInput}
            onKeyDown={ignoreArrowKeysOnNumberInput}
          />
        </label>
      ))}

      {canAddPrice && !hasPrice && !salePriced && (
        <label className="field">
          <span>{log.type === 'sale' ? 'Sold for ($)' : 'Paid ($)'}</span>
          <input
            type="number" inputMode="decimal" min="0" value={newPrice}
            onChange={(e) => setNewPrice(sanitizeNumeric(e.target.value))}
            onWheel={ignoreScrollOnNumberInput}
            onKeyDown={ignoreArrowKeysOnNumberInput}
            placeholder="450"
          />
        </label>
      )}

      {/* The receipt itself, right on the record it paid for — rather than
          a trip to Receipts to find it by date and supplier. */}
      {keptReceipts.map((r) => (
        <ReceiptOnRecord key={r.id} id={r.id} mime={r.mime}
          onRemove={() => setRemovedReceipts([...removedReceipts, r.id])} />
      ))}
      {removedReceipts.length > 0 && (
        <p className="hint">
          The photo comes off when you Save.{' '}
          <button type="button" className="linkish" onClick={() => setRemovedReceipts([])}>Keep it</button>
        </p>
      )}

      {canAddReceipt && <ReceiptCapture onChange={setNewReceipt} />}

      {lot.data && (
        <NameInput label="Store (optional)" value={store ?? lot.data.supplier ?? ''} onChange={setStore}
          used={storesUsed.data ?? []} placeholder="Tractor Supply" noun="store" />
      )}

      {log.type === 'purchase' && !projectOf.loading && (
        <ProjectSelect value={project} onChange={setProject}
          newName={projectName} onNewName={setProjectName} />
      )}

      <label className="field">
        <span>Notes</span>
        <textarea rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} />
      </label>

      <button className="primary"
        disabled={busy || (project === NEW_PROJECT && !projectName.trim())} onClick={save}>Save</button>

      {!confirming ? (
        <button className="danger" onClick={() => setConfirming(true)}>
          Delete this record
        </button>
      ) : (
        <div className="confirm">
          <p>Delete it? This removes it from every device.</p>
          <div className="actions">
            <button onClick={() => setConfirming(false)}>Keep it</button>
            <button className="danger" disabled={busy} onClick={remove}>Delete</button>
          </div>
        </div>
      )}
    </Sheet>
  )
}

/** A sale's price and hanging weight, which a by-weight sale works out from
 * the rate instead of having them typed — editing both ways at once would
 * leave the two disagreeing. */
function isWeightPricedQty(q: { measure: string; label: string | null }): boolean {
  return q.measure === 'price' || (q.measure === 'weight' && q.label === 'hanging')
}

/**
 * A receipt attached to this record: a thumbnail, full screen on a tap.
 * Loaded as the sheet opens — straight from this device when it took the
 * photo, from the server when another device did.
 */
function ReceiptOnRecord({ id, mime, onRemove }: { id: string; mime: string; onRemove: () => void }) {
  const { data, loading } = useAsync(() => fetchReceiptData(id), [id])
  const [full, setFull] = useState(false)
  const src = data ? dataUrl(mime || 'image/jpeg', data) : null
  return (
    <div className="field">
      <span>Receipt</span>
      {loading && !data && <p className="muted">Fetching…</p>}
      {!loading && !data && (
        <p className="hint">The photo isn't on this device and couldn't be fetched — try again with signal.</p>
      )}
      {src && (
        <>
          <button type="button" className="receipt-on-record" onClick={() => setFull(true)}>
            <img src={src} alt="Receipt for this record" />
            <small>Tap to read it full screen</small>
          </button>
          {full && <ImageViewer src={src} alt="Receipt" onClose={() => setFull(false)} />}
        </>
      )}
      <button type="button" className="linkish" onClick={onRemove}>Remove or replace this photo</button>
    </div>
  )
}
