/**
 * Which births are worth a phone notification today — sent by
 * deploy/selfhost/send-notifications.ts beside the heat alerts. Pure, so
 * db/test/verify-birth-alerts.ts can pin it down.
 *
 * Two for each breeding: a week ahead (bed the farrowing pen, move her
 * up), and the day she's due. Each is sent once — the key carries the due
 * date — and a missed run sends it the next day. Dates are the farm's: the
 * sender sets the process to the farm's timezone first, as for heats.
 */
import { cameBackIntoHeat, daysUntil, dueDate, gestationFor, gestationSentence } from './husbandry.ts'
import type { HeatAlert, HeatAlertAnimal } from './heatAlerts.ts'

export const BIRTH_LEAD_DAYS = 7
/** How long after the date the "due today" alert is still worth sending, if a run was missed. */
export const BIRTH_LATE_DAYS = 2

export interface BirthAlertAnimal extends HeatAlertAnimal {
  /**
   * When her latest recorded young were born, or null: the birthday, or
   * the day they were added when no birthday was put down.
   */
  lastBorn: string | null
}

const ymd = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

/** Whether that breeding can still be carrying, as far as the records say. */
function stillExpecting(a: BirthAlertAnimal): boolean {
  if (!a.lastBred) return false
  // Back in heat a cycle after it: it didn't take.
  if (a.lastHeat && cameBackIntoHeat(a.species, a.lastHeat, a.lastBred)) return false
  // Her young are already on the farm: she came early. Only young from the
  // back half of the term can be this breeding's — chicks from an earlier
  // clutch hatching days after she's set again are not.
  const term = gestationFor(a.species)
  if (term && a.lastBorn && daysUntil(new Date(a.lastBorn), new Date(a.lastBred)) > term.days / 2) return false
  return true
}

export function birthAlerts(animals: BirthAlertAnimal[], now: Date = new Date()): HeatAlert[] {
  const out: HeatAlert[] = []
  for (const a of animals) {
    const term = gestationFor(a.species)
    if (!term || !stillExpecting(a)) continue
    const due = dueDate(a.lastBred!, a.species)
    if (!due) continue
    const days = daysUntil(due, now)
    if (days > BIRTH_LEAD_DAYS || days < -BIRTH_LATE_DAYS) continue
    const who = term.kind === 'incubation' ? `Eggs under ${a.name}` : a.name
    const are = term.kind === 'incubation' ? 'are due' : 'is due'
    const on = due.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })
    const caveat = 'A few days either side is normal.'
    const week = days > 0
    out.push({
      key: `${a.farmId}:${a.assetId}:${week ? 'birth-week' : 'birth-due'}:${ymd(due)}`,
      farmId: a.farmId,
      title: week
        ? `${who} ${are} to ${term.verb} ${days === 1 ? 'tomorrow' : `in ${days} days`}`
        : days === 0 ? `${who} ${are} to ${term.verb} today` : `${who} ${term.kind === 'incubation' ? 'were' : 'was'} due to ${term.verb} ${on}`,
      body: week ? `Around ${on}. ${gestationSentence(a.species ?? '') ?? ''} ${caveat}` : caveat,
    })
  }
  return out
}
