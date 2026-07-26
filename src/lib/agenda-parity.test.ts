import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { todayAgenda } from "./selectors";
import { Chore, Contact, Task } from "./types";

/**
 * The other half of the parity contract.
 *
 * `ios/Tend/Logic/Selectors.swift` is a hand-translation of `selectors.ts` —
 * the scoring constants were transcribed by a human, and within one commit of
 * being written the two ports had already diverged in three directions. Tests
 * on each side independently don't catch that; they'd both pass while
 * disagreeing.
 *
 * So both suites load `fixtures/agenda-cases.json` and assert the same
 * expectations against it. A scoring or ordering change on either platform
 * fails the other's build. See `fixtures/README.md` for the contract.
 */
interface AgendaCase {
  name: string;
  description: string;
  now: string;
  budget: number;
  contacts: Contact[];
  chores: Chore[];
  tasks: Task[];
  expected: { kind: string; id: string }[];
}

const fixture: { cases: AgendaCase[] } = JSON.parse(
  readFileSync(join(process.cwd(), "fixtures/agenda-cases.json"), "utf8")
);

describe("todayAgenda — shared parity fixture", () => {
  it("has cases to run", () => {
    expect(fixture.cases.length).toBeGreaterThan(0);
  });

  it.each(fixture.cases.map((c) => [c.name, c] as const))("%s", (_name, testCase) => {
    const agenda = todayAgenda(
      testCase.contacts,
      testCase.chores,
      testCase.tasks,
      testCase.budget,
      new Date(testCase.now)
    );

    expect(
      agenda.map((item) => ({ kind: item.kind, id: item.id })),
      testCase.description
    ).toEqual(testCase.expected.map((e) => ({ kind: e.kind, id: e.id })));
  });
});
