import {
  differenceInCalendarDays,
  addDays as fnsAddDays,
  formatISO,
  isSameDay,
  nextSaturday,
  parseISO,
} from "date-fns";

/**
 * ## The two date types in Tend, and why mixing them was a bug
 *
 * - `InstantISO` is a precise moment (`2026-07-26T01:00:00.000Z`). It answers
 *   "when exactly did this happen".
 * - `DateISO` is a calendar day **in the user's own timezone** (`2026-07-25`).
 *   It answers "which day is this", which is the only thing the product ever
 *   actually asks.
 *
 * These are not interchangeable. Truncating an instant with `.slice(0, 10)`
 * yields the **UTC** day, which is a different day from the user's day for a
 * large part of every 24 hours — the whole evening in the Americas, the small
 * hours in Asia. That single mistake silently broke the streak, painted
 * due-today items as overdue, and shifted chore rescheduling by a day.
 *
 * So: there is exactly one way to go from an instant to a day, and it is
 * {@link toLocalDateISO}. `.slice(0, 10)` on a timestamp and `new Date(someString)`
 * are both banned by an eslint rule (see `eslint.config.mjs`); this file is the
 * only place allowed to do the raw conversions.
 *
 * ## The clock
 *
 * Every function here that needs "now" takes it as an optional trailing
 * argument rather than reading the ambient clock in the middle of a
 * calculation. That makes timezone and DST behaviour directly testable, and it
 * is the precondition for reusing this layer in a native shell — a function
 * that reaches for the ambient clock isn't portable, it's just short.
 */

/** A calendar day in the user's local timezone, `yyyy-MM-dd`. */
export type DateISO = string;

/** A precise moment in time, full ISO 8601 (`2026-07-26T01:00:00.000Z`). */
export type InstantISO = string;

export function nowISO(): InstantISO {
  return new Date().toISOString();
}

/**
 * The single conversion from "a moment" to "which day that was, where the user
 * is". Accepts an instant, a `Date`, or an already-local `DateISO` (in which
 * case it is a no-op), so it is safe to apply defensively.
 */
export function toLocalDateISO(instant: InstantISO | Date): DateISO {
  const d = instant instanceof Date ? instant : parseISO(instant);
  return formatISO(d, { representation: "date" });
}

/**
 * The inverse: local midnight on a given day, as an instant. Used when the user
 * picks a day in a date input and we need to store a timestamp.
 */
export function localDateToInstantISO(dateISO: DateISO): InstantISO {
  return parseISO(dateISO).toISOString();
}

export function todayDateISO(now: Date = new Date()): DateISO {
  return formatISO(now, { representation: "date" });
}

export function addDaysISO(dateISO: DateISO, days: number): DateISO {
  return formatISO(fnsAddDays(parseISO(dateISO), days), {
    representation: "date",
  });
}

/** Whole calendar days elapsed since `dateISO`. Positive = in the past. */
export function daysSince(dateISO: DateISO, now: Date = new Date()): number {
  return differenceInCalendarDays(now, parseISO(dateISO));
}

export function isPastOrToday(dateISO: DateISO, now: Date = new Date()): boolean {
  return differenceInCalendarDays(parseISO(dateISO), now) <= 0;
}

export function isToday(dateISO: DateISO, now: Date = new Date()): boolean {
  return isSameDay(parseISO(dateISO), now);
}

/** Human relative label for a due/anchor date, e.g. "3 days overdue", "today", "in 5 days" */
export function relativeDueLabel(dateISO: DateISO, now: Date = new Date()): string {
  const diff = differenceInCalendarDays(parseISO(dateISO), now);
  if (diff === 0) return "today";
  if (diff === 1) return "tomorrow";
  if (diff > 1) return `in ${diff} days`;
  if (diff === -1) return "yesterday";
  return `${Math.abs(diff)} days overdue`;
}

/**
 * For relationship cadence: "3 days ago", "today", "2 weeks ago".
 * Takes an instant (that's what `lastContactAt` is) and reduces it to the
 * user's local day before comparing.
 */
export function relativeSinceLabel(
  instant: InstantISO | undefined,
  now: Date = new Date()
): string {
  if (!instant) return "never";
  const d = daysSince(toLocalDateISO(instant), now);
  if (d <= 0) return "today";
  if (d === 1) return "yesterday";
  if (d < 14) return `${d} days ago`;
  if (d < 60) return `${Math.round(d / 7)} weeks ago`;
  return `${Math.round(d / 30)} months ago`;
}

/** Calm, guilt-free phrasing for a due/anchor date — used on the Today view instead of "N days overdue". */
export function gentleDueLabel(dateISO: DateISO, now: Date = new Date()): string {
  const diff = differenceInCalendarDays(parseISO(dateISO), now);
  if (diff === 0) return "today";
  if (diff === 1) return "tomorrow";
  if (diff > 1) return `in ${diff} days`;
  return "when you can";
}

/** Days from today until the next occurrence of an annual "MM-DD" date (birthdays, etc). 0 = today. */
export function daysUntilAnnual(mmdd: string, now: Date = new Date()): number | null {
  const match = /^(\d{2})-(\d{2})$/.exec(mmdd);
  if (!match) return null;
  const [, mm, dd] = match;
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  let next = new Date(today.getFullYear(), Number(mm) - 1, Number(dd));
  if (next < today) {
    next = new Date(today.getFullYear() + 1, Number(mm) - 1, Number(dd));
  }
  return differenceInCalendarDays(next, today);
}

/** "Jun 15" from an "MM-DD" string, for display. */
export function formatAnnualDate(mmdd: string): string {
  const [mm, dd] = mmdd.split("-").map(Number);
  return new Date(2000, mm - 1, dd).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
  });
}

/** The coming Saturday — today itself if today is already Sat/Sun. Used by the "This weekend" reschedule preset. */
export function thisWeekendISO(now: Date = new Date()): DateISO {
  const day = now.getDay(); // 0 = Sun, 6 = Sat
  if (day === 6 || day === 0) return todayDateISO(now);
  return formatISO(nextSaturday(now), { representation: "date" });
}

export function formatCadence(days: number): string {
  if (days === 1) return "daily";
  if (days === 7) return "weekly";
  if (days === 14) return "every 2 weeks";
  if (days === 30) return "monthly";
  if (days === 90) return "every 3 months";
  if (days % 7 === 0) return `every ${days / 7} weeks`;
  return `every ${days} days`;
}
