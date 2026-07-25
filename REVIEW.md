# Tend — engineering & product review

**Date:** 2026-07-25
**Reviewed at commit:** `a7879a2`
**Scope:** whole repo — web app (`src/`), iOS port (`ios/`), tests, CI, docs.

I read README and IDEAS first, then the code. Everything in the "Verified bugs"
section below was reproduced, not inferred — the repro is included so you can
confirm each one yourself in under a minute. Opinions are labelled as opinions.

The brief was to be blunt, so: this is a genuinely well-made v5 with a clear
point of view, sitting on a date layer that is quietly broken for anyone not in
UTC, and it just grew a second full implementation of itself in Swift that has
no tests. Those two things are the whole review. Everything else is detail.

---

## Verdict

**What Tend has that most side projects never get:** a real thesis. "People
aren't tasks, chores anchor to completion, Today is one capped stream" is a
product opinion, and the code actually implements it rather than gesturing at
it. The v2→v5 changelog reads like someone repeatedly removing things, which is
the hard direction. `todayAgenda()` is a single readable function that does the
central job. The test suite is honest (fixed clock, real user-event interaction,
tests that caught a real bug during the v5 refactor). That's a better starting
position than "add a database."

**What stops it being production grade:**

1. **The date layer is wrong outside UTC.** Three incompatible conventions for
   "what day is it" coexist. The streak silently stops working for evening users
   in the Americas; today's tasks and chores render as red overdue. Verified
   below. This is the single most important thing in this document.
2. **Every page ships build-time demo data in its HTML.** `Uncle Raj` and
   `Clean the windows` are literally in the deployed `.html`. So is a frozen
   greeting and a frozen date.
3. **There is no service worker,** so the README's "works fully offline" is not
   true today.
4. **A single bad import permanently bricks the app** with no in-app recovery.
5. **The iOS port duplicates ~2,900 lines of hand-translated domain logic with
   zero tests and no CI**, and the two apps have *already* diverged in three
   directions within one commit of each other.

None of these need a backend. All of them are more valuable than anything
currently in IDEAS.md.

---

## Part 1 — Verified bugs

### 1.1 The streak breaks every evening west of UTC 🔴

`currentStreak()` compares **UTC** calendar days against a **local** calendar day.

- `selectors.ts:192` — `events.map(e => e.at.slice(0,10))`. `e.at` comes from
  `nowISO()` (`date-utils.ts:11`), which is `toISOString()` — **UTC**. Slicing it
  gives the UTC date.
- `selectors.ts:194` — `cursor = todayDateISO()`, which is `formatISO(new Date())`
  — the **local** date.

So anything you tend after 5pm Pacific is filed under *tomorrow's* UTC date and
does not count toward today's streak.

**Repro** (drop into `src/lib/`, run with `TZ=America/Los_Angeles npx vitest run`):

```ts
it("streak counts an event logged this evening in Los Angeles", () => {
  process.env.TZ = "America/Los_Angeles";
  vi.setSystemTime(new Date("2026-07-21T00:00:00Z")); // 5:00 PM local, Jul 20
  const at = nowISO();
  expect(currentStreak([{ id: "1", kind: "task-done", refId: "t", label: "x", at }])).toBe(1);
});
// AssertionError: expected +0 to be 1
```

For a user who mostly tends things after dinner in California, the streak — the
app's momentum mechanic — is not "occasionally off by one." It rarely leaves 0.

### 1.2 A chore due *today* renders in destructive red, west of UTC 🔴

`chore-row.tsx:29`:

```ts
const overdue = new Date(nextDueISO) < new Date(new Date().toDateString());
```

`new Date("2026-07-25")` parses as **UTC midnight** (ES spec: date-only forms are
UTC). `new Date("Sat Jul 25 2026")` parses as **local midnight**. West of UTC,
UTC midnight is always earlier, so a chore due today is always "overdue."

**Repro:**

```
$ TZ=UTC                node -e 'console.log(new Date("2026-07-25") < new Date(new Date().toDateString()))'
false
$ TZ=America/Los_Angeles node -e 'console.log(new Date("2026-07-25") < new Date(new Date().toDateString()))'
true
```

The app's stated ethos is "neutral, guilt-free overdue language." On the Chores
page, in US Pacific, everything due today is red.

### 1.3 Today's tasks turn red after 5pm Pacific 🔴

`task-row.tsx:66`:

