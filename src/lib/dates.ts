/** The app's one date style: UK order, short month, whatever the browser's locale. */
const DAY_MONTH: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short' };

function validDate(iso: string): Date | null {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** "3 Dec 2026", or an empty string when the date can't be read. */
export function dateLabel(iso: string): string {
  return validDate(iso)?.toLocaleDateString('en-GB', { ...DAY_MONTH, year: 'numeric' }) ?? '';
}

/** Reads after "Edited": "today", "yesterday", "3 Dec", or "3 Dec 2025" from another year. */
export function dayLabel(iso: string, today = new Date()): string {
  const date = validDate(iso);
  if (!date) return '';
  const midnight = (value: Date) =>
    Date.UTC(value.getFullYear(), value.getMonth(), value.getDate());
  const days = (midnight(today) - midnight(date)) / 86_400_000;
  if (days === 0) return 'today';
  if (days === 1) return 'yesterday';
  return date.getFullYear() === today.getFullYear()
    ? date.toLocaleDateString('en-GB', DAY_MONTH)
    : dateLabel(iso);
}
