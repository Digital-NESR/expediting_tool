/* The dashboard's own formatters. Pure, no JSX, no React: that is what lets them be unit
   tested, which they could not be while they sat inside a 2,300-line component file.

   Deliberately NOT the shared ones in '@/lib/format': those round currency to whole dollars
   for the analytics surfaces, and this screen has always shown cents on a PO line. formatMatId
   also differs, returning a styled node with an 'N/A' fallback rather than a plain string.
   Unifying them would change what buyers see, so the two stay apart on purpose. */

import { shortDate, shortDateTime } from '@/lib/format';

export function formatDate(raw: string | null | undefined): string {
  if (!raw) return '—';
  const d = new Date(raw);
  if (isNaN(d.getTime())) return String(raw);
  return shortDate(d);
}

/** A timestamp with the time on it: "05 Oct 2026, 06:04". For when SAP data last landed, where
 *  the date alone would not tell a buyer whether this morning's load has run. */
export function formatDateTime(raw: string | null | undefined): string {
  if (!raw) return '—';
  const d = new Date(raw);
  if (isNaN(d.getTime())) return String(raw);
  return shortDateTime(d);
}

export function formatCurrency(raw: number | string | null | undefined): string {
  const n = Number(raw);
  if (raw === null || raw === undefined || raw === '' || isNaN(n)) return '—';
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(n);
}

/**
 * The same amount, short enough for a phone: "$118.4M".
 *
 * The KPI cards are two to a row under 640px, which leaves about 106px of usable width, and
 * `formatCurrency` shows cents -- so a real total renders as "$118,409,052.18" and needs
 * roughly 240px. It overflowed its card and clipped into the neighbour. No font size that
 * still reads as a KPI closes a gap that wide, so the number itself has to get shorter.
 *
 * One decimal, which keeps the figure meaningful (118.4M, not 118M) while staying under eight
 * characters. Below a thousand there is nothing to abbreviate and Intl leaves it alone, so a
 * small country's total still reads exactly.
 *
 * This is a DISPLAY form for narrow screens only; the card shows the full value from 640px up,
 * the table below it is unrounded, and the Excel export carries the exact figure. Nothing
 * downstream reads this string.
 */
export function formatCurrencyCompact(raw: number | string | null | undefined): string {
  const n = Number(raw);
  if (raw === null || raw === undefined || raw === '' || isNaN(n)) return '\u2014';
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    notation: 'compact',
    /* minimum 0 is doing real work: compact notation otherwise pads to the maximum, and a
       country whose total is under a thousand rendered as "$950.0", which reads as a
       truncation rather than as the exact figure it is. */
    minimumFractionDigits: 0,
    maximumFractionDigits: 1,
  }).format(n);
}

/**
 * Whole calendar days from today to the date: 0 is today, -1 yesterday, 1 tomorrow. Returns 0
 * for a missing or unreadable date; `deliveryStatus` checks for that before using it.
 *
 * Calendar days, not elapsed time. It used to be `ceil((date - now) / 1 day)`, which made the
 * answer depend on the time of day: a line due today was 0 from 04:00 (UTC midnight, in the Gulf)
 * but 1 before it. The delivery date is a plain date in SAP, so the date part is read as it
 * stands (the API sends `YYYY-MM-DD...`) and compared with today's local date.
 */
export function daysDiff(raw: string | null | undefined): number {
  const due = calendarDay(raw);
  if (due === null) return 0;
  const now = new Date();
  return Math.round((due - Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())) / 86_400_000);
}

function calendarDay(raw: string | null | undefined): number | null {
  if (!raw) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(raw);
  if (m) return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  const d = new Date(raw);
  return isNaN(d.getTime()) ? null : Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
}

export type DeliveryStatus = 'Past Due' | 'Due Soon' | 'On Track';

/**
 * The one rule for a line's delivery status, used by the KPI cards, the status tiles and filter,
 * the row badges and the PO roll-up.
 *
 * Matches the Open PO | Past Due Analysis report in Power BI (user decision, 30 Nov 2026): a line
 * is Past Due on its delivery date, not the day after. It used to be the day after, which put the
 * 90 UAE lines due that day in Due Soon and made UAE read 487 past due against Power BI's 577.
 * Power BI's "Due In" is Due Soon + On Track here; Due Soon is the next 7 days.
 *
 * A line with no delivery date is On Track: there is no date it can be late against.
 */
export function deliveryStatus(raw: string | null | undefined): DeliveryStatus {
  if (calendarDay(raw) === null) return 'On Track';
  const diff = daysDiff(raw);
  return diff <= 0 ? 'Past Due' : diff <= 7 ? 'Due Soon' : 'On Track';
}

export function compareValues(a: string, b: string): number {
  const na = Number(a);
  const nb = Number(b);
  if (!isNaN(na) && !isNaN(nb)) return na - nb;
  const da = new Date(a).getTime();
  const db = new Date(b).getTime();
  if (!isNaN(da) && !isNaN(db)) return da - db;
  return a.localeCompare(b);
}
