/**
 * When it happened, on a form that records money: a purchase from 12/28
 * entered on 1/4 belongs to last year, and the tax export files it by
 * this date (lib/farmYear.ts). Starts on today; never later than today.
 */
export const todayKey = () => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/**
 * The timestamp to save: none (now) when it's today, so a record entered
 * as it happens keeps its time of day; noon on the day otherwise, so the
 * day holds whatever the timezone.
 */
export const dateToSave = (key: string): Date | undefined =>
  !key || key === todayKey() ? undefined : new Date(`${key}T12:00:00`)

export function DateField({ value, onChange, label = 'Date' }: {
  value: string
  onChange: (v: string) => void
  label?: string
}) {
  return (
    <label className="field">
      <span>{label}</span>
      <input type="date" value={value} max={todayKey()}
        onChange={(e) => onChange(e.target.value || todayKey())} />
      {value.slice(0, 4) !== todayKey().slice(0, 4) && (
        <small className="hint">This goes in {value.slice(0, 4)}, not {todayKey().slice(0, 4)}.</small>
      )}
    </label>
  )
}
