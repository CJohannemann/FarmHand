import { useMemo, useRef, useState, type ReactNode } from 'react'
import { useSave } from '../lib/useSave'
import { useAsync } from '../lib/useAsync'
import {
  archiveAsset, assetCosts, childAssets, setHeatStopped, lastHarvestWorth, raisedCost, saleSummary, type SaleSummary, createAsset, createHarvest, createLog,
  createPurchase, findOrCreateExternalParent, getAsset, lastServiceHours, listContacts,
  listTerms, logsForAsset, lotBalances, offspringOf, sellAsset, updateAsset,
  productionHistory, weightHistory, type AssetEvent,
} from '../db/queries'
import type { Asset } from '../db/types'
import {
  AnimalSaleFields, animalSaleInput, animalSaleReady, EMPTY_ANIMAL_SALE, type AnimalSaleDraft,
} from './AnimalSaleFields'
import { HARVESTS, producibleMaterial, type HarvestSpec } from '../lib/tiles'
import { rollingDaily } from '../lib/production'
import { groupUnits, measureForUnit } from '../lib/units'
import {
  dueDate, dueLabel, daysUntil, gestationFor, gestationSentence, heatCycleFor, heatIntervals,
  heatOutlook, heatRemindersStopped, heatSentence, lastHeatEvent, sexRole, OVERDUE_GRACE_DAYS, type Gestation,
} from '../lib/husbandry'
import {
  formatMoney, formatQty, hasNumericValue, ignoreArrowKeysOnNumberInput,
  ignoreScrollOnNumberInput, onNumericChange, withThousands,
} from '../lib/numeric'
import { useMembersMap } from '../lib/members'
import { shareLabel, type AnimalCost } from '../lib/saleCost'
import { useFarmTimezone } from '../lib/weather'
import { AssetSelect, OTHER } from './AssetSelect'
import { ParentField } from './ParentField'
import { logDate, logDateTime, logTime } from './LogList'
import { Sheet } from './Sheet'
import { DateField, dateToSave, todayKey } from './DateField'
import { EditAsset } from './EditAsset'
import { EditLog } from './EditLog'
import { LineChart } from './LineChart'
import { isUnnamedMember, memberLabel } from '../lib/grouping'

/**
 * What a rate of this reads as — "eggs/day", "gal/day".
 *
 * Eggs are counted in `each`, which is right on a collection ("18 each")
 * and nonsense as a rate ("2.6 each/day"), so a count says what it is
 * counting instead. Everything measured in a real unit keeps it.
 */
function perDayUnit(spec: HarvestSpec): string {
  return `${spec.measure === 'count' ? spec.label.toLowerCase() : spec.unit}/day`
}

const EVENT_LABELS: Record<string, string> = {
  harvest: 'Harvest', weight: 'Weight', input_application: 'Fed',
  observation: 'Note', purchase: 'Bought', birth: 'Birth', death: 'Death',
  breeding: 'Bred', heat: 'In heat',
  disposition: 'Used', movement: 'Moved', processing: 'Processed',
}

