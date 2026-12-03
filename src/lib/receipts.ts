import { supabase } from './supabase'
import { applying } from '../db/client'
import {
  getFarmName, putReceiptData, receiptData, receiptsForYear, yearMoney, type ReceiptForExport,
} from '../db/queries'
import { base64ToBytes, csvField, makeZip, safeFileName } from './zip'
import { farmDate } from './farmYear'
import { getFarmTimezone } from './weather'
import { lineTotals, taxRows } from './taxYear'

/**
 * The on-demand half of receipt storage.
 *
 * A receipt's metadata syncs with everything else, so any device can list
 * what exists. The image itself is deliberately left on the server (see
 * PUSH_ONLY_TABLES in syncCore.ts) and fetched only when something actually
 * needs to show or export it — otherwise signing in on a new phone would
 * pull down every receipt the farm has ever taken.
 */

/**
 * The image bytes for one receipt, from this device if it has them and from
 * the server otherwise. Null means neither had it: the photo was taken on
 * another device and this one is offline.
 *
 * A fetched blob is cached locally inside applying(), which suppresses the
 * outbox trigger — without it, every image this device merely *looked at*
 * would queue itself to be pushed straight back to the server it came from.
 */
export async function fetchReceiptData(id: string): Promise<string | null> {
  const cached = await receiptData(id)
  if (cached) return cached
  if (!supabase || !navigator.onLine) return null

  const { data, error } = await supabase
    .from('receipt_blob').select('data').eq('receipt_id', id).maybeSingle()
  if (error || !data?.data) return null

  await applying(async () => { await putReceiptData(id, data.data as string) })
  return data.data as string
}

export interface ExportProgress {
  /** How many receipts have been resolved so far, for a progress line. */
  done: number
  total: number
}

export interface YearExport {
  filename: string
  bytes: Uint8Array
  included: number
  /** Receipts whose image couldn't be got — listed in the CSV, absent as files. */
  missing: number
}

/**
 * Assemble one tax year into a ZIP: the images, named so they sort by date,
 * plus an index.csv tying each file back to what was bought and for how much.
 *
 * Fetched one at a time rather than in parallel. A year is tens of megabytes
 * over what may be a phone connection, and forty simultaneous requests is
 * how you get a stalled export and a rate limit rather than a fast one.
 *
 * A receipt whose image cannot be retrieved is NOT silently dropped: it stays
 * in the CSV with an empty file column, so the row count still matches the
 * books and the gap is visible rather than invisible.
 */
export async function exportYear(
  year: number,
  onProgress?: (p: ExportProgress) => void,
): Promise<YearExport> {
  const rows = await receiptsForYear(year)
  const timeZone = await getFarmTimezone()
  const entries: { name: string; data: Uint8Array; modified?: Date }[] = []
  const csv: string[] = ['date,supplier,item,amount,file,note']
  const seen = new Map<string, number>()
  let missing = 0

  for (const [i, r] of rows.entries()) {
    onProgress?.({ done: i, total: rows.length })
    // The farm's date, so a receipt from New Year's Eve evening is dated
    // the 31st, matching the year it's filed under.
    const date = farmDate(r.timestamp, timeZone)
    const data = await fetchReceiptData(r.id)

    let filename = ''
    let note = ''
    if (data) {
      filename = uniqueName(seen, buildName(r, date))
      entries.push({
        name: filename,
        data: base64ToBytes(data),
        modified: new Date(r.timestamp),
      })
    } else {
      missing++
      note = 'image not available on this device'
    }

    csv.push([
      csvField(date), csvField(r.supplier), csvField(r.purchase_name),
      csvField(r.amount), csvField(filename), csvField(note),
    ].join(','))
  }
  onProgress?.({ done: rows.length, total: rows.length })

  // A leading BOM so Excel opens the file as UTF-8 rather than the local
  // code page — without it a supplier named "Café" arrives as "CafÃ©" in the
  // one program most likely to open this.
  entries.unshift({
    name: 'index.csv',
    data: new TextEncoder().encode('﻿' + csv.join('\r\n') + '\r\n'),
  })

  return {
    filename: `${await farmSlug()}-receipts-${year}.zip`,
    bytes: makeZip(entries),
    included: entries.length - 1,
    missing,
  }
}

/**
 * A year's money for taxes, in one ZIP for whoever does the return:
 *
 *   money-in-and-out-<year>.csv  every purchase and sale, receipt or not,
 *                                with its suggested Schedule F line
 *   totals-by-schedule-f-<year>.csv  those added up by line
 *   read-me.txt                  what the columns mean, and that the lines
 *                                are suggestions to confirm
 *
 * The receipt images stay in their own export (exportYear): this is the
 * list a preparer works from; that is the paper behind it.
 */
