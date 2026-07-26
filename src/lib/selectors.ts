import { AppEvent, Chore, Contact, Task } from "./types";
import {
  addDaysISO,
  DateISO,
  daysSince,
  daysUntilAnnual,
  isPastOrToday,
  todayDateISO,
  toLocalDateISO,
} from "./date-utils";

/**
 * Every selector here takes `now` as an optional trailing argument instead of
 * reading the ambient clock. Two reasons: timezone and DST behaviour becomes
 * directly testable, and the layer stays portable to a native shell. Callers in
 * the app can keep omitting it.
 */

export interface ContactNudge {
  contact: Contact;
  overdueDays: number; // positive = overdue, 0 = due today, negative = not due yet
}

export function contactNudges(contacts: Contact[], now: Date = new Date()): ContactNudge[] {
  return contacts
    .filter((c) => !c.archived)
    .map((contact) => {
      const anchor = toLocalDateISO(contact.lastContactAt ?? contact.createdAt);
      const since = daysSince(anchor, now);
      return { contact, overdueDays: since - contact.cadenceDays };
    })
    .filter((n) => n.overdueDays >= 0)
    .sort((a, b) => b.overdueDays - a.overdueDays);
}

export interface DueChore {
  chore: Chore;
  nextDueISO: DateISO;
  overdueDays: number;
}

/**
 * Chores are anchored to the day you last *finished* them, in your own
 * timezone — not to the UTC day the timestamp happened to land on.
 */
export function nextDueDateISO(chore: Chore): DateISO {
  const anchor = toLocalDateISO(chore.lastDoneAt ?? chore.createdAt);
  return addDaysISO(anchor, chore.recurrenceDays);
}

export function dueChores(chores: Chore[], now: Date = new Date()): DueChore[] {
  return chores
    .filter((c) => !c.archived)
    .map((chore) => {
      const nextDue = nextDueDateISO(chore);
      return {
        chore,
        nextDueISO: nextDue,
        overdueDays: daysSince(nextDue, now),
      };
    })
    .filter((d) => isPastOrToday(d.nextDueISO, now))
    .sort((a, b) => b.overdueDays - a.overdueDays);
}

/** Chores that aren't due yet but come due within `withinDays`. Pass `Infinity` for all of them. */
export function upcomingChores(
  chores: Chore[],
  withinDays = 7,
  now: Date = new Date()
): DueChore[] {
  const dueIds = new Set(dueChores(chores, now).map((d) => d.chore.id));
  return chores
    .filter((c) => !c.archived && !dueIds.has(c.id))
    .map((chore) => {
      const nextDue = nextDueDateISO(chore);
      return { chore, nextDueISO: nextDue, overdueDays: daysSince(nextDue, now) };
    })
    .filter((d) => {
      const daysUntilDue = -d.overdueDays;
      return daysUntilDue >= 0 && daysUntilDue <= withinDays;
    })
    .sort((a, b) => b.overdueDays - a.overdueDays);
}

export interface UpcomingBirthday {
  contact: Contact;
  daysUntil: number;
}

/** Contacts with a birthday within `leadDays`, soonest first. */
export function upcomingBirthdays(
  contacts: Contact[],
  leadDays = 7,
  now: Date = new Date()
): UpcomingBirthday[] {
  return contacts
    .filter((c) => !c.archived && c.birthday)
    .map((contact) => ({ contact, daysUntil: daysUntilAnnual(contact.birthday!, now) }))
    .filter((b): b is UpcomingBirthday => b.daysUntil !== null && b.daysUntil <= leadDays)
    .sort((a, b) => a.daysUntil - b.daysUntil);
}

/**
 * The priority weights behind Today's single stream, named so they can be
 * argued with and tuned. The *ordering intent* they encode — and what
 * `selectors.test.ts` actually asserts, rather than the raw numbers:
 *
 *   an overdue task  >  a birthday this week  >  someone overdue to hear from
 *   >  a due chore  >  a task due in a day or two  >  an important undated task
 *   >  an undated task, which drifts up slowly with age
 *
 * Change the numbers freely; the tests defend the ordering, not the arithmetic.
 */
export const WEIGHTS = {
  /** Anything with a due date that has arrived is the loudest thing in the app. */
  taskDue: 300,
  taskDuePerDayOverdue: 5,
  /** A due date one or two days out earns a quiet mention, not a shout. */
  taskDueSoon: 120,
  taskDueSoonPerDayCloser: 10,
  /** Starred, no date — steady but never urgent. */
  taskImportant: 100,
  /** Undated and unstarred: nearly silent, drifting up as it ages so nothing rots forever. */
  taskIdle: 10,
  taskIdlePerDayOfAge: 0.2,
  /** A birthday is time-boxed in a way a chore isn't — you can't do it late. */
  birthday: 250,
  birthdayPerDayCloser: 10,
  /** People before chores: the relationship is the thing generic task apps drop. */
  contactCadence: 150,
  chore: 140,
  /** Past this many days, "more overdue" stops meaning "more urgent". */
  overdueCap: 60,
  taskAgeCap: 30,
} as const;