export function AssetDetail({
  asset, onBack, onChanged, onSelect,
}: {
  asset: Asset
  onBack: () => void
  onChanged: () => void
  /** Jump the same detail view to a different asset — used for a group's members. */
  onSelect?: (asset: Asset) => void
}) {
  const [sheet, setSheet] = useState<
    | 'harvest' | 'pull' | 'closeout' | 'edit' | 'treat' | 'split' | 'weigh'
    | 'maintain' | 'retire' | 'addmember' | 'bred' | 'heat' | 'apply' | null
  >(null)
  const [editingLog, setEditingLog] = useState<AssetEvent | null>(null)

  const livestock = asset.type === 'animal' || asset.type === 'group'
  const equipment = asset.type === 'equipment'
  // Only if this specific animal actually yields something repeatedly — a
  // beef cow has no more business with a Collect button than a pig does.
  const material = producibleMaterial(asset)
  // A field produces too: hay, cutting after cutting (see defaultProduct).
  const producer = (livestock && material !== null) || asset.type === 'planting' || asset.type === 'land'
  const events = useAsync(() => logsForAsset(asset.id), [asset.id])
  const membersById = useMembersMap()
  const timeZone = useFarmTimezone()
  const costs = useAsync(() => assetCosts(asset.id, { inputsOnly: asset.type === 'land' }), [asset.id, asset.type])
  // The profit on an animal that has sold: what it brought in against what
  // it cost to raise, the full figure What to charge uses — including its
  // share of feed nobody logged, which assetCosts() above cannot see.
  const sale = useAsync(
    async () => {
      if (asset.type !== 'animal' && asset.type !== 'group') return null
      const summary = await saleSummary(asset.id)
      return summary.sold ? { summary, raised: await raisedCost(asset) } : null
    },
    [asset.id],
  )
  const weights = useAsync(() => weightHistory(asset.id), [asset.id])
  // Reuses `material` above — null for a beef steer, and then nothing here
  // is loaded or drawn.
  const harvestSpec = material ? HARVESTS[material] : undefined
  const production = useAsync(
    () => (harvestSpec
      ? productionHistory(asset.id, harvestSpec.material)
      : Promise.resolve([])),
    [asset.id, harvestSpec?.material],
  )
  // Smoothed to a daily rate — see rollingDaily for why the raw
  // collections cannot be plotted as they are.
  const productionRate = useMemo(
    () => (harvestSpec
      ? rollingDaily(production.data ?? []).map((p) => ({
        ...p,
        // Whole eggs. A seven-day mean lands on 11.428571, and "11.43
        // eggs/day" is a spurious precision nobody asked for — there is no
        // such thing as a hundredth of an egg. Anything measured rather
        // than counted keeps its decimals, because 2 gal/day and 2.4
        // gal/day are genuinely different mornings.
        value: harvestSpec.measure === 'count' ? Math.round(p.value) : p.value,
        unit: perDayUnit(harvestSpec),
      }))
      : []),
    [production.data, harvestSpec],
  )
  const members = useAsync(
    () => (asset.type === 'group' ? childAssets(asset.id) : Promise.resolve([])),
    [asset.id, asset.type],
  )
  const sireId = asset.type === 'animal' ? String(asset.attributes?.sireId ?? '') : ''
  const damId = asset.type === 'animal' ? String(asset.attributes?.damId ?? '') : ''
  const sireAsset = useAsync(
    () => (sireId ? getAsset(sireId) : Promise.resolve(null)), [sireId],
  )
  const damAsset = useAsync(
    () => (damId ? getAsset(damId) : Promise.resolve(null)), [damId],
  )
  const offspring = useAsync(
    () => (asset.type === 'animal' ? offspringOf(asset.id) : Promise.resolve([])),
    [asset.id, asset.type],
  )
  const species = String(asset.attributes?.species ?? '')
  // No term, no arithmetic: a species the farm typed in itself gets no
  // Bred button rather than a made-up due date.
  const term = gestationFor(species)
  // Sires and steers are ruled out; an animal whose sex nobody has
  // recorded yet is left in, the same way the Sire/Dam pickers treat
  // "unknown" as a different claim from "wrong".
  const breedable = asset.type === 'animal' && !!term
    && !['sire', 'neither'].includes(sexRole(species, String(asset.attributes?.sex ?? '')))
  // The same females, for the species that cycle (see HEAT_CYCLE): no
  // In heat button on a hen or a doe rabbit.
  const heatable = breedable && !!heatCycleFor(species)

  const refresh = () => {
    setSheet(null)
    events.reload(); costs.reload(); weights.reload(); members.reload(); sale.reload()
    sireAsset.reload(); damAsset.reload(); offspring.reload()
    onChanged()
  }

  const c = costs.data
  const birthEvent = (events.data ?? []).find((e) => e.type === 'birth')
  // logsForAsset comes back newest first, so the first breeding row is the
  // current one — anything older is a past season and stays in History.
  const bredEvent = (events.data ?? []).find((e) => e.type === 'breeding')
  const due = bredEvent && term ? dueDate(bredEvent.timestamp, species) : null
  const dueIn = due ? daysUntil(due) : 0
  // See OVERDUE_GRACE_DAYS: the log is permanent, this panel is not. Nor
  // is anything closed out still expecting.
  const expecting = asset.status === 'active' && due != null && dueIn >= -OVERDUE_GRACE_DAYS
  // Her heats, newest first, and what to watch her for next. Nothing while
  // she is expecting past the point a return to heat would show: by then
  // the due date is the story.
  const heats = (events.data ?? []).filter((e) => e.type === 'heat')
  const heatRow = {
    species, lastHeat: heats[0]?.timestamp ?? null, lastBred: bredEvent?.timestamp ?? null,
    heatStopped: (asset.attributes?.heatStopped as string | undefined) ?? null,
  }
  const outlook = heatable && heats.length > 0 ? heatOutlook(heatRow) : null
  const heatStopped = heatRemindersStopped(heatRow)
  const [stoppingHeat, setStoppingHeat] = useState(false)
  const stopHeat = async (stop: boolean) => {
    setStoppingHeat(true)
    try {
      await setHeatStopped(asset.id, stop ? lastHeatEvent(heatRow) : null)
      onChanged()
    } finally { setStoppingHeat(false) }
  }
  const gaps = heatIntervals(heats.map((h) => h.timestamp))
  // From the log list, not `c!.purchaseCost > 0` — a $0 purchase (born on
  // the farm, cost nothing) is a real recorded fact, not the absence of
  // one, and a plain amount check can't tell those apart.
  const hasPurchase = (events.data ?? []).some((e) => e.type === 'purchase')
  // A sale alone no longer opens this panel — the Sale section above has
  // what it sold for against the full cost to raise.
  const showCosts = !!c && (hasPurchase || c.inputCost > 0 || c.outputs.length > 0)
  const showBloodline = asset.type === 'animal' && (
    sireId || damId || !!asset.attributes?.sireName || !!asset.attributes?.damName
  )
  // `!= null`, not `||` — 0 engine hours or 0 miles (a brand-new tractor or
  // vehicle) is a real recorded fact, same reasoning as hasPurchase above.
  const showEquipmentDetails = equipment && (
    asset.attributes?.year != null || !!asset.attributes?.serial
    || asset.attributes?.hours != null || asset.attributes?.mileage != null
    || !!asset.attributes?.fuel || !!asset.attributes?.plate
  )
  const liveMembers = (members.data ?? []).filter((m) => m.status === 'active').length
  const headcount = liveMembers || asset.attributes?.headcount

  return (
    <div className="screen">
      <button className="back" onClick={onBack}>‹ Back</button>

      <h1>{asset.name}</h1>
      <p className="tagline">
        {equipment
          ? String(asset.attributes?.kind ?? 'Equipment')
          : String(asset.attributes?.species ?? asset.type)}
        {equipment && asset.attributes?.year ? ` · ${String(asset.attributes.year)}` : ''}
        {equipment && asset.attributes?.make ? ` ${String(asset.attributes.make)}` : ''}
        {equipment && asset.attributes?.model ? ` ${String(asset.attributes.model)}` : ''}
        {headcount ? ` · ${formatQty(Number(headcount))} head` : ''}
        {asset.attributes?.tag ? ` · Tag ${String(asset.attributes.tag)}` : ''}
        {asset.attributes?.sex ? ` · ${String(asset.attributes.sex)}` : ''}
        {birthEvent ? ` · Born ${shortDate(birthEvent.timestamp)}` : ''}
        {asset.status === 'archived' ? ` · ${asset.terminal_event ?? 'archived'}` : ''}
      </p>

      {/* Charts lead the page.
          A flock winding down — molt, shortening days, age — is invisible in
          a list of collections and obvious as a slope, which is no use at
          all sitting under a Cost panel that can run to thirty rows before
          you reach it.

          The line needs a full window plus a second day before there is
          anything to draw, so a farm that started this week sees nothing
          here yet. */}
      {harvestSpec && productionRate.length >= 2 && (
        <>
          <h2 className="section">{harvestSpec.label}</h2>
          {/* Says what the number is. Without this the chart reads "11
              eggs/day" with no hint that it is a smoothed weekly rate
              rather than a count of something. */}
          <p className="hint">
            {harvestSpec.label} a day, averaged over the week before each point.
          </p>
          <LineChart points={productionRate} caption="days" />
        </>
      )}

      {(weights.data ?? []).length >= 2 && (
        <>
          <h2 className="section">Growth</h2>
          <LineChart points={weights.data!} caption="weigh-ins" />
        </>
      )}

      {asset.type === 'group' && (members.data ?? []).length > 0 && (
        <>
          <h2 className="section">Members</h2>
          <ul className="assetlist">
            {(members.data ?? []).map((m) => (
              <li key={m.id} className={m.status === 'archived' ? 'gone' : ''}>
                <button className="assetrow" onClick={() => onSelect?.(m)}>
                  <span className="asset-name">{memberLabel(asset, m)}</span>
                  <span className="asset-meta">
                    {m.status === 'archived' ? (m.terminal_event ?? 'archived') : 'active'}
                    <span className="chev">›</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}

      {expecting && (
        <>
          <h2 className="section">{term!.kind === 'incubation' ? 'Incubating' : 'Expecting'}</h2>
          <div className="costbox">
            <Row label={term!.kind === 'incubation' ? 'Eggs set' : 'Bred'}
              value={shortDate(bredEvent!.timestamp)} />
            {bredEvent!.others && <Row label="Sire" value={bredEvent!.others} />}
            <Row strong label={`Due to ${term!.verb}`}
              value={`${shortDate(due!)} · ${dueLabel(dueIn)}`} />
          </div>
          <p className="hint">
            {gestationSentence(species)} A few days either side of the date is normal.
          </p>
        </>
      )}

      {heatable && heats.length > 0 && asset.status === 'active' && (
        <>
          <h2 className="section">Heat</h2>
          <div className="costbox">
            <Row label="Last in heat" value={shortDate(heats[0].timestamp)} />
            {outlook && (
              <Row strong
                label={outlook.kind === 'return' ? 'Watch for a return' : 'Next heat'}
                value={`around ${shortDate(outlook.date)} · ${heatDueLabel(outlook.days)}`} />
            )}
            {heats.length > 1 && (
              <Row label="Past heats" value={heats.slice(1, 5).map((h) => shortDate(h.timestamp)).join(' · ')} />
            )}
            {gaps.length > 0 && (
              <Row label="Days between" value={gaps.slice(-4).join(', ')} />
            )}
          </div>
          <p className="hint">
            {heatStopped
              ? 'Reminders are off for her. Recording a heat or a breeding turns them back on.'
              : outlook?.kind === 'return'
                ? `Bred ${shortDate(bredEvent!.timestamp)}. If she doesn't come back into heat around then, she has most likely settled.`
                : outlook
                  ? `${heatSentence(species)} You'll be reminded every time until she's bred or you stop it.`
                  : heatSentence(species)}
          </p>
          {(outlook || heatStopped) && (
            <button type="button" className="linkish" style={{ marginBottom: '1rem' }}
              disabled={stoppingHeat} onClick={() => stopHeat(!heatStopped)}>
              {heatStopped ? 'Turn heat reminders back on' : 'Stop heat reminders'}
            </button>
          )}
        </>
      )}

      {showBloodline && (
        <>
          <h2 className="section">Bloodline</h2>
          <div className="costbox">
            {(sireId || !!asset.attributes?.sireName) && (
              <Row label="Sire" value={
                sireAsset.data
                  ? <button className="linkish" onClick={() => onSelect?.(sireAsset.data!)}>
                      {sireAsset.data.name}
                    </button>
                  : String(asset.attributes?.sireName ?? '—')
              } />
            )}
            {(damId || !!asset.attributes?.damName) && (
              <Row label="Dam" value={
                damAsset.data
                  ? <button className="linkish" onClick={() => onSelect?.(damAsset.data!)}>
                      {damAsset.data.name}
                    </button>
                  : String(asset.attributes?.damName ?? '—')
              } />
            )}
          </div>
        </>
      )}

      {(offspring.data ?? []).length > 0 && (
        <>
          <h2 className="section">Offspring</h2>
          <ul className="assetlist">
            {(offspring.data ?? []).map((o) => (
              <li key={o.id} className={o.status === 'archived' ? 'gone' : ''}>
                <button className="assetrow" onClick={() => onSelect?.(o)}>
                  <span className="asset-name">{o.name}</span>
                  <span className="asset-meta">
                    {o.status === 'archived' ? (o.terminal_event ?? 'archived') : 'active'}
                    <span className="chev">›</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}

      {showEquipmentDetails && (
        <>
          <h2 className="section">Details</h2>
          <div className="costbox">
            {asset.attributes?.year != null && (
              <Row label="Year" value={String(asset.attributes.year)} />
            )}
            {!!asset.attributes?.serial && (
              <Row label="Serial / VIN" value={String(asset.attributes.serial)} />
            )}
            {asset.attributes?.hours != null && (
              <Row label="Engine hours" value={formatQty(Number(asset.attributes.hours))} />
            )}
            {asset.attributes?.mileage != null && (
              <Row label="Mileage" value={`${formatQty(Number(asset.attributes.mileage))} mi`} />
            )}
            {!!asset.attributes?.fuel && (
              <Row label="Fuel" value={String(asset.attributes.fuel)} />
            )}
            {!!asset.attributes?.plate && (
              <Row label="Plate" value={String(asset.attributes.plate)} />
            )}
          </div>
        </>
      )}

      {sale.data && <SaleProfit {...sale.data} />}

      {showCosts && (
        <>
          <h2 className="section">Cost</h2>
          <div className="costbox">
            {hasPurchase && (
              <Row label="Bought for" value={formatMoney(c!.purchaseCost)} />
            )}
            <Row label="Inputs" value={formatMoney(c!.inputCost)} />
            {c!.outputs.map((o, i) => (
              <Row key={i} label={o.name}
                value={o.amount ? `${formatQty(o.amount)} ${o.unit ?? ''}` : '—'} />
            ))}
            {/* "Cost per each" is what the raw unit would read as on
                anything counted, so those say "unit" instead. Weighed and
                poured produce keeps its own word — cost per lb, per gal. */}
            {c!.costPerUnit != null && (
              <Row strong
                label={`Cost per ${c!.unit && c!.unit !== 'each' ? c!.unit : 'unit'}`}
                value={formatMoney(c!.costPerUnit)} />
            )}
          </div>
          {/* Only for what produces something: a tractor or a shed has
              no harvest to divide its costs by. Livestock does: meat at close-out. */}
          {(producer || livestock) && c!.costPerUnit == null && (c!.purchaseCost > 0 || c!.inputCost > 0) && (
            <p className="hint">
              Record a harvest to see what it cost per unit.
            </p>
          )}
        </>
      )}

      {/*
        Routine, repeatable taps first — what a farmer reaches for daily or
        weekly. Facts and endings come last: Edit now carries birthday and
        price paid too, and Close out replaces what used to be two separate
        buttons (Slaughter, Sold or died) with one "what happened?" choice.
      */}
      <div className="actions">
        {asset.status === 'active' && producer && (
          <button onClick={() => setSheet('harvest')}>
            {asset.type === 'planting' ? 'Pick / cut' : asset.type === 'land' ? 'Cut hay' : 'Collect'}
          </button>
        )}
        {asset.status === 'active' && livestock && (
          <button onClick={() => setSheet('weigh')}>Weigh</button>
        )}
        {asset.status === 'active' && livestock && (
          <button onClick={() => setSheet('treat')}>Vet/Med</button>
        )}
        {asset.status === 'active' && breedable && (
          <button onClick={() => setSheet('bred')}>
            {term!.kind === 'incubation' ? 'Set eggs' : 'Bred'}
          </button>
        )}
        {asset.status === 'active' && heatable && (
          <button onClick={() => setSheet('heat')}>In heat</button>
        )}
        {asset.status === 'active' && (equipment || asset.type === 'structure') && (
          <button onClick={() => setSheet('maintain')}>Maintenance</button>
        )}
        {asset.status === 'active' && (asset.type === 'planting' || asset.type === 'land') && (
          <button onClick={() => setSheet('apply')}>Apply</button>
        )}
        {asset.status === 'active' && asset.type === 'group' && (
          <button onClick={() => setSheet('addmember')}>Add to this group</button>
        )}
        {asset.status === 'active' && asset.type === 'group' && (
          <button onClick={() => setSheet('split')}>Name an individual</button>
        )}
        <button onClick={() => setSheet('edit')}>Edit</button>
        {asset.status === 'active' && livestock && (
          <button onClick={() => setSheet('closeout')}>Close out</button>
        )}
        {asset.status === 'active' && equipment && (
          <button onClick={() => setSheet('retire')}>Sold / retired</button>
        )}
        {asset.status === 'active' && asset.type === 'planting' && (
          <button onClick={() => setSheet('pull')}>Pull it out</button>
        )}
      </div>

      <h2 className="section">History</h2>
      {events.loading && <p className="muted">Loading…</p>}
      {!events.loading && (events.data ?? []).length === 0 && (
        <p className="empty">Nothing recorded against this yet.</p>
      )}
      <ul className="loglist">
        {(events.data ?? []).map((e) => (
          <li key={e.id + e.role}>
            <button className="logrow" onClick={() => setEditingLog(e)}>
              <div className="log-main">
                <span className="log-type">{e.name ?? EVENT_LABELS[e.type] ?? e.type}</span>
                {(e.summary || e.cost) && (
                  <span className="log-qty">
                    {withThousands([e.summary, e.cost].filter(Boolean).join(', '))}
                  </span>
                )}
              </div>
              {e.others && <div className="log-sub"><em>{e.others}</em></div>}
              {e.notes && <div className="log-note">{e.notes}</div>}
              {e.created_by && membersById[e.created_by] && (
                <div className="log-sub">
                  Logged by {membersById[e.created_by]} · {logTime(e.created_at, timeZone)}
                </div>
              )}
              {e.edited_by && e.edited_at && membersById[e.edited_by] && (
                <div className="log-sub">
                  Edited by {membersById[e.edited_by]} · {logDateTime(e.edited_at, timeZone)}
                </div>
              )}
              <time className="log-time">{logDate(e.timestamp, timeZone)}</time>
            </button>
          </li>
        ))}
      </ul>

      {(sheet === 'harvest' || sheet === 'pull') && (
        <HarvestForm
          asset={asset}
          endsSource={sheet === 'pull'}
          // A field's hay is priced off what was put on it; a planting's
          // off that and anything bought for it (transplants). An animal's
          // costs (its purchase, its feed) are no guide to its milk.
          costSoFar={(asset.type === 'land' || asset.type === 'planting') && c
            ? { cost: c.inputCost + (asset.type === 'land' ? 0 : c.purchaseCost), outputAmount: c.outputAmount }
            : undefined}
          onClose={() => setSheet(null)}
          onDone={refresh}
        />
      )}
      {sheet === 'closeout' && (
        <CloseOutForm asset={asset} producible={material}
          onClose={() => setSheet(null)} onDone={refresh} />
      )}
      {sheet === 'treat' && (
        <TreatForm asset={asset} onClose={() => setSheet(null)} onDone={refresh} />
      )}
      {sheet === 'apply' && (
        <ApplyForm asset={asset} onClose={() => setSheet(null)} onDone={refresh} />
      )}
      {sheet === 'maintain' && (
        <MaintenanceForm asset={asset} onClose={() => setSheet(null)} onDone={refresh} />
      )}
      {sheet === 'retire' && (
        <RetireForm asset={asset} onClose={() => setSheet(null)} onDone={refresh} />
      )}
      {sheet === 'weigh' && (
        <WeightForm asset={asset} onClose={() => setSheet(null)} onDone={refresh} />
      )}
      {sheet === 'heat' && (
        <HeatForm asset={asset} onClose={() => setSheet(null)} onDone={refresh}
          onBred={() => setSheet('bred')} />
      )}
      {sheet === 'bred' && term && (
        <BredForm asset={asset} term={term} onClose={() => setSheet(null)} onDone={refresh} />
      )}
      {sheet === 'split' && (
        <SplitForm group={asset} onClose={() => setSheet(null)} onDone={refresh} />
      )}
      {sheet === 'addmember' && (
        <AddMemberForm group={asset} onClose={() => setSheet(null)} onDone={refresh} />
      )}
      {sheet === 'edit' && (
        <EditAsset
          asset={asset}
          hasBirthday={!!birthEvent}
          hasPurchase={hasPurchase}
          onClose={() => setSheet(null)}
          onChanged={refresh}
          onDeleted={() => { onChanged(); onBack() }}
        />
      )}
      {editingLog && (
        <EditLog
          log={editingLog}
          onClose={() => setEditingLog(null)}
          onChanged={() => { setEditingLog(null); refresh() }}
        />
      )}
    </div>
  )
}

/**
 * Did we make anything on it? What it sold for — every buyer's part, a hog
 * sold as two halves included — against what it cost to raise. Per lb of
 * hanging weight too, once the butcher's weight is in, since that is the
 * unit the next one will be priced in.
 */
function SaleProfit({ summary, raised }: {
  summary: SaleSummary; raised: AnimalCost | null
}) {
  const profit = raised ? summary.income - raised.total : null
  const lb = summary.hangingLb
  return (
    <>
      <h2 className="section">Sale</h2>
      <div className="costbox">
        <Row label="Sold for" value={summary.income > 0 ? formatMoney(summary.income) : '—'} />
        {raised && <Row label="Cost to raise" value={formatMoney(raised.total)} />}
        {profit != null && summary.income > 0 && (
          <Row strong label={profit >= 0 ? 'Profit' : 'Loss'}
            value={formatMoney(Math.abs(profit))} />
        )}
        {lb > 0 && <Row label="Hanging weight" value={`${formatQty(lb)} lb`} />}
        {lb > 0 && raised && <Row label="Cost per hanging lb" value={formatMoney(raised.total / lb)} />}
        {lb > 0 && profit != null && (
          <Row label={`${profit >= 0 ? 'Profit' : 'Loss'} per hanging lb`}
            value={formatMoney(Math.abs(profit) / lb)} />
        )}
      </div>
      {/* What each buyer actually paid, all in — the farm's price and the
          butcher's bill together — which is what the next customer asking
          "what does a half hog run?" wants to hear. */}
      {summary.parts.some((p) => p.price != null && (p.butcherCost > 0 || p.hangingLb)) && (
        <>
          <h3 className="section">What it cost each buyer</h3>
          <div className="costbox">
            {summary.parts.map((p, i) => {
              const allIn = (p.price ?? 0) + p.butcherCost
              return (
                <div className="costrow" key={i}>
                  <span>
                    {[p.buyer, p.share < 0.999 ? shareLabel(p.share) : null,
                      p.hangingLb ? `${formatQty(p.hangingLb)} lb` : null].filter(Boolean).join(' · ')}
                    <br />
                    <small className="muted">
                      {formatMoney(p.price ?? 0)} to you
                      {p.butcherCost > 0 ? ` + ${formatMoney(p.butcherCost)} butcher` : ''}
                      {p.hangingLb ? ` · ${formatMoney(allIn / p.hangingLb)}/lb all in` : ''}
                    </small>
                  </span>
                  <span>{formatMoney(allIn)}</span>
                </div>
              )
            })}
          </div>
        </>
      )}
      {summary.pending && (
        <p className="hint">
          Part of this sale has no price yet — enter the hanging weight from
          Today, or the price under Records, to see the full profit.
        </p>
      )}
      {raised && (
        <p className="hint">
          Cost to raise includes its share of feed marked for its species, as
          on What to charge. Equipment isn’t counted.
        </p>
      )}
    </>
  )
}

function Row({ label, value, strong }: {
  label: string; value: ReactNode; strong?: boolean
}) {
  return (
    <div className={strong ? 'costrow strong' : 'costrow'}>
      <span>{label}</span><span>{value}</span>
    </div>
  )
}

/** The one date format this screen uses — "Mar 4, 2026". */
function shortDate(when: string | Date): string {
  return new Date(when).toLocaleDateString(
    undefined, { month: 'short', day: 'numeric', year: 'numeric' })
}

/**
 * A breeding date on its own is half a record. What a farm actually wants
 * off it is the date the young are due, and that arithmetic — three
 * months, three weeks and three days for a sow — is exactly what nobody
 * wants to do on a phone in a barn. So the due date is worked out live as
 * the date is picked, and the Expecting panel above keeps showing it until
 * it is a fortnight past.
 *
 * The sire goes on the log as an input rather than onto the dam's own
 * attributes: it is a fact about this breeding, not about her, and she may
 * well go to a different bull next season. It shows up by name on her
 * History line for free — that is logsForAsset's `others`.
 */
function BredForm({ asset, term, onDone, onClose }: {
  asset: Asset; term: Gestation; onDone: () => void; onClose: () => void
}) {
  const species = String(asset.attributes?.species ?? '')
  const [date, setDate] = useState(() => {
    const d = new Date()
    const pad = (n: number) => String(n).padStart(2, '0')
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
  })
  const [sireId, setSireId] = useState('')
  const [sireName, setSireName] = useState('')
  const [notes, setNotes] = useState('')
  const incubating = term.kind === 'incubation'
  const when = new Date(`${date}T12:00:00`)
  const due = dueDate(when, species)

  const save = async () => {
    let sire = sireId && sireId !== OTHER ? sireId : ''
    // Same trick as EditAsset's parents: an outside bull typed by name
    // becomes a minimal record, so next season he is picked from the list
    // rather than retyped.
    if (!sire && sireId === OTHER && sireName.trim()) {
      sire = await findOrCreateExternalParent(sireName, species, 'sire')
    }
    await createLog({
      type: 'breeding',
      name: incubating ? 'Eggs set' : 'Bred',
      timestamp: when,
      notes: notes.trim() || undefined,
      assets: [
        { id: asset.id, role: 'subject' as const },
        ...(sire ? [{ id: sire, role: 'input' as const }] : []),
      ],
    })
    // So does breeding her: the return to heat is worth watching for.
    if (asset.attributes?.heatStopped) await setHeatStopped(asset.id, null)
    onDone()
  }
  const { run, busy, error } = useSave(save)

  return (
    <Sheet title={incubating ? `Eggs set under ${asset.name}` : `Bred ${asset.name}`}
      onClose={onClose}>
      <label className="field">
        <span>{incubating ? 'Date set' : 'Date bred'}</span>
        <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
      </label>
      {!incubating && (
        <ParentField role="sire" species={species} excludeId={asset.id}
          id={sireId} onId={setSireId} name={sireName} onName={setSireName} />
      )}
      <label className="field">
        <span>Notes (optional)</span>
        <textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)}
          placeholder={incubating ? '12 eggs under her' : 'Pasture bred, second cycle'} />
      </label>
      {due && (
        <div className="costbox">
          <Row strong label={`Due to ${term.verb}`}
            value={`${shortDate(due)} · ${dueLabel(daysUntil(due))}`} />
        </div>
      )}
      <p className="hint">
        {gestationSentence(species)} A few days either side of the date is normal.
      </p>
      <button className="primary" disabled={busy || !date} onClick={run}>
        {busy ? 'Saving…' : 'Save'}
      </button>
      {error && <p className="error">{error}</p>}
    </Sheet>
  )
}

/** "in 3 days", "today", "2 days ago" — a heat is never "overdue". */
function heatDueLabel(days: number): string {
  if (days < 0) return days === -1 ? 'yesterday' : `${-days} days ago`
  return dueLabel(days)
}

/**
 * She's in heat: a date (today, or when it was seen) and a note. What
 * matters afterwards is the next one, so that is shown before saving —
 * the same way Bred shows the due date. Breeding her at this heat is one
 * more tap: "Save, and she was bred" goes on to the Bred sheet.
 */
function HeatForm({ asset, onDone, onClose, onBred }: {
  asset: Asset; onDone: () => void; onClose: () => void; onBred: () => void
}) {
  const species = String(asset.attributes?.species ?? '')
  const [date, setDate] = useState(() => {
    const d = new Date()
    const pad = (n: number) => String(n).padStart(2, '0')
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
  })
  const [notes, setNotes] = useState('')
  // A ref, not state: it is set and read in the same tap, before any re-render.
  const thenBred = useRef(false)
  const when = new Date(`${date}T12:00:00`)
  const next = heatOutlook({ species, lastHeat: when.toISOString(), lastBred: null }, when)

  const save = async () => {
    await createLog({
      type: 'heat',
      name: 'In heat',
      timestamp: when,
      notes: notes.trim() || undefined,
      assets: [{ id: asset.id, role: 'subject' as const }],
    })
    // A new heat starts stopped reminders again, even on the same day.
    if (asset.attributes?.heatStopped) await setHeatStopped(asset.id, null)
    if (thenBred.current) onBred()
    else onDone()
  }
  const { run, busy, error } = useSave(save)

  return (
    <Sheet title={`${asset.name} in heat`} onClose={onClose}>
      <label className="field">
        <span>When</span>
        <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
      </label>
      <label className="field">
        <span>Notes (optional)</span>
        <textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)}
          placeholder="Standing for the bull, bawling" />
      </label>
      {next && (
        <div className="costbox">
          <Row strong label="Next heat, if not bred" value={`around ${shortDate(next.date)}`} />
        </div>
      )}
      <p className="hint">{heatSentence(species)}</p>
      <button className="primary" disabled={busy || !date} onClick={() => { thenBred.current = false; run() }}>
        {busy ? 'Saving…' : 'Save'}
      </button>
      <button type="button" disabled={busy || !date} onClick={() => { thenBred.current = true; run() }}>
        Save, and she was bred
      </button>
      {error && <p className="error">{error}</p>}
    </Sheet>
  )
}

/** Guesses at what a thing yields, so the common case is one tap fewer. */
function defaultProduct(
  asset: Asset, endsSource: boolean, producible: 'eggs' | 'milk' | 'honey' | null,
) {
  if (asset.type === 'planting') {
    const crop = String(asset.attributes?.crop ?? asset.name)
    return { material: 'Produce', unit: 'lb', label: crop }
  }
  // A hayfield: a cutting, in bales, into Stores as hay — where Feed picks
  // it up. Named for the field, so bales from two fields are told apart.
  if (asset.type === 'land') return { material: 'Hay', unit: 'Round Bale', label: `${asset.name} hay` }
  if (endsSource) return { material: 'Meat', unit: 'lb', label: `${asset.name} — meat` }
  if (producible === 'honey') return { material: 'Honey', unit: 'lb', label: 'Honey' }
  if (producible === 'eggs') return { material: 'Eggs', unit: 'each', label: 'Eggs' }
  return { material: 'Milk', unit: 'gal', label: 'Milk' }
}

function HarvestForm({ asset, endsSource, costSoFar, onDone, onClose }: {
  asset: Asset; endsSource: boolean; onDone: () => void; onClose: () => void
  /** What a field or planting has cost so far, and how much has come off
   * it — the starting point for what a unit off it is worth. */
  costSoFar?: { cost: number; outputAmount: number }
}) {
  const guess = defaultProduct(asset, endsSource, producibleMaterial(asset))
  const [name, setName] = useState(guess.label)
  const [material, setMaterial] = useState(guess.material)
  const [unit, setUnit] = useState(guess.unit)
  const [amount, setAmount] = useState('')
  // What one unit of what the farm grew is worth when it's fed — a bale of
  // its own hay, a bushel of its own oats, cull squash to the pigs, a
  // gallon of milk to the calves — so feeding it charges the animals the
  // way bought feed does. Starts at what the field or planting has cost
  // per unit so far, this harvest included; the owner can put in what one
  // would sell for instead. One number per harvest. Not on eggs or honey
  // (rarely fed) or meat (never).
  const cutting = asset.type === 'land' || asset.type === 'planting'
    || (!endsSource && producibleMaterial(asset) === 'milk')
  const [worth, setWorth] = useState<string | null>(null)
  const sofar = costSoFar && costSoFar.cost > 0 && Number(amount) > 0
    ? costSoFar.cost / (costSoFar.outputAmount + Number(amount)) : null
  // With nothing to work it out from (milk, a bed nothing was applied to),
  // what was used last time for this source.
  const last = useAsync(
    () => (cutting ? lastHarvestWorth(material, asset.id) : Promise.resolve(null)),
    [cutting, material, asset.id],
  )
  const fallback = sofar ?? last.data
  const worthShown = worth ?? (fallback != null ? fallback.toFixed(2) : '')
  const { data: materials } = useAsync(() => listTerms('material'), [])
  const { data: units } = useAsync(() => listTerms('unit'), [])

  const save = async () => {
    // This form has no separate "measure" concept of its own — unit is the
    // only signal of what kind of quantity is being recorded, the same way
    // Today's own quick-entry tiles imply it from which tile was tapped.
    // measureForUnit knows more units than the three this used to name:
    // quarts, dozens and bales all read as weights before it.
    const measure = measureForUnit(unit) as 'count' | 'volume' | 'weight'
    await createHarvest({
      sourceId: asset.id, outputName: name.trim(),
      material, amount: Number(amount), unit, measure, endsSource,
      value: cutting && Number(worthShown) > 0 ? Number(worthShown) * Number(amount) : undefined,
    })
    onDone()
  }
  const { run, busy, error } = useSave(save)

  return (
    <Sheet
      title={endsSource
        ? (asset.type === 'planting' ? 'Pull it out' : `Slaughter ${asset.name}`)
        : asset.type === 'land' ? `Cut hay on ${asset.name}` : `Collect from ${asset.name}`}
      onClose={onClose}
    >
      <p className="hint">
        {endsSource
          ? `This closes out ${asset.name} and creates what it became, so its
             costs follow through to the product.`
          : asset.type === 'land'
            ? `The bales go into Stores as hay, ready to feed. What's been put on
               ${asset.name} — fertilizer, lime, seed — is spread across every
               cutting, for a cost per bale.`
            : `${asset.name} carries on. Its accumulated costs are spread across
             everything it produces.`}
      </p>
      <label className="field">
        <span>What did you get?</span>
        <input value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      <label className="field">
        <span>Kind</span>
        <select value={material} onChange={(e) => setMaterial(e.target.value)}>
          {(materials ?? []).map((m) => <option key={m} value={m}>{m}</option>)}
        </select>
      </label>
      <div className="pair">
        <label className="field">
          <span>Quantity</span>
          <input type="number" inputMode={unit === 'each' ? 'numeric' : 'decimal'}
            min="0" autoFocus value={amount}
            onChange={onNumericChange(setAmount, { integer: unit === 'each' })}
            onWheel={ignoreScrollOnNumberInput}
            onKeyDown={ignoreArrowKeysOnNumberInput} placeholder="240" />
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
      {cutting && (
        <label className="field">
          <span>Worth per {unit.toLowerCase()} ($, optional)</span>
          <input type="number" inputMode="decimal" min="0" value={worthShown}
            onChange={onNumericChange((v: string) => setWorth(v))}
            onWheel={ignoreScrollOnNumberInput} onKeyDown={ignoreArrowKeysOnNumberInput}
            placeholder="55" />
          <small className="hint">
            What one is charged at when it's fed.{' '}
            {sofar == null && last.data != null
              ? 'The same as last time; put in what one would sell for, if that has changed.'
              : sofar != null
              ? `${asset.name} has cost ${formatMoney(sofar)} per ${unit.toLowerCase()} so far, counting this ${asset.type === 'land' ? 'cutting' : 'harvest'}; put in what one would sell for, if that's fairer.`
              : asset.type === 'land' || asset.type === 'planting'
                ? `Nothing has been applied to ${asset.name} yet — put in what one would sell for, or leave it blank to feed it at no cost.`
                : 'Put in what one would sell for, or leave it blank to feed it at no cost.'}
            {Number(worthShown) > 0 && Number(amount) > 0 && ` All of it: ${formatMoney(Number(worthShown) * Number(amount))}.`}
          </small>
        </label>
      )}
      <button className="primary" disabled={busy || !name.trim() || !(Number(amount) > 0)}
        onClick={run}>{busy ? "Saving…" : "Save"}</button>
      {error && <p className="error">{error}</p>}
    </Sheet>
  )
}

/**
 * One button for however an animal's time on the farm ends, instead of a
 * separate Slaughter and a separate Sold-or-died. Sold, died and culled
 * just archive it; processed also asks what it became, since that creates
 * a real product and carries the animal's costs through to it.
 */
function CloseOutForm({ asset, producible, onDone, onClose }: {
  asset: Asset
  producible: 'eggs' | 'milk' | 'honey' | null
  onDone: () => void
  onClose: () => void
}) {
  const [reason, setReason] = useState<'sold' | 'died' | 'culled' | 'processed'>('sold')
  const guess = defaultProduct(asset, true, producible)
  const [name, setName] = useState(guess.label)
  const [material, setMaterial] = useState(guess.material)
  const [unit, setUnit] = useState(guess.unit)
  const [amount, setAmount] = useState('')
  // Selling was the half of the ledger the app never recorded: it could say
  // what a pig cost and nothing about what it fetched.
  const [sale, setSale] = useState<AnimalSaleDraft>(EMPTY_ANIMAL_SALE)
  // A sale entered a few days late goes on the day it was sold — the money
  // belongs to that day's year.
  const [date, setDate] = useState(todayKey())
  const { data: materials } = useAsync(() => listTerms('material'), [])
  const { data: units } = useAsync(() => listTerms('unit'), [])
  const { data: contacts } = useAsync(() => listContacts(), [])

  const save = async () => {
    if (reason === 'processed') {
      await createHarvest({
        sourceId: asset.id, outputName: name.trim(),
        material, amount: Number(amount), unit, endsSource: true,
      })
    } else if (reason === 'sold') {
      await sellAsset({ assetId: asset.id, timestamp: dateToSave(date), ...await animalSaleInput(sale, contacts ?? []) })
    } else {
      await archiveAsset(asset.id, reason)
    }
    onDone()
  }
  const { run, busy, error } = useSave(save)

  return (
    <Sheet title={`Close out ${asset.name}`} onClose={onClose}>
      <label className="field">
        <span>What happened?</span>
        <select value={reason} onChange={(e) => setReason(e.target.value as typeof reason)}>
          <option value="sold">Sold</option>
          <option value="died">Died</option>
          <option value="culled">Culled</option>
          <option value="processed">Processed (for meat)</option>
        </select>
      </label>

      {reason === 'sold' && (
        <>
          <AnimalSaleFields draft={sale} onDraft={setSale} contacts={contacts ?? []} />
        </>
      )}

      {reason === 'processed' && (
        <>
          <p className="hint">
            This creates what {asset.name} became, so its costs follow
            through to the product.
          </p>
          <label className="field">
            <span>What did you get?</span>
            <input value={name} onChange={(e) => setName(e.target.value)} />
          </label>
          <label className="field">
            <span>Kind</span>
            <select value={material} onChange={(e) => setMaterial(e.target.value)}>
              {(materials ?? []).map((m) => <option key={m} value={m}>{m}</option>)}
            </select>
          </label>
          <div className="pair">
            <label className="field">
              <span>Quantity</span>
              <input type="number" inputMode={unit === 'each' ? 'numeric' : 'decimal'}
                min="0" value={amount}
                onChange={onNumericChange(setAmount, { integer: unit === 'each' })}
                onWheel={ignoreScrollOnNumberInput}
                onKeyDown={ignoreArrowKeysOnNumberInput} placeholder="240" />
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
        </>
      )}

      {reason === 'sold' && <DateField value={date} onChange={setDate} label="Date sold" />}
      <button className="primary"
        disabled={busy || (reason === 'processed' && (!name.trim() || !(Number(amount) > 0)))
          || (reason === 'sold' && !animalSaleReady(sale))}
        onClick={run}>
        {busy ? 'Saving…' : 'Save'}
      </button>
      {error && <p className="error">{error}</p>}
    </Sheet>
  )
}

/**
 * Two ways in, same shape as Feed: draw from a bottle or a parts bin
 * already in Stores (the amount comes off what's on hand), or — if this is
 * the first time buying it — log a new purchase on the spot. Either way
 * assetCosts() picks it up with no changes: an input_application already
 * prorates a lot's price by the amount used, or charges the whole lot once
 * when no amount was recorded, which is exactly a $75 vet visit or a flat
 * repair bill with nothing left over to track.
 *
 * Vet/Med and Maintenance are the same form under two names: one animal's
 * medicine cabinet, one tractor's parts bin — same shape, different
 * vocabulary and title.
 */
/**
 * What each use of the form draws from Stores:
 *   animal  — a vet visit: medicine and mineral.
 *   machine — maintenance on a tractor or a barn: parts and fuel, and oil,
 *             grease or the like under whatever kind it was bought as.
 *   ground  — put on a planting or a field: seed, fertilizer, compost,
 *             straw for mulch, and the like.
 * Never feed (that's Feed) or what the farm produced.
 */
type DrawsOn = 'animal' | 'machine' | 'ground'
const PRODUCED = ['Eggs', 'Meat', 'Milk', 'Honey', 'Produce']
const NOT_FOR: Record<Exclude<DrawsOn, 'animal'>, string[]> = {
  machine: ['Feed', 'Hay', 'Mineral', 'Medicine', 'Seed', 'Fertilizer', 'Compost', ...PRODUCED],
  ground: ['Feed', 'Hay', 'Medicine', 'Parts', 'Fuel', 'Firewood', 'Canning supplies', ...PRODUCED],
}
const STARTERS: Record<Exclude<DrawsOn, 'animal'>, string[]> = {
  machine: ['Parts', 'Fuel'],
  ground: ['Seed', 'Fertilizer', 'Compost', 'Straw'],
}

export function InputForm({
  asset, subjects, picker, vocabulary, kindList, drawsOn, hourMeter = false, title, notesPlaceholder, onDone, onClose,
}: {
  /** The animal, machine or field the record is about — from its page. */
  asset?: Asset
  /**
   * Or several, picked on the form itself (Today's Vet/Med: a whole pen
   * wormed at once): their ids, and the picker that sets them, shown at
   * the top. The record goes on all of them, any bill split evenly.
   */
  subjects?: string[]
  picker?: ReactNode
  /** Where "What kind?" comes from: a vocabulary, or a fixed list. */
  vocabulary?: string
  kindList?: string[]
  drawsOn: DrawsOn
  /** Equipment only: an hour meter, and the last time this was done. */
  hourMeter?: boolean
  title: string
  notesPlaceholder: string
  onDone: () => void
  onClose: () => void
}) {
  const [kind, setKind] = useState('')
  // What came out of Stores: as many as the job used — an oil change is
  // the oil AND the filter. The last row stays empty, ready for the next.
  const [uses, setUses] = useState<{ lot: string; used: string }[]>([{ lot: '', used: '' }])
  const [cost, setCost] = useState('')
  const [hours, setHours] = useState('')
  const [notes, setNotes] = useState('')
  // The vet's visit on 12/28, entered on 1/4: the record, and its bill,
  // on the day it happened.
  const [date, setDate] = useState(todayKey())
  const { data: vocab } = useAsync(
    () => (vocabulary ? listTerms(vocabulary) : Promise.resolve([] as string[])), [vocabulary])
  const kinds = kindList ?? vocab
  const { data: lots } = useAsync(() => lotBalances(), [])
  const chosen = uses.filter((u) => u.lot)
  // See DrawsOn. Kinds the farm made up itself are offered too, unless
  // they're plainly for something else.
  const pickable = drawsOn === 'animal' ? ['Medicine', 'Mineral']
    : [...new Set([...STARTERS[drawsOn], ...(lots ?? []).map((l) => l.material ?? '')
        .filter((m) => m && !NOT_FOR[drawsOn].includes(m))])]
  const setUse = (i: number, lotId: string) => {
    const l = lots?.find((x) => x.id === lotId)
    // A counted thing starts at one — the filter on hand, used.
    const counted = !!l && measureForUnit(l.unit) === 'count' && Number(l.remaining) > 0
    const next = uses.map((u, x) => (x === i ? { lot: lotId, used: counted ? String(Math.min(1, Number(l!.remaining))) : '' } : u))
    setUses(next)
  }
  const timeZone = useFarmTimezone()

  // Service intervals are set per kind ("oil every 100 hrs"), so what matters
  // is the last time THIS kind was done, not maintenance in general — an
  // inspection three weeks ago says nothing about the oil.
  const tracksHours = hourMeter
  const lastService = useAsync(
    () => (tracksHours && kind && asset ? lastServiceHours(asset.id, kind) : Promise.resolve(null)),
    [asset?.id, tracksHours, kind],
  )

  const save = async () => {
    // Nothing from Stores but a price: a flat bill (a vet visit, a shop
    // repair), recorded as its own service purchase and charged whole.
    const billed = chosen.length === 0 && hasNumericValue(cost)
      ? await createPurchase({ material: kind, name: kind, cost: Number(cost), origin: 'service', timestamp: dateToSave(date) })
      : undefined
    await createLog({
      type: 'input_application',
      name: kind,
      timestamp: dateToSave(date),
      notes: notes.trim() || undefined,
      assets: [
        ...(subjects ?? (asset ? [asset.id] : [])).map((id) => ({ id, role: 'subject' as const })),
        ...chosen.map((u) => ({
          id: u.lot, role: 'input' as const,
          amount: Number(u.used) > 0 ? Number(u.used) : undefined,
          unit: lots?.find((l) => l.id === u.lot)?.unit ?? undefined,
        })),
        ...(billed ? [{ id: billed, role: 'input' as const }] : []),
      ],
      quantities: hasNumericValue(hours)
        ? [{ measure: 'hours', value: Number(hours), unit: 'hr' }]
        : [],
    })
    // Keeps Details' own reading current without a separate edit — but never
    // backwards: logging an old service after the fact with a lower reading
    // than what the meter already shows now would be a regression, not an
    // update.
    if (asset && hasNumericValue(hours)) {
      const current = asset.attributes?.hours
      if (current == null || Number(hours) > Number(current)) {
        await updateAsset(asset.id, {
          attributes: { ...asset.attributes, hours: Number(hours) },
        })
      }
    }
    onDone()
  }
  const { run, busy, error } = useSave(save)

  return (
    <Sheet title={title} onClose={onClose}>
      {picker}
      <label className="field">
        <span>What kind?</span>
        <select value={kind} onChange={(e) => setKind(e.target.value)}>
          <option value="">— pick one —</option>
          {(kinds ?? []).map((t) => <option key={t} value={t}>{t}</option>)}
        </select>
      </label>

      {tracksHours && (
        <label className="field">
          <span>Hour meter now (optional)</span>
          <input type="number" inputMode="decimal" min="0" value={hours}
            onChange={onNumericChange(setHours)} onWheel={ignoreScrollOnNumberInput}
            onKeyDown={ignoreArrowKeysOnNumberInput}
            placeholder={asset?.attributes?.hours != null ? String(asset.attributes.hours) : '850'} />
          {kind && lastService.data && (
            <small className="hint">
              Last {kind.toLowerCase()}: {formatQty(lastService.data.hours)} hrs on{' '}
              {logDate(lastService.data.timestamp, timeZone)}
              {hasNumericValue(hours) && Number(hours) > lastService.data.hours && (
                <> — {formatQty(Number(hours) - lastService.data.hours)} hrs since</>
              )}
            </small>
          )}
          {kind && !lastService.loading && lastService.data === null && (
            <small className="hint">No earlier {kind.toLowerCase()} on record yet.</small>
          )}
        </label>
      )}

      {uses.map((u, i) => {
        const sel = lots?.find((l) => l.id === u.lot)
        return (
          <div key={i} className="from-stores">
            <AssetSelect value={u.lot} onChange={(v) => setUse(i, v)} types={['lot']}
              materials={pickable}
              label={i === 0 ? 'From stores? (optional)' : 'And from stores'} />
            {u.lot && (
              <label className="field">
                <span>Quantity ({sel?.unit ?? 'used'}, optional)</span>
                <input type="number" inputMode="decimal" min="0" value={u.used}
                  onChange={onNumericChange((v: string) => setUses(uses.map((x, j) => (j === i ? { ...x, used: v } : x))))}
                  onWheel={ignoreScrollOnNumberInput}
                  onKeyDown={ignoreArrowKeysOnNumberInput} placeholder="1" />
                {sel && (
                  <small className="hint">
                    {formatQty(sel.remaining)} {sel.unit} on hand
                    {uses.length > 1 && (
                      <>
                        {' · '}
                        <button type="button" className="linkish"
                          onClick={() => setUses(uses.length > 1 ? uses.filter((_, j) => j !== i) : [{ lot: '', used: '' }])}>
                          Remove
                        </button>
                      </>
                    )}
                  </small>
                )}
              </label>
            )}
          </div>
        )
      })}
      {uses.every((u) => u.lot) && (
        <button type="button" className="linkish" style={{ marginBottom: '1rem' }}
          onClick={() => setUses([...uses, { lot: '', used: '' }])}>
          + Something else from stores
        </button>
      )}

      {chosen.length === 0 && (
        <label className="field">
          <span>What did it cost ($, optional)</span>
          <input type="number" inputMode="decimal" min="0" value={cost}
            onChange={onNumericChange(setCost)} onWheel={ignoreScrollOnNumberInput}
            onKeyDown={ignoreArrowKeysOnNumberInput} placeholder="75" />
        </label>
      )}

      <DateField value={date} onChange={setDate} />

      <label className="field">
        <span>Notes (optional)</span>
        <textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)}
          placeholder={notesPlaceholder} />
      </label>
      <button className="primary" disabled={busy || !kind || (subjects != null && subjects.length === 0)} onClick={run}>
        {busy ? "Saving…" : "Save"}
      </button>
      {error && <p className="error">{error}</p>}
    </Sheet>
  )
}

function TreatForm({ asset, onDone, onClose }: {
  asset: Asset; onDone: () => void; onClose: () => void
}) {
  return (
    <InputForm asset={asset} vocabulary="treatment" drawsOn="animal" title={`Vet/Med for ${asset.name}`}
      notesPlaceholder="Limping on a front leg — vet prescribed antibiotics."
      onDone={onDone} onClose={onClose} />
  )
}

/** Jobs on a barn, coop or fence — Maintenance's "What kind?" for a structure. */
const STRUCTURE_JOBS = ['Repair', 'Roof', 'Fence repair', 'Gate', 'Paint', 'Electrical', 'Plumbing', 'Cleaning', 'Other']

function MaintenanceForm({ asset, onDone, onClose }: {
  asset: Asset; onDone: () => void; onClose: () => void
}) {
  // A barn or a fence gets its own jobs and no hour meter; a machine keeps
  // the service list (oil change, filter, tires) and its hours.
  return asset.type === 'structure'
    ? <InputForm asset={asset} kindList={STRUCTURE_JOBS} drawsOn="machine" title={`Maintenance for ${asset.name}`}
        notesPlaceholder="Replaced two boards on the run-in shed, new hinge on the gate."
        onDone={onDone} onClose={onClose} />
    : <InputForm asset={asset} vocabulary="service" drawsOn="machine" hourMeter title={`Maintenance for ${asset.name}`}
        notesPlaceholder="Changed oil and filter, topped off coolant."
        onDone={onDone} onClose={onClose} />
}

/**
 * What a planting or a field had put on it: seed at planting, fertilizer,
 * compost, lime, mulch, a spray. Drawn from Stores like maintenance, so
 * it comes off what's on hand and its cost lands on the crop — which is
 * what lets a planting's cost per pound mean anything.
 */
const APPLICATIONS = ['Seeded', 'Fertilized', 'Compost', 'Lime', 'Mulch', 'Sprayed', 'Watered', 'Other']

function ApplyForm({ asset, onDone, onClose }: {
  asset: Asset; onDone: () => void; onClose: () => void
}) {
  return (
    <InputForm asset={asset} kindList={APPLICATIONS} drawsOn="ground" title={`Apply to ${asset.name}`}
      notesPlaceholder="Side-dressed with 10-10-10 after the first hoeing."
      onDone={onDone} onClose={onClose} />
  )
}

function RetireForm({ asset, onDone, onClose }: {
  asset: Asset; onDone: () => void; onClose: () => void
}) {
  const [reason, setReason] = useState<'sold' | 'retired' | 'scrapped'>('sold')

  const save = async () => {
    await archiveAsset(asset.id, reason)
    onDone()
  }
  const { run, busy, error } = useSave(save)

  return (
    <Sheet title={`Retire ${asset.name}`} onClose={onClose}>
      <label className="field">
        <span>What happened?</span>
        <select value={reason} onChange={(e) => setReason(e.target.value as typeof reason)}>
          <option value="sold">Sold</option>
          <option value="retired">Retired</option>
          <option value="scrapped">Scrapped</option>
        </select>
      </label>
      <button className="primary" disabled={busy} onClick={run}>{busy ? "Saving…" : "Save"}</button>
      {error && <p className="error">{error}</p>}
    </Sheet>
  )
}

/**
 * Naming one of the herd is a rename, not a birth.
 *
 * Groups carry one real animal per head, so the individual already exists
 * as "Cattle (beef) 3" — this gives it a name you would actually use. It
 * used to create a *new* animal and decrement a `headcount` attribute,
 * which made sense when a group was only ever a number; against a
 * member-backed group that added a seventh head to a herd of six, since
 * both headcount readouts count live members first.
 *
 * Only still-unnamed members are offered: renaming Bessie back into the
 * pool would lose the name someone chose.
 */
function SplitForm({ group, onDone, onClose }: {
  group: Asset; onDone: () => void; onClose: () => void
}) {
  const [name, setName] = useState('')
  const [member, setMember] = useState('')
  const [busy, setBusy] = useState(false)
  const { data: members } = useAsync(() => childAssets(group.id), [group.id])

  // The auto-generated "<group> <n>" names are the ones still up for grabs.
  const unnamed = (members ?? []).filter(
    (m) => m.status === 'active' && isUnnamedMember(group, m),
  )
  const target = member || unnamed[0]?.id || ''

  const save = async () => {
    setBusy(true)
    try {
      if (target) {
        await updateAsset(target, { name: name.trim() })
      } else {
        // No members to rename — an older group stored as a bare headcount.
        const attributes = { ...group.attributes }
        delete attributes.headcount
        await createAsset({
          type: 'animal', name: name.trim(), attributes, parentId: group.id,
        })
        const remaining = Number(group.attributes?.headcount ?? 0) - 1
        await updateAsset(group.id, {
          attributes: { ...group.attributes, headcount: Math.max(remaining, 0) },
        })
      }
      onDone()
    } finally {
      setBusy(false)
    }
  }

  return (
    <Sheet title={`Name one from ${group.name}`} onClose={onClose}>
      <p className="hint">
        Gives one of the herd a name you would actually use — weight, cost
        and vet visits already track against it either way.
      </p>

      {unnamed.length > 1 && (
        <label className="field">
          <span>Which one?</span>
          <select value={target} onChange={(e) => setMember(e.target.value)}>
            {unnamed.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
          </select>
        </label>
      )}

      <label className="field">
        <span>Name</span>
        <input autoFocus value={name} onChange={(e) => setName(e.target.value)}
          placeholder="Bessie" />
      </label>
      <button className="primary" disabled={busy || !name.trim()} onClick={save}>
        Save
      </button>
    </Sheet>
  )
}

/**
 * A new head joining an existing herd — buying a fifth cow for a group that
 * already has four. `SplitForm` only ever peels a name off headcount the
 * group already carries; once every head has a real member record backing
 * it, there was previously no way to grow the group at all, which is what
 * pushed a newly bought animal into a disconnected top-level Animal instead.
 *
 * Left blank, the name falls back to the same "<group> <n>" pattern
 * `createGroupWithMembers` uses, so it reads through `memberLabel` by tag
 * and stays renameable later via "Name an individual" — behaving exactly
 * like the members the group started with.
 */
function AddMemberForm({ group, onDone, onClose }: {
  group: Asset; onDone: () => void; onClose: () => void
}) {
  const [name, setName] = useState('')
  const [tag, setTag] = useState('')
  const [birthday, setBirthday] = useState('')
  const [price, setPrice] = useState('')
  const [busy, setBusy] = useState(false)
  const { data: members } = useAsync(() => childAssets(group.id), [group.id])

  const finalName = name.trim() || `${group.name} ${(members ?? []).length + 1}`

  const save = async () => {
    setBusy(true)
    try {
      const attributes = { ...group.attributes }
      delete attributes.headcount
      if (tag.trim()) attributes.tag = tag.trim()
      const id = await createAsset({
        type: 'animal', name: finalName, attributes, parentId: group.id,
      })
      if (birthday) {
        await createLog({
          type: 'birth', name: 'Born', timestamp: new Date(`${birthday}T12:00:00`),
          assets: [{ id, role: 'subject' }],
        })
      }
      if (hasNumericValue(price)) {
        await createLog({
          type: 'purchase', name: `Bought ${finalName}`,
          assets: [{ id, role: 'subject' }],
          quantities: [{ measure: 'price', value: Number(price), unit: 'USD' }],
        })
      }
      onDone()
    } finally {
      setBusy(false)
    }
  }

  return (
    <Sheet title={`Add to ${group.name}`} onClose={onClose}>
      <p className="hint">
        Joins the herd as a new member — species and purpose carry over from {group.name}.
      </p>
      <label className="field">
        <span>Name (optional)</span>
        <input autoFocus value={name} onChange={(e) => setName(e.target.value)}
          placeholder="Bessie" />
      </label>
      <label className="field">
        <span>Tag number (optional)</span>
        <input value={tag} onChange={(e) => setTag(e.target.value)}
          placeholder="Ear tag, ID number, whatever you use" />
      </label>
      <label className="field">
        <span>Birthday (optional)</span>
        <input type="date" value={birthday} onChange={(e) => setBirthday(e.target.value)} />
      </label>
      <label className="field">
        <span>Bought for ($, optional)</span>
        <input type="number" inputMode="decimal" min="0" value={price}
          onChange={onNumericChange(setPrice)} onWheel={ignoreScrollOnNumberInput}
          onKeyDown={ignoreArrowKeysOnNumberInput} placeholder="350" />
      </label>
      <button className="primary" disabled={busy} onClick={save}>Save</button>
    </Sheet>
  )
}

// isUnnamedMember / memberLabel now live in lib/grouping, so the rule can
// be tested on its own — it turned out renaming a flock spilled every
// member of it onto Inventory, and that is not a thing a screen test would
// have caught.

/**
 * Same reasoning as Treat and Bought for: a weight belongs to one animal,
 * so it is recorded from that animal's own profile rather than a "which
 * one?" picker on Today. The Growth chart above reads this same history.
 */
function WeightForm({ asset, onDone, onClose }: {
  asset: Asset; onDone: () => void; onClose: () => void
}) {
  const [lb, setLb] = useState('')
  const [date, setDate] = useState(() => {
    const d = new Date()
    const pad = (n: number) => String(n).padStart(2, '0')
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
  })
  const n = Number(lb)

  const save = async () => {
    await createLog({
      type: 'weight',
      name: 'Weight recorded',
      timestamp: new Date(`${date}T12:00:00`),
      assets: [{ id: asset.id, role: 'subject' }],
      quantities: [{ measure: 'weight', value: n, unit: 'lb' }],
    })
    onDone()
  }
  const { run, busy, error } = useSave(save)

  return (
    <Sheet title={`Weigh ${asset.name}`} onClose={onClose}>
      <label className="field">
        <span>Weight (lb)</span>
        <input type="number" inputMode="decimal" min="0" autoFocus value={lb}
          onChange={onNumericChange(setLb)} onWheel={ignoreScrollOnNumberInput}
          onKeyDown={ignoreArrowKeysOnNumberInput} placeholder="240" />
      </label>
      <label className="field">
        <span>When</span>
        <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
      </label>
      <button className="primary" disabled={busy || !(n > 0)} onClick={run}>{busy ? "Saving…" : "Save"}</button>
      {error && <p className="error">{error}</p>}
    </Sheet>
  )
}
