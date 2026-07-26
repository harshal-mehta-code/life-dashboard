# fixtures/

Checked-in test data shared between the web app and the iOS port, so the two independent
implementations of the same domain logic can be checked against one identical set of cases
instead of two hand-maintained (and inevitably drifting) ones.

## agenda-cases.json

Parity fixture for `todayAgenda`:

- web: `src/lib/selectors.ts` (`todayAgenda`)
- iOS: `ios/Tend/Logic/Selectors.swift` (`Selectors.todayAgenda`)

### Shape

```jsonc
{
  "cases": [
    {
      "name": "...",              // unique, stable id for the case
      "description": "...",       // what the case is asserting and why
      "now": "2026-07-20T12:00:00.000Z", // fixed instant to treat as "now" for this case
      "budget": 10,                // todayBudget passed to todayAgenda
      "contacts": [ /* Contact objects, same field names as src/lib/types.ts::Contact */ ],
      "chores":   [ /* Chore objects,   same field names as src/lib/types.ts::Chore */ ],
      "tasks":    [ /* Task objects,    same field names as src/lib/types.ts::Task
                        (called TaskItem on the iOS side, same fields) */ ],
      "expected": [
        { "kind": "task" | "chore" | "contact", "id": "..." }
        // ...in the exact order todayAgenda should return them, already capped to `budget`.
      ]
    }
  ]
}
```

All date-only fields (`dueDate`, `snoozedUntil`, `birthday`) use the app's native format
(`yyyy-MM-dd` or, for `birthday`, `MM-DD`). All datetime fields (`now`, `createdAt`,
`lastContactAt`, `lastDoneAt`) are pinned at `T12:00:00.000Z` (noon UTC) specifically to avoid
calendar-day boundary flakiness on machines running in non-UTC timezones with a realistic offset
(this does not protect against extreme offsets like UTC+13/+14 — none of our CI or dev machines
use those).

### Contract

- Both implementations MUST read this file directly (not a copy/transcription) when possible.
- Expected values were derived by hand from `src/lib/selectors.ts`, tracing each case's
  scoring/filtering step by step — not by running either implementation and recording its
  output. If a case's expected value and an implementation's actual output disagree, don't
  assume the fixture is right; re-derive it from `selectors.ts` before "fixing" the code.
- If you change scoring/filtering behavior in `selectors.ts`, update this file in the same PR
  and port the change to `Selectors.swift`, or explicitly note the intentional divergence.

### Current consumers

- iOS: `ios/TendTests/SelectorsTests.swift` loads this file via a bundled test resource and
  asserts `Selectors.todayAgenda(...)` matches `expected` for every case.
- Web: `src/lib/agenda-parity.test.ts` loads this file and asserts `todayAgenda(...)` matches
  `expected` for every case. It runs under `npm test` and, because it lives in `src/lib/`, also
  under `npm run test:tz` — so every case is additionally verified in UTC, `America/Los_Angeles`,
  `Asia/Kolkata` and `Pacific/Chatham`. That covers the UTC+12:45 gap noted above: the cases are
  confirmed to be timezone-independent rather than merely assumed to be.

`src/lib/selectors.test.ts` keeps its own hand-written cases as well — they cover intent the
fixture doesn't (exclusion rules, deduplication) and are cheaper to read. The fixture is the
cross-platform contract; that file is the local one.
