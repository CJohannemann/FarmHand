// Phone notifications, run once a day by notify.sh: "Daisy may come into
// heat around Sat, Nov 21", a week ahead, to everyone on her farm who
// turned alerts on (Settings > Phone alerts). Each expected heat is sent
// once — see src/lib/heatAlerts.ts, which decides what is due and is the
// same heat arithmetic the app shows, imported rather than copied. And
// "Daisy is due to farrow in 7 days", a week ahead and on the day
// (src/lib/birthAlerts.ts).
//
// Database access is PropertyManagement's pattern: docker compose exec
// psql as postgres (which reads across farms, deliberately past the
// row-level security the app is held to), values passed as -v variables
// and referenced as :'name', never put into the SQL string.
//
//   node --experimental-strip-types send-notifications.ts
//   node --experimental-strip-types send-notifications.ts --dry-run   # say what would go, send nothing
//   node --experimental-strip-types send-notifications.ts --test      # one message to your own farm's phones, now

import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import webpush from 'web-push'
import { birthAlerts, type BirthAlertAnimal } from '../../src/lib/birthAlerts.ts'
import { heatAlerts } from '../../src/lib/heatAlerts.ts'

const HERE = dirname(fileURLToPath(import.meta.url))
const DRY = process.argv.includes('--dry-run')
const TEST = process.argv.includes('--test')