```ts
task.dueDate < new Date().toISOString().slice(0, 10) && "text-destructive"
```

Same class of error: comparing a local `dueDate` against the **UTC** date.

**Repro** (6:00 PM Pacific on Jul 25 = `2026-07-26T01:00Z`):

```
local today: 2026-07-25 | task-row's "today": 2026-07-26
a task due TODAY rendered in destructive red: true
```

Every evening, everything you have due today goes red — the exact anxiety
signal the product is designed to avoid.

### 1.4 Chore rescheduling is off by a day near midnight 🟠

`selectors.ts:38` and `:55`, `chores/page.tsx:26`, `agenda-row.tsx:122` all do
`(chore.lastDoneAt ?? chore.createdAt).slice(0, 10)` — the **UTC** date of a
timestamp — and then feed it to `addDaysISO`, which is local. Finish a chore at
6pm Pacific and it anchors to tomorrow; finish one at 3am in Berlin and it
anchors to yesterday. Lower severity than the above (silently ±1 day rather than
visibly wrong), but the same root cause.

### 1.5 Root cause and the fix I'd make

There are three different answers to "what day is it" in this codebase:

| Convention | Where | Timezone |
|---|---|---|
| `parseISO(s)` / `formatISO(new Date())` | `date-utils.ts` | **local** |
| `new Date(isoDateString)` | `chore-row.tsx:29` | **UTC** |
| `nowISO().slice(0,10)` | `selectors.ts`, `agenda-row.tsx`, `task-row.tsx` | **UTC** |

The fix is not to patch three call sites. It's to make it impossible to write
the fourth:

1. Introduce a branded `type DateISO = string & { __date: true }` and a single
   `toLocalDateISO(instant: Date | string): DateISO`. Every `.slice(0, 10)` on a
   timestamp becomes a call to it. Ban `new Date(string)` and bare `.slice(0,10)`
   via a lint rule (`no-restricted-syntax`) so this can't regress.
2. **Store local wall-clock dates, not UTC instants, for anything the user
   thinks of as a day.** `completedAt`, `lastDoneAt`, `lastContactAt`, and
   `AppEvent.at` are all "when did I do this" in the user's own day-frame. Keep
   the full instant if you want it for a future timeline, but derive the day
   from local time, once, at write time.
3. **Make the pure layer actually pure.** Right now `selectors.ts` looks pure but
   isn't — it calls `new Date()` transitively through `date-utils`. Thread an
   explicit `now: Date` (or a `Clock`) parameter through `todayAgenda`,
   `dueChores`, `currentStreak`, `contactNudges`. This is a ~40-line change that
   (a) makes every timezone case trivially testable, (b) is the actual
   precondition for the "keep logic portable for a native shell" goal in
   IDEAS.md — a function that reads the ambient clock is not portable, it's just
   short.
4. **Stop pinning the test suite to UTC only.** `vitest.config.ts:5` sets
   `process.env.TZ = "UTC"`, which is why 116 passing tests told you nothing
   here. Run the `lib/` suite in a matrix: `UTC`, `America/Los_Angeles` (−7/−8,
   DST), `Asia/Kolkata` (+5:30, half-hour offset), `Pacific/Chatham` (+12:45,
   the pathological one). Add a DST-boundary case: a chore completed the day
   before a spring-forward.

That is the highest-value work in this repo and it is maybe a day.

### 1.6 Build-time demo data and a frozen greeting ship in the HTML 🟠

All pages are statically prerendered (`○ (Static)` for `/`, `/people`, `/chores`,
`/tasks`, `/groceries`). The store's initial state *is* `seedData`
(`store.ts:98-105`), so the seed is baked into the deployed HTML:

```
$ grep -o "Uncle Raj" .next/server/app/people.html      → Uncle Raj
$ grep -o "Clean the windows" .next/server/app/chores.html → Clean the windows
$ grep -o "Good evening" .next/server/app/index.html    → Good evening
$ grep -o "Saturday, July 25" .next/server/app/index.html → Saturday, July 25
```

Consequences:

- Every returning user gets a flash of *someone else's* demo data before
  hydration replaces it. Zustand's `persist` rehydrates synchronously from
  `localStorage`, so the first client render differs from the server HTML →
  React discards the server markup for that subtree and warns.