export async function exportTaxYear(year: number): Promise<{ filename: string; bytes: Uint8Array; rows: number }> {
  const timeZone = await getFarmTimezone()
  const rows = taxRows(await yearMoney(year), (t) => farmDate(t, timeZone))
  const money = (n: number) => n.toFixed(2)
  const csv = (lines: string[][]) =>
    new TextEncoder().encode('\ufeff' + lines.map((l) => l.map(csvField).join(',')).join('\r\n') + '\r\n')

  const ledger = [
    ['Date', 'In or out', 'Amount', 'What', 'Kind', 'Schedule F (suggested)', 'Store or buyer', 'Project', 'Receipt photo', 'Notes'],
    ...rows.map((r) => [r.date, r.direction, money(r.amount), r.what, r.kind, r.line, r.party, r.project, r.receipt, r.notes]),
  ]
  const totals = lineTotals(rows)
  const sum = (d: 'In' | 'Out') => rows.filter((r) => r.direction === d).reduce((t, r) => t + r.amount, 0)
  const summary = [
    ['In or out', 'Schedule F (suggested)', 'Total', 'Entries'],
    ...totals.map((t) => [t.direction, t.line, money(t.total), String(t.count)]),
    [],
    ['In', 'All money in', money(sum('In')), String(rows.filter((r) => r.direction === 'In').length)],
    ['Out', 'All money out', money(sum('Out')), String(rows.filter((r) => r.direction === 'Out').length)],
    ['', 'Net', money(sum('In') - sum('Out')), ''],
  ]
  const readMe = [
    `Farm money for ${year}, from Farm Hand Manager.`,
    '',
    `money-in-and-out-${year}.csv — every purchase and sale recorded in ${year}, one per row,`,
    'whether or not a receipt was photographed. Opens in Excel, Numbers or Google Sheets.',
    `totals-by-schedule-f-${year}.csv — the same, added up by Schedule F line.`,
    '',
    'Schedule F (suggested): the line of IRS Schedule F (Profit or Loss From Farming) that',
    'each entry usually goes on, worked out from its kind. These are suggestions to confirm,',
    'not tax advice. Entries marked "ask your preparer" depend on things the app can\'t know:',
    'whether an animal was bought to resell or to keep for breeding, whether building supplies',
    'repaired something or built something new, and whether equipment is depreciated.',
    '',
    'Receipt photo: Yes means a photo is attached in the app. The images themselves are in',
    `the separate "Export ${year} for taxes" receipts ZIP under Analytics > Receipts.`,
    '',
    'Dates are the farm\'s own date, so a sale late on December 31st is in this year.',
  ].join('\r\n')

  const slug = await farmSlug()
  return {
    filename: `${slug}-taxes-${year}.zip`,
    rows: rows.length,
    bytes: makeZip([
      { name: `money-in-and-out-${year}.csv`, data: csv(ledger) },
      { name: `totals-by-schedule-f-${year}.csv`, data: csv(summary) },
      { name: 'read-me.txt', data: new TextEncoder().encode(readMe + '\r\n') },
    ]),
  }
}

/**
 * The farm's own name, made safe for a filename — this archive gets saved
 * into a downloads folder and emailed to a bookkeeper who may be doing the
 * books for several farms, so "Johannemann Homestead-receipts-2026.zip"
 * tells them whose it is where "farmhand-receipts-2026.zip" only says which
 * app produced it.
 *
 * Capitalisation is kept as the owner typed it. The fallback matters: a farm
 * named something that folds away entirely (only punctuation, or a script
 * safeFileName strips) would otherwise produce "-receipts-2026.zip".
 */
async function farmSlug(): Promise<string> {
  try {
    return safeFileName(await getFarmName(), 'farmhand')
  } catch {
    return 'farmhand'
  }
}

/** `2026-04-12_Co-op_340.00.jpg` — date first, so a plain sort is chronological. */
function buildName(r: ReceiptForExport, date: string): string {
  const parts = [date]
  if (r.supplier) parts.push(r.supplier)
  else if (r.purchase_name) parts.push(r.purchase_name)
  if (r.amount != null) parts.push(Number(r.amount).toFixed(2))
  const ext = r.mime === 'image/png' ? 'png' : 'jpg'
  return `${safeFileName(parts.join('_'))}.${ext}`
}

/**
 * Two feed purchases from the same supplier on the same day for the same
 * amount produce identical names, and a ZIP with two identical entries
 * extracts as one file silently overwriting the other — losing a receipt
 * from a tax export without saying so.
 */
function uniqueName(seen: Map<string, number>, name: string): string {
  const n = seen.get(name) ?? 0
  seen.set(name, n + 1)
  if (n === 0) return name
  const dot = name.lastIndexOf('.')
  return `${name.slice(0, dot)}-${n + 1}${name.slice(dot)}`
}

/**
 * Hand the finished archive to the browser. Revoking on a timeout rather
 * than immediately: Safari in particular navigates to the blob URL
 * asynchronously, and revoking in the same tick cancels the download it was
 * about to start.
 */
export function downloadZip(name: string, bytes: Uint8Array): void {
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: 'application/zip' }))
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}