function loadEnv(path: string): Record<string, string> {
  const env: Record<string, string> = {}
  for (const line of readFileSync(path, 'utf8').split('\n')) {
    const m = line.match(/^([A-Z_][A-Z0-9_]*)=(.*)$/)
    if (m) env[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2')
  }
  return env
}

function psql(sql: string, vars: Record<string, string> = {}): string {
  const args = ['compose', 'exec', '-T', 'db', 'psql', '-U', 'postgres', '-d', 'postgres', '-qtAX', '-v', 'ON_ERROR_STOP=1']
  for (const [key, value] of Object.entries(vars)) args.push('-v', `${key}=${value}`)
  return execFileSync('docker', args, { cwd: HERE, input: sql, encoding: 'utf8' })
}

interface Phone { id: string; endpoint: string; p256dh: string; auth: string }

/** Sends one message to these phones, and drops any that are gone. */
async function sendTo(
  phones: Phone[], message: { title: string; body: string; tag: string },
): Promise<{ delivered: number; gone: number; failed: number }> {
  const payload = JSON.stringify({ ...message, link: '/' })
  const out = { delivered: 0, gone: 0, failed: 0 }
  for (const sub of phones) {
    try {
      await webpush.sendNotification(
        { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
        payload, { TTL: 60 * 60 * 24 },
      )
      out.delivered++
    } catch (err) {
      const { statusCode: status, body } = err as { statusCode?: number; body?: string }
      // 404/410: the push service says this phone's subscription is gone
      // (alerts turned off, app removed from the home screen). Anything
      // else is left alone, so one bad day doesn't unsubscribe anyone.
      if (status === 404 || status === 410) {
        psql(`delete from push_subscription where id = :'id';`, { id: sub.id })
        out.gone++
      } else {
        out.failed++
        console.error(`push to subscription ${sub.id} failed: ${status ? `${status} ${body ?? ''}`.trim() : (err as Error).message}`)
      }
    }
  }
  return out
}

const env = loadEnv(join(HERE, '.env'))
if (TEST || !DRY) {
  if (!env.VAPID_PUBLIC_KEY || !env.VAPID_PRIVATE_KEY) {
    console.error('No notification keys in deploy/selfhost/.env yet — run: node generate-vapid-keys.mjs')
    process.exit(1)
  }
  // Push services (Apple's, Google's) want a contact for whoever runs the
  // server sending to them, in case something goes wrong. Not who the
  // alerts go to. It's the account email of the person who set FarmHand
  // up — the first farm owner — unless VAPID_SUBJECT says otherwise.
  const owner = psql(`
    select u.email from farm_member fm join auth.users u on u.id = fm.user_id
     where fm.role = 'owner' and u.email is not null
     order by fm.created_at limit 1;`).trim()
  const subject = env.VAPID_SUBJECT || (owner ? `mailto:${owner}` : '')
  if (!subject) {
    console.error('No farm owner with an email to give push services as a contact — set VAPID_SUBJECT=mailto:… in deploy/selfhost/.env.')
    process.exit(1)
  }
  webpush.setVapidDetails(subject, env.VAPID_PUBLIC_KEY, env.VAPID_PRIVATE_KEY)
}

// --test: proves the whole way to a phone, without waiting for an animal to
// be due. Only the phones on the server owner's own farm (the first farm
// owner, as above) — other farms on this server don't want it. Not noted in
// push_sent, so it can be run again and never stands in for a real alert.
if (TEST) {
  const phones: Phone[] = JSON.parse(psql(`
    select coalesce(jsonb_agg(jsonb_build_object('id', ps.id, 'endpoint', ps.endpoint, 'p256dh', ps.p256dh, 'auth', ps.auth)), '[]')
      from push_subscription ps
      join farm_member fm on fm.user_id = ps.user_id
     where fm.farm_id = (select farm_id from farm_member where role = 'owner' order by created_at limit 1);`).trim())
  if (phones.length === 0) {
    console.log('No phone on your farm has alerts turned on. In FarmHand on the phone: Settings > Phone alerts > Turn on alerts.')
    process.exit(1)
  }
  const { delivered, gone, failed } = await sendTo(phones, {
    title: 'FarmHand alerts are working',
    body: 'This is a test. Heats and births coming up will arrive like this.',
    tag: `test:${Date.now()}`,
  })
  if (delivered) console.log(`Test sent to ${delivered} phone${delivered === 1 ? '' : 's'}. It should show up within a minute.`)
  if (gone) console.log(`${gone} phone${gone === 1 ? ' is' : 's are'} no longer signed up and ${gone === 1 ? 'was' : 'were'} removed. Turn alerts on again there: Settings > Phone alerts.`)
  if (failed) console.log(`${failed} failed; the reason is above. If it mentions the VAPID key or credentials, turn alerts off and on again on that phone.`)
  process.exit(delivered > 0 && failed === 0 ? 0 : 1)
}

// Every animal with a heat or a breeding on record, on a farm where
// somebody has a phone to send to: her last of each, when her latest
// recorded young were born, and her farm's timezone.
interface Row extends BirthAlertAnimal { timezone: string | null }
const animals: Row[] = JSON.parse(psql(`
  select coalesce(jsonb_agg(r), '[]') from (
    select a.farm_id as "farmId", f.timezone, a.id as "assetId", a.name,
           a.attributes->>'species' as species,
           a.attributes->>'heatStopped' as "heatStopped",
           max(case when l.type = 'heat' then l.timestamp end) as "lastHeat",
           max(case when l.type = 'breeding' then l.timestamp end) as "lastBred",
           -- Birthday is optional when young are added; without one, the day
           -- they were added is the best there is.
           (select max(coalesce(
                     (select max(b.timestamp) from log_asset kb
                        join log b on b.id = kb.log_id and b.type = 'birth' and b.deleted_at is null
                       where kb.asset_id = k.id and kb.role = 'subject'),
                     k.created_at))
              from asset k
             where k.farm_id = a.farm_id and k.deleted_at is null
               and k.attributes->>'damId' = a.id::text) as "lastBorn"
      from asset a
      join farm f on f.id = a.farm_id
      join log_asset la on la.asset_id = a.id and la.role = 'subject'
      join log l on l.id = la.log_id and l.type in ('heat', 'breeding')
           and l.status = 'done' and l.deleted_at is null
     where a.type = 'animal' and a.status = 'active' and a.deleted_at is null
       ${DRY ? '' : `and exists (select 1 from farm_member fm join push_subscription ps on ps.user_id = fm.user_id
                                  where fm.farm_id = a.farm_id)`}
     group by a.farm_id, f.timezone, a.id, a.name, a.attributes
  ) r;`).trim())

// Worked out farm by farm in that farm's own timezone: "in 7 days" counts
// from the farm's today, not the server's.
const byZone = new Map<string, Row[]>()
for (const a of animals) {
  const tz = a.timezone || 'UTC'
  byZone.set(tz, [...(byZone.get(tz) ?? []), a])
}
const due = [...byZone].flatMap(([tz, rows]) => {
  process.env.TZ = tz
  return [...heatAlerts(rows), ...birthAlerts(rows)]
})
if (due.length === 0) process.exit(0)

let pushed = 0
for (const alert of due) {
  const already = psql(`select 1 from push_sent where key = :'key';`, { key: alert.key }).trim()
  if (already) continue
  if (DRY) {
    console.log(`would send: ${alert.title} — ${alert.body}`)
    continue
  }
  const subs: Phone[] = JSON.parse(psql(`
    select coalesce(jsonb_agg(jsonb_build_object('id', ps.id, 'endpoint', ps.endpoint, 'p256dh', ps.p256dh, 'auth', ps.auth)), '[]')
      from push_subscription ps
      join farm_member fm on fm.user_id = ps.user_id
     where fm.farm_id = :'farm';`, { farm: alert.farmId }).trim())
  const { delivered } = await sendTo(subs, { title: alert.title, body: alert.body, tag: alert.key })
  // Only marked sent once a phone has it: a farm whose only phone failed
  // today gets it tomorrow instead of never.
  if (delivered > 0) {
    psql(`insert into push_sent (key) values (:'key') on conflict do nothing;`, { key: alert.key })
    pushed += delivered
  }
}
if (pushed > 0) console.log(`sent ${pushed} notification(s)`)