- `page.tsx:24-25` works around this with a `mounted` flag, but only for the
  agenda and the grocery count. `greeting()` (`page.tsx:15`) and `todayLabel`
  (`page.tsx:44`) are **not** gated — so the deployed HTML says "Good evening,
  Saturday, July 25" to everyone, at every hour, until React takes over. If you
  don't redeploy for two months, that's the date in your HTML for two months.
- `/people`, `/chores`, `/tasks`, `/groceries` have no `mounted` gate at all.

**Fix:** three separate things, don't conflate them.
- Use `persist`'s `skipHydration: true` + an explicit `rehydrate()` in a
  client provider, so there's one deliberate hydration point instead of a
  `mounted` boolean copy-pasted per page.
- Render the greeting/date client-side only (or `suppressHydrationWarning` on
  those two nodes — they're genuinely time-dependent, that's what it's for).
- Make the store's default state **empty**, and move the seed behind an explicit
  "Load sample data" button in the settings dialog. See §4.1.

### 1.7 One bad import bricks the app, permanently 🟠

`settings-dialog.tsx:58` validates exactly one thing (`Array.isArray(parsed.tasks)`)
and then `importData` (`store.ts:336`) does `set(() => data)` wholesale. A file
with `tasks: []` but `contacts: [{ cadenceDays: "weekly" }]` imports cleanly,
gets persisted to `localStorage`, and then throws on every render forever.

There is no `error.tsx` or `global-error.tsx` in `src/app/`, so the user sees
Next's default "Application error" — with no way back to the settings dialog to
re-import, because the settings dialog lives inside the crashing page. Recovery
requires devtools and `localStorage.clear()`.

**Fix:**
- Validate the whole payload on import. Zod is the obvious answer, but if you
  want to keep the dependency list this lean, ~60 lines of hand-written
  narrowing per entity is fine — the shapes are small and stable.
- Add `src/app/global-error.tsx` with a "Reset Tend's local data" escape hatch
  and a "download a copy first" button. This is the difference between a bug and
  a data-loss incident.
- Also validate on *rehydrate*, not just on import — a partially-written
  `localStorage` entry (backgrounded tab, quota exceeded) is the same failure.

### 1.8 The store has no schema version 🟠

`store.ts:339` is `{ name: "life-dashboard-storage-v1" }` — no `version`, no
`migrate`. The `v1` in the string is decoration; zustand doesn't read it. Every
schema change so far (`snoozedUntil`, `birthday`, `usualGroceryItems`, `events`)
happened to be additive-and-optional, which is luck, not design. The first
required field or renamed field silently produces `undefined` in persisted data
and crashes at a random call site later.

**Fix:** `version: 1` + a `migrate(persisted, from)` today, while migrations are
still no-ops and cost nothing to add.

The iOS side has the sharper version of this: `AppStore.swift:26` does
`try? JSONDecoder().decode(PersistableData.self, ...)` and **falls back to seed
data on any decode failure**. One missing non-optional field and the user's real
data is replaced by "Mom, Dad, Sam" — and then `persist()` writes that over the
top. That's silent data loss, not a crash.

### 1.9 Smaller, real, cheap to fix

- **No service worker anywhere** (`public/` has only SVGs; no `next-pwa`, no
  `sw.js`). A manifest makes the app *installable*, not *offline-capable*. An
  installed Tend with no network shows the browser's offline page. README:46
  says "It works fully offline" — that's false today. Either add a service
  worker (this app is a perfect candidate: cache-first shell, all data local) or
  fix the README. I'd add the worker; it's ~30 lines and it's the whole reason
  the localStorage architecture is defensible.
- **Dark mode is unreachable dead code.** `globals.css:114-160` defines a
  complete `.dark` palette. `layout.tsx` sets `defaultTheme="light"
  enableSystem={false}`, and no component anywhere calls `setTheme` (only
  `ui/sonner.tsx` reads the theme). ~50 lines of maintained CSS that no user can
  ever see. Either wire up a toggle (or just `enableSystem`) or delete the block.
- **Icon-only buttons with no accessible name.** The overflow trigger
  (`agenda-row.tsx:36-43`), contact-card's kebab (`contact-card.tsx:89`),
  chore-row's kebab (`chore-row.tsx:74`), and both delete buttons
  (`task-row.tsx:91`, `groceries/page.tsx:125`) render as an unlabelled
  `<button>`. Screen readers announce "button." Some siblings use `title=`,
  which is inconsistent and not a reliable accessible name. Add `<span
  className="sr-only">` or `aria-label` — it's one line each and the app
  otherwise has good semantics.
- **Checkboxes have no accessible name either.** `agenda-row.tsx:171`,
  `task-row.tsx:35`, `groceries/page.tsx:104` render a Radix checkbox with no
  `aria-label` and no associated `<label>` — announced as "checkbox, not
  checked," with the task title as a separate unlinked node.
- **Every destructive action is immediate and unrecoverable.**
  `deleteContact` (`contact-card.tsx:105`) also deletes that person's entire
  interaction history (`store.ts:269`) with no confirm and no undo.
  `clearCompletedTasks`, `deleteChore`, `deleteTask`, `clearCheckedGroceries`:
  same. You already use sonner action buttons in `quick-capture.tsx:45` — an
  undo toast is a 15-line store change (keep the removed rows in a
  `lastDeleted` slot) and it's a much better fit for the product's tone than a
  confirm dialog.
- **Invalid birthdays are silently discarded.** `contact-dialog.tsx:73` — type
  "June 15" or "6-15" and the field validates to `undefined`, the dialog closes
  with a success toast, and the birthday is gone with no message. Either use
  `<input type="date">`-style separate month/day selects, or show an inline
  error. Silent discard is the worst option.
- **`.ics` output doesn't fold long lines.** RFC 5545 caps content lines at 75
  octets; `ics.ts:82` joins unfolded. A long chore title plus the boilerplate
  `DESCRIPTION` in `choreToCalendarConfig` (`ics.ts:135`) will exceed it. Most
  parsers cope; strict ones don't. ~6 lines to fix.
- **Groceries allow duplicates from the text field** (`store.ts:272`) but
  de-duplicate when added from usuals (`store.ts:308-331`). Same user intent,
  two behaviours. Pick one — I'd de-dupe both and briefly highlight the existing
  row.
- **`events[]` and `interactions[]` grow forever** in a ~5MB `localStorage`
  budget, alongside a full JSON re-serialization of *all* state on every
  keystroke-adjacent action. Not urgent at personal scale (years of runway), but
  it's the reason to move persistence to IndexedDB before it's the reason you
  have to.

---

## Part 2 — The iOS port is the biggest strategic problem

`ios/` is ~2,900 lines of SwiftUI, added in commit `38a64a6`. `Selectors.swift`
is an explicit hand-translation of `selectors.ts` — the header comment says
"ported 1:1," and the scoring constants (150, 140, 300, 250, the `* 0.2` age
decay) are transcribed by hand.

- **No tests.** `find ios -iname "*test*"` returns nothing. The web side has 116
  tests on this exact logic; the Swift copy has zero.
- **Not in CI.** `.github/workflows/ci.yml` runs `tsc`, `vitest`, `next build`.
  Nothing compiles the Swift. It could be broken right now and nobody would know.
- **Already diverged, within one commit:**
  | | Web | iOS |
  |---|---|---|
  | `.ics` / calendar export | ✅ (headline README feature) | ❌ absent entirely |
  | Activity feed over `events[]` | ❌ | ✅ `ActivityView.swift` |
  | `todayBudget` setting UI | ❌ hardcoded 6 | ✅ slider in `SettingsView.swift` |
  | Focus mode | ✅ | ❌ |

  So the headline feature is missing on the platform where it matters most,
  while iOS grew two features the web doesn't have. This is what "port 1:1"
  becomes after one commit. It will not get better; it compounds.
- **A misleading comment.** `AppStore.swift:6-9` says it "mirrors the web app's
  zustand persist store (localStorage key `life-dashboard-storage-v1`)". Zustand
  wraps persisted state as `{state: {...}, version: n}`; the Swift side encodes
  a bare `PersistableData`. The keys match, the formats don't. Nothing reads
  both today, so this is a latent trap rather than a live bug — but it's exactly
  the kind of thing that bites during a future sync feature.
- `project.yml:34` hardcodes `DEVELOPMENT_TEAM: MB97Z2R567`. Not a secret, but
  it makes the project un-buildable for anyone else and ties the repo to one
  Apple account. Move it to an untracked `.xcconfig`.

**My opinion, stated plainly: delete `ios/`, or commit to it properly. Don't
keep both.**

IDEAS.md already has the better answer (P3, "Capacitor shell wrapping the
existing PWA"). Capacitor gives you local notifications, the native share sheet,
geofencing, and native calendar access — the four things actually motivating a
native app — while keeping **one** implementation of `todayAgenda`. A SwiftUI
rewrite buys you a nicer scroll feel and costs you a permanent second copy of
every business rule, tested zero times.

If you *do* want real SwiftUI (a defensible choice — Capacitor apps do feel like
web apps), then the port has to earn it:
1. Port the 116 tests to XCTest first, not eventually.
2. Add a `macos-latest` CI job running `xcodebuild test`.
3. Extract the scoring constants and the agenda ordering into a **shared JSON
   fixture** checked by both suites, so a scoring change on one side fails the
   other's build. This is the only mechanism that keeps two ports honest.
4. Write down which app is the source of truth for product decisions.

Right now it's neither: it's a fork with a friendly name.

---

## Part 3 — Dead code and unearned surface area

Things that exist, are maintained, and do nothing:

| Thing | Where | Status |
|---|---|---|
| `googleCalendarUrl()` | `ics.ts:99` | Exported, **tested**, never rendered in any UI. IDEAS.md:16 lists "Google Calendar quick-add links" as shipped in v2. It isn't reachable. |
| `upcomingChores()` | `selectors.ts:49` | Exported, **tested**, never called — `chores/page.tsx:22-31` re-implements it inline, slightly differently (no `withinDays` cap). |
| `hasSeenWelcome` | `types.ts:67` | Declared in TS types, the store default, the import fallback, and Swift `Models.swift:99`. Never read anywhere. Someone planned onboarding and stopped. |
| `settings.todayBudget` | `types.ts:66` | Read on web (`page.tsx:34`), but **no web UI to change it**. iOS has a slider. |
| 12 domain-accent CSS vars | `globals.css:97-111, 148-159` | All aliased to `var(--primary)` in both themes. |

That last one deserves a note, because it's a pattern worth naming. v3's "unify
the palette" was done by pointing `--people`, `--chores`, `--tasks`,
`--groceries` (× 3 slots × 2 themes = 24 declarations) at `--primary`, and
leaving every `text-people` / `border-chores` / `bg-groceries` class in place.
The *values* were unified; the *concept* wasn't. What's left is a per-domain
theming system that is elaborately maintained and provably has no effect — and
it actively misleads: `people/page.tsx:102` and `chores/page.tsx:57` still read
like they render in a domain color. The correct v3 change was a
find-and-replace to `text-primary` and deleting the variables.

**The general point:** two of these dead functions have passing tests. 116 green
tests measure *coverage of code*, not *coverage of product*. A cheap guard is a
`knip` or `ts-prune` step in CI to fail on unreferenced exports — it would have
caught `googleCalendarUrl`, `upcomingChores`, and `hasSeenWelcome` automatically.

---

## Part 4 — Product critique

This part is opinion. You asked for it.

### 4.1 Shipping demo data as the default state is wrong

`store.ts:98` makes `seedData` the initial state. For a demo that's right; for
"my life dashboard" it's wrong, and it has three concrete costs: it's in the
static HTML for every user forever (§1.6), it means a user who deletes
everything can't tell "empty" from "broken," and it means your own real data has
been living next to Mom/Dad/Sam/Priya/Uncle Raj since day one.

Ship empty. Put "Load sample data" in the settings dialog. `hasSeenWelcome`
already exists in the schema for exactly the onboarding you'd build here — a
three-question first-run ("Who are two people you want to stay in touch with?
What's one recurring chore? What's on your mind today?") that fills the app with
*the user's* data, which is a far better first impression than a stranger's
grocery list.

### 4.2 The streak contradicts the product thesis

The README says "never guilt-driven." A streak counter is a guilt mechanic with
a friendly icon — its entire motivational force is the fear of losing it. The
seedling→flower→tree framing is a genuinely lovely idea and much better than a
flame, but it doesn't change what the number does: it converts a missed Tuesday
into a visible loss.

Right now it's also (a) broken west of UTC and (b) trivially gameable — check
off one grocery-adjacent task and the day counts.

Two coherent options, and I'd take the second:

1. **Keep it, make it kind.** Fix the timezone bug, add the grace day already in
   IDEAS.md (P3), and never render a *broken* streak — show the plant's current
   stage, not the count, and let it quietly regress rather than reset to 0.
2. **Replace it with the tending calendar.** IDEAS.md already has "momentum
   heatmap" at P3. A 30-day grid of "days you tended something" is strictly more
   informative, has no failure state, can't be lost, and reads as a record
   rather than a score. It uses the same `events[]` data. And it's the surface
   iOS already built (`ActivityView`) and web doesn't have.

The streak is the one feature in this app that argues against the rest of it.

### 4.3 Two design languages, and the Manage pages lost

v3/v4 did careful work on Today: guilt-free language, one primary action, one
overflow, unified accents. None of it reached the Manage pages:

- Today says "when you can" (`gentleDueLabel`); Chores and Tasks say
  **"3 days overdue"** in destructive red (`relativeDueLabel`, `chore-row.tsx:39`,
  `task-row.tsx:69`).
- Today's contact row is 1 primary + overflow (v3's explicit win). `ContactCard`
  is still **three always-visible icon buttons + a kebab**
  (`contact-card.tsx:58-110`) — the exact pattern v3 said it removed.
- Today's rows are flat and de-chromed; the Manage pages are cards with borders
  and shadows.

Either the Manage pages are back-office screens where density beats calm — a
defensible position, but then say so and stop maintaining two vocabularies — or
they're part of the product and should inherit Today's language. I think it's
the latter, and that `ContactCard` should become the agenda row with one extra
line. Right now the app is calm on one screen and a normal task app on four.

### 4.4 Relationships are the differentiator, and they're half-built

`interactions[]` has been written on every log since v1 and is **read by nothing**
(`store.ts:246`). You are accumulating the most interesting data in the app and
showing none of it. IDEAS has this at P2; I'd move it to the top of the feature
list, above everything else in that file.

The two things I'd build, in order:

1. **A contact detail view.** Tap a person → their interaction timeline
   ("called, 3 weeks ago · texted, 6 weeks ago"), their cadence, their notes,
   their birthday. All the data exists. This is a day of work and it's the first
   thing in Tend that no other app does.
2. **"Things to remember" per person** (IDEAS P2) — but structured as a small
   list of dated notes rather than one free-text blob, so a catch-up call opens
   with "how did the Portugal trip go?" That, plus `tel:`/`sms:` deep links
   (IDEAS P3, ~10 lines), turns "log that you called Mom" into "call Mom."

The nudge is the weakest half of the relationship feature — a cadence timer is
easy. The *memory* is the hard, valuable half, and it's the half that's missing.

### 4.5 Smaller product notes

- **The scoring function is a magic-number pile.** `todayAgenda` mixes 150 /
  140 / 300 / 250 / 120 / 100 / `10 + age * 0.2` with no documented rationale,
  so a birthday 7 days out (250) beats a chore 60 days overdue (200), and any
  overdue task (≥300) beats everything. That may well be right, but it's
  currently un-inspectable and un-tunable. Extract to a named, exported
  `WEIGHTS` object with a one-line comment per entry. You will want to tune
  these once you have real data, and you'll want a test that asserts the
  *ordering intent* ("a birthday today outranks an overdue chore") rather than
  the numbers.
- **Focus mode is one card with no way forward.** `page.tsx:125-133` renders
  `agenda[0]` and nothing else — the only way to advance is to complete or
  snooze the item. If the top item is one you genuinely can't do right now,
  Focus mode is a dead end. A "skip for now" that reorders locally (not a
  snooze, no persistence) would fix it.
- **Effort exists on tasks but nowhere else.** `estimateAgendaMinutes`
  (`selectors.ts:181`) hardcodes 10 min per chore and 5 min per contact, so the
  "about 35 minutes today" estimate is mostly fiction for a chore-heavy day.
  Put `effort` on `Chore` — it's the same field and the same picker.
- **The quick-capture chips are a mode with no memory.** Category resets to
  "general" after every add (`quick-capture.tsx:62`). If someone adds three
  errands in a row they pick the chip three times. Keep the last selection.
- **Snooze is always exactly "tomorrow."** Three separate call sites
  (`agenda-row.tsx:109, 156, 201`) hardcode `addDaysISO(today, 1)`, while
  `DatePresetMenu` already exists with richer options. Smart snooze is IDEAS
  P3; just reusing the existing preset menu gets 80% of it today.

---

## Part 5 — What I'd actually do, in order

**Tier 0 — before anything else (~1–2 days).** Correctness. Nothing here is a
feature and all of it is load-bearing.
1. Fix the date layer (§1.5): one local-date helper, thread an explicit clock
   through `selectors.ts`, lint rule against the two banned patterns.
2. Add the timezone test matrix (`UTC`, `America/Los_Angeles`, `Asia/Kolkata`,
   `Pacific/Chatham`) + a DST-boundary case. Land it with the fix, not after.
3. Empty default state + seed behind a button; fix the three prerender leaks
   (`skipHydration`, client-only greeting/date, drop the per-page `mounted`).
4. `version` + `migrate` on the zustand store; full validation on import **and**
   on rehydrate; `global-error.tsx` with a reset-and-export escape hatch.

**Tier 1 — make the "no backend" story true (~2–3 days).**
5. Service worker (cache-first shell). Then the README claim is true and the
   whole localStorage architecture is justified rather than merely convenient.
6. Undo toasts on all destructive actions; accessible names on icon buttons and
   checkboxes.
7. Decide on `ios/` — Capacitor, or tests + CI + shared fixtures. Either is
   fine. The status quo is not.

**Tier 2 — the product work that's actually differentiated (~1 week).**
8. Contact detail view over the existing `interactions[]`.
9. Tending calendar from `events[]`; retire or de-fang the streak.
10. Bring the Manage pages into Today's design language (or explicitly decide
    not to, and delete `gentleDueLabel`-vs-`relativeDueLabel` as a distinction).
11. Structured per-person "things to remember" + `tel:`/`sms:` links.

**Tier 3 — delete.** `googleCalendarUrl` or wire it up. `upcomingChores` or use
it. `hasSeenWelcome` or build onboarding. The 24 accent variables. The `.dark`
block or a theme toggle. Add `knip` to CI so this list doesn't regrow.

---

## Part 6 — Where I'd push back on IDEAS.md

The backlog is good — genuinely better than most, and correctly wary of things
needing infra. Three disagreements:

- **"Natural-language quick-add" (P2) is a trap at this size.** "call mom
  tomorrow at 5" is the demo case; "text Jamie back re: the thing on the 3rd"
  is the real one. A hand-rolled parser that's right 70% of the time is worse
  than no parser, because the 30% silently creates wrong dates — the same
  silent-discard failure mode as the birthday field (§1.9). If you want this,
  the honest version is a parse *preview* the user confirms before it commits.
- **"Weather-aware chores" (P2) needs a network call, an API key, and a
  location permission** — that's the same category of infra dependency the file
  correctly gates calendar OAuth behind, but it isn't labelled that way. It
  should be P3 with a "needs infra" tag.
- **"Adaptive daily budget" (P3) can't work yet** — you can't learn from
  `events[]` how much someone clears until `events[]` reliably records *which
  day* something happened, which is exactly what §1.1 breaks. It's downstream of
  Tier 0.

And one thing missing from the file entirely: **there is no plan for what
happens when `localStorage` is cleared.** Safari evicts localStorage for sites
unused for 7 days (ITP), and "Clear website data" is one tap in iOS Settings.
The manual JSON export from v4 is real insurance but requires the user to
remember. For a single-user personal app, the cheapest genuine fix is not a
backend — it's the File System Access API on desktop, or a periodic "your last
backup was 40 days ago" nudge on Today. Worth adding as a P1.

---

## Appendix — what's good, specifically

So this doesn't read as unrelievedly negative. These are things I'd point at as
examples of the work being better than typical:

- **`todayAgenda()` is the right abstraction.** One function, one cap, one
  sort. The temptation to build three sections with three caps is enormous and
  it was correctly resisted.
- **Completion-anchored chores** are the correct model and are consistently
  implemented — including the genuinely thoughtful decision in `ics.ts:125-130`
  to export a chore as a *single occurrence* rather than an `RRULE`, with the
  reasoning written down in the comment. That's a subtle call, correctly made.
- **The v5 test suite is real testing, not coverage theater.** Fixed clock,
  `user-event` rather than fireEvent, a `MemoryStorage` implementation rather
  than a mock, and it caught an actual regression during the effect-removal
  refactor. The only thing wrong with it is the UTC pin.
- **The `@media (hover: hover)` fix in v5** is exactly the right diagnosis of
  "the star button feels broken" — a real bug found by taking a UX complaint
  seriously instead of restyling it.
- **The commit history reads as a product being edited down**, not accreted. v3
  removing four accent colors and demoting four nav items took judgment.
- **IDEAS.md is well-triaged**, and honestly labels the things that need
  credentials a human has to create. That's rarer than it should be.

The foundation is sound. The date layer is the thing standing between this and
something you'd trust with your actual life admin — everything else in here is
follow-on.
