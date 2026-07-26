import { describe, expect, it } from "vitest";
import { addDays } from "date-fns";
import { addDaysISO, todayDateISO, toLocalDateISO } from "./date-utils";
import { currentStreak, dueChores, nextDueDateISO, todayAgenda } from "./selectors";
import { AppEvent, Chore, Task } from "./types";

/**
 * Timezone regression suite.
 *
 * The v5 test suite had 116 passing tests and told us nothing about any of the
 * bugs these cover, because `vitest.config.ts` pinned `TZ=UTC` — the one
 * timezone in which all three broken conventions agree. `npm run test:tz`
 * reruns this file under UTC, America/Los_Angeles (−7/−8, DST),
 * Asia/Kolkata (+5:30, half-hour offset), and Pacific/Chatham (+12:45, the
 * pathological quarter-hour one).
 *
 * Every assertion below is written as an invariant that must hold in *any*
 * timezone, at *any* hour of the day. The `it.each(HOURS)` sweeps are the point:
 * the old code passed at 09:00 and failed at 19:00.
 */

/** Every hour of the day, in the *local* clock of whatever TZ the suite runs in. */
const HOURS = Array.from({ length: 24 }, (_, h) => h);

/** A local wall-clock moment, converted to the UTC instant the app actually stores. */
function localMoment(y: number, m: number, d: number, hour: number, minute = 30): Date {
  return new Date(y, m - 1, d, hour, minute);
}

function event(at: string): AppEvent {
  return { id: "e1", kind: "task-done", refId: "t1", label: "something", at };
}

function chore(lastDoneAt: string, recurrenceDays: number): Chore {
  return {
    id: "c1",
    title: "water the plants",
    recurrenceDays,
    lastDoneAt,
    createdAt: lastDoneAt,
  };
}

describe("the user's day, not UTC's day", () => {
  it.each(HOURS)("todayDateISO reflects the local calendar day at %i:30", (hour) => {
    const now = localMoment(2026, 7, 20, hour);
    expect(todayDateISO(now)).toBe("2026-07-20");
  });

  it.each(HOURS)("an instant recorded at %i:30 maps back to that local day", (hour) => {
    const now = localMoment(2026, 7, 20, hour);
    expect(toLocalDateISO(now.toISOString())).toBe("2026-07-20");
  });

  it("toLocalDateISO is a no-op on a value that is already a local day", () => {
    expect(toLocalDateISO("2026-07-20")).toBe("2026-07-20");
  });
});

describe("streak — the bug that kept it pinned at 0 west of UTC", () => {
  it.each(HOURS)("something tended at %i:30 counts toward today's streak", (hour) => {
    const now = localMoment(2026, 7, 20, hour);
    expect(currentStreak([event(now.toISOString())], now)).toBe(1);
  });

  it.each(HOURS)("three consecutive local days tended at %i:30 make a streak of 3", (hour) => {
    const now = localMoment(2026, 7, 20, hour);
    const events = [0, 1, 2].map((back) =>
      event(localMoment(2026, 7, 20 - back, hour).toISOString())
    );
    expect(currentStreak(events, now)).toBe(3);
  });

  it.each(HOURS)("two things tended on the same local day at %i:30 still count once", (hour) => {
    const now = localMoment(2026, 7, 20, hour);
    const events = [event(localMoment(2026, 7, 20, 8).toISOString()), event(now.toISOString())];
    expect(currentStreak(events, now)).toBe(1);
  });
});

describe("chore rescheduling anchors to the local day you finished it", () => {
  it.each(HOURS)("a weekly chore finished at %i:30 is next due 7 local days later", (hour) => {
    const finishedAt = localMoment(2026, 7, 20, hour).toISOString();
    expect(nextDueDateISO(chore(finishedAt, 7))).toBe("2026-07-27");
  });

  it.each(HOURS)("a daily chore finished at %i:30 is next due tomorrow", (hour) => {
    const finishedAt = localMoment(2026, 7, 20, hour).toISOString();
    expect(nextDueDateISO(chore(finishedAt, 1))).toBe("2026-07-21");
  });

  it.each(HOURS)("a chore due today at %i:30 is due, but not overdue", (hour) => {
    const finishedAt = localMoment(2026, 7, 13, hour).toISOString();
    const now = localMoment(2026, 7, 20, hour);
    const [due] = dueChores([chore(finishedAt, 7)], now);
    expect(due).toBeDefined();
    expect(due.nextDueISO).toBe("2026-07-20");
    // 0, not 1 — "due today" must never render in destructive red.
    expect(due.overdueDays).toBe(0);
  });

  it.each(HOURS)("a chore not due until tomorrow doesn't surface at %i:30", (hour) => {
    const finishedAt = localMoment(2026, 7, 14, hour).toISOString();
    const now = localMoment(2026, 7, 20, hour);
    expect(dueChores([chore(finishedAt, 7)], now)).toHaveLength(0);
  });
});

describe("tasks due today are not treated as overdue", () => {
  it.each(HOURS)("at %i:30, a task due today scores as due, not as N days overdue", (hour) => {
    const now = localMoment(2026, 7, 20, hour);
    const task: Task = {
      id: "t1",
      title: "call the vet",
      category: "call",
      context: "phone",
      effort: "quick",
      important: false,
      dueDate: todayDateISO(now),
      status: "open",
      createdAt: now.toISOString(),
    };
    const [item] = todayAgenda([], [], [task], 6, now);
    expect(item).toBeDefined();
    expect(item.kind).toBe("task");
    // WEIGHTS.taskDue exactly — no per-day-overdue bonus has been applied.
    expect(item.score).toBe(300);
  });
});

describe("DST boundaries", () => {
  // 2026-03-08 is the US spring-forward (a 23-hour local day);
  // 2026-11-01 is the fall-back (a 25-hour local day). Under a fixed-offset
  // timezone these are ordinary days, and the assertions still hold — which is
  // the point of running the same file under four zones.
  const boundaries: [string, number, number, number][] = [
    ["US spring forward", 2026, 3, 8],
    ["US fall back", 2026, 11, 1],
  ];

  it.each(boundaries)("%s: a daily chore finished the day before is due the next day", (_, y, m, d) => {
    const dayBefore = localMoment(y, m, d - 1, 20);
    const expected = addDaysISO(todayDateISO(dayBefore), 1);
    expect(nextDueDateISO(chore(dayBefore.toISOString(), 1))).toBe(expected);
  });

  it.each(boundaries)("%s: a streak survives the transition", (_, y, m, d) => {
    const now = localMoment(y, m, d, 20);
    const events = [0, 1, 2].map((back) => event(localMoment(y, m, d - back, 20).toISOString()));
    expect(currentStreak(events, now)).toBe(3);
  });

  it.each(boundaries)("%s: a weekly chore lands exactly 7 calendar days on", (_, y, m, d) => {
    const finishedAt = localMoment(y, m, d - 1, 20);
    const expected = todayDateISO(addDays(finishedAt, 7));
    expect(nextDueDateISO(chore(finishedAt.toISOString(), 7))).toBe(expected);
  });
});