export type AgendaItem =
  | {
      kind: "contact";
      id: string;
      contact: Contact;
      score: number;
      reason?: "birthday";
      daysUntil?: number;
    }
  | { kind: "chore"; id: string; chore: Chore; score: number }
  | { kind: "task"; id: string; task: Task; score: number };

/**
 * One calm, globally-capped stream for the Today view — merges people nudges,
 * due chores, and tasks into a single prioritized list instead of three
 * separately-uncapped sections. Higher score = surfaces first.
 */
export function todayAgenda(
  contacts: Contact[],
  chores: Chore[],
  tasks: Task[],
  budget: number,
  now: Date = new Date()
): AgendaItem[] {
  const today = todayDateISO(now);

  const cadenceItems: AgendaItem[] = contactNudges(contacts, now)
    .filter((n) => !(n.contact.snoozedUntil && n.contact.snoozedUntil > today))
    .map((n) => ({
      kind: "contact" as const,
      id: n.contact.id,
      contact: n.contact,
      score: WEIGHTS.contactCadence + Math.min(n.overdueDays, WEIGHTS.overdueCap),
    }));

  const cadenceIds = new Set(cadenceItems.map((n) => n.id));
  const birthdayItems: AgendaItem[] = upcomingBirthdays(contacts, 7, now)
    .filter(
      (b) =>
        !cadenceIds.has(b.contact.id) &&
        !(b.contact.snoozedUntil && b.contact.snoozedUntil > today)
    )
    .map((b) => ({
      kind: "contact" as const,
      id: b.contact.id,
      contact: b.contact,
      reason: "birthday" as const,
      daysUntil: b.daysUntil,
      score: WEIGHTS.birthday + (7 - b.daysUntil) * WEIGHTS.birthdayPerDayCloser,
    }));

  const contactItems: AgendaItem[] = [...cadenceItems, ...birthdayItems];

  const choreItems: AgendaItem[] = dueChores(chores, now)
    .filter((d) => !(d.chore.snoozedUntil && d.chore.snoozedUntil > today))
    .map((d) => ({
      kind: "chore" as const,
      id: d.chore.id,
      chore: d.chore,
      score: WEIGHTS.chore + Math.min(d.overdueDays, WEIGHTS.overdueCap),
    }));

  const openTasks = tasks.filter(
    (t) =>
      t.status === "open" &&
      t.category !== "someday" &&
      !(t.snoozedUntil && t.snoozedUntil > today)
  );

  const taskItems: AgendaItem[] = openTasks
    .map((t): AgendaItem | null => {
      let score: number | null;
      if (t.dueDate && t.dueDate <= today) {
        const overdueDays = daysSince(t.dueDate, now);
        score =
          WEIGHTS.taskDue +
          Math.min(overdueDays, WEIGHTS.overdueCap) * WEIGHTS.taskDuePerDayOverdue;
      } else if (t.dueDate) {
        // Due later than today: only worth surfacing as it gets close, or if flagged important.
        // Otherwise a far-future due date shouldn't clutter Today just because it was quick-added.
        const daysUntilDue = -daysSince(t.dueDate, now);
        if (daysUntilDue <= 2) {
          score = WEIGHTS.taskDueSoon + (3 - daysUntilDue) * WEIGHTS.taskDueSoonPerDayCloser;
        } else if (t.important) {
          score = WEIGHTS.taskImportant;
        } else {
          score = null;
        }
      } else if (t.important) {
        score = WEIGHTS.taskImportant;
      } else {
        const ageDays = daysSince(toLocalDateISO(t.createdAt), now);
        score =
          WEIGHTS.taskIdle +
          Math.min(ageDays, WEIGHTS.taskAgeCap) * WEIGHTS.taskIdlePerDayOfAge;
      }
      return score === null ? null : { kind: "task" as const, id: t.id, task: t, score };
    })
    .filter((item): item is AgendaItem => item !== null);

  return [...contactItems, ...choreItems, ...taskItems]
    .sort((a, b) => b.score - a.score)
    .slice(0, budget);
}

const effortMinutes: Record<Task["effort"], number> = { quick: 5, medium: 15, deep: 40 };

/** Rough total minutes for the agenda shown — bounds the day into a finishable commitment. */
export function estimateAgendaMinutes(agenda: AgendaItem[]): number {
  return agenda.reduce((sum, item) => {
    if (item.kind === "task") return sum + effortMinutes[item.task.effort];
    if (item.kind === "chore") return sum + 10;
    return sum + 5; // contact
  }, 0);
}

/**
 * Consecutive days (ending today or yesterday) with at least one tended event.
 *
 * `event.at` is an instant; the day it belongs to is the user's local day, not
 * the UTC one. Getting this wrong meant the streak almost never left 0 for
 * anyone who tends things after dinner west of UTC.
 */
export function currentStreak(events: AppEvent[], now: Date = new Date()): number {
  if (events.length === 0) return 0;
  const days = new Set(events.map((e) => toLocalDateISO(e.at)));
  let streak = 0;
  let cursor = todayDateISO(now);
  if (!days.has(cursor)) {
    const yesterday = addDaysISO(cursor, -1);
    if (!days.has(yesterday)) return 0;
    cursor = yesterday;
  }
  while (days.has(cursor)) {
    streak++;
    cursor = addDaysISO(cursor, -1);
  }
  return streak;
}
