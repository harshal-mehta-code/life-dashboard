# Plan — issue #6: dictate a brain-dump, get correctly-typed items

**Issue:** [#6 — Use on-device intelligence models for voice to task](https://github.com/harshal-mehta-code/life-dashboard/issues/6)
**Status:** proposed, awaiting review
**Written:** 2026-07-25

The target utterance from the issue:

> "I need to call back John sometime this week, pickup more onions, do window
> cleaning on Thursday and attend Jessi's graduation at 5 pm on Wednesday"

Four items, four different destinations, three different date shapes, one of
which Tend has no entity for. This document is mostly about that last part —
the intelligence is the easy half.

---

## 1. The thing this plan is organised around

IDEAS.md has natural-language quick-add at P2. The engineering review pushed
back on it, and the pushback is correct:

> A hand-rolled parser that's right 70% of the time is worse than no parser,
> because the 30% silently creates wrong dates — the same silent-discard failure
> mode as the birthday field.

An LLM does not fix this. It moves the failure rate, it doesn't remove it, and
it makes the failures *less* predictable rather than more. Tend already has one
shipped instance of this exact bug class (type "June 15" into the birthday
field, get a success toast and no birthday).

So the spine of this plan is:

> **Nothing reaches the store without the user seeing it first.** The extraction
> step produces a *proposal*. A confirm sheet renders every proposal with its
> destination and its resolved date, editable inline. The user commits.

That is not a compromise to work around weak models — it's the correct design
even with a perfect model, because "call back John sometime this week" is
genuinely ambiguous and only the user knows what they meant. It also means the
model can be swapped, degraded, or absent entirely without the feature breaking.

Two corollaries that fall out of it:

- **The model never does date arithmetic.** It extracts the *raw phrase*
  ("Thursday", "sometime this week", "at 5 pm on Wednesday") as a string. A pure
  TypeScript resolver turns that into a date, against an explicit `now`. Date
  reasoning is the weakest thing small LLMs do, and it's the thing we now have a
  well-tested, timezone-correct layer for.
- **Anything that can't be resolved is surfaced, never dropped.** An
  unrecognised phrase becomes a visible "couldn't read a date from *sometime
  next quarter*" on the row, not a silently absent `dueDate`.

---

## 2. Part one of the issue: the category taxonomy

> "We need to have clear categories for how tasks are categorized (chore, call,
> calendar event, grocery, etc)"

Tend already has a taxonomy — it's just implicit, spread across four entity
types and one enum, and never written down. Writing it down is a prerequisite
for extraction, because the extractor's job is precisely to pick a destination.

### The routing table

| The utterance sounds like | Destination | Stored as | Example from the issue |
|---|---|---|---|
| a recurring household thing (*"every…", "each…"*, or fuzzy-matches an existing chore) | **Chore** | `Chore` | — |
| a food or household consumable (*"pick up", "get more", "buy", "we're out of"*) | **Grocery** | `GroceryItem` | *pickup more onions* |
| reaching out to a person Tend already knows | **Person** | `Contact` nudge / `InteractionLog` | — |
| phoning or texting someone | **Task** · `category: "call"` · `context: "phone"` | `Task` | *call back John sometime this week* |
| something requiring leaving the house | **Task** · `category: "errand"` · `context: "out"` | `Task` | — |
| a household job with a specific day, not recurring | **Task** · `category: "general"` · `context: "home"` | `Task` | *window cleaning on Thursday* |
| *"eventually", "one day", "at some point"* | **Task** · `category: "someday"` | `Task` | — |
| **an appointment with a wall-clock time** | **Calendar** | *nothing* — `.ics` / EventKit | *Jessi's graduation, 5pm Wednesday* |
| anything else | **Task** · `category: "general"` | `Task` | — |

### The one genuinely new decision: calendar events

The issue names "calendar event" as a category, and Tend has no entity for one.
There are two ways to answer that, and they lead to very different products.

**Option A — add a fifth entity, `Event`.** A dated, timed, non-completable
thing, with its own page, its own `AgendaItem` kind, its own `.ics` export, and
its own hand-translation into the Swift port. It also puts Tend into direct
competition with the calendar app that is already on the user's phone, already
syncs across devices, and already sends notifications — three things Tend
explicitly does not do.

**Option B (recommended) — route it to the calendar and store nothing.** A
graduation at 5pm Wednesday is not something Tend is better at holding than
Calendar.app is. The confirm sheet shows the row as `Calendar → Wed 5:00 PM`,
and committing it triggers the existing `.ics` download on web, or a direct
EventKit write on iOS. Tend's whole thesis is *the stuff a calendar can't hold* —
relationships with a cadence, chores anchored to completion, undated intent. A
thing with a wall-clock time is exactly the case the calendar already handles,
and `ics.ts` already exists to hand it over.

Option B keeps the entity count at four, keeps the iOS port's surface area from
growing, and is the more opinionated product. It does mean a dictated
appointment won't appear on Today. I think that's correct — Today is "what needs
you", not "what's scheduled" — but it is the one place where this plan could
reasonably be overruled, so it's listed under §8 as a decision to confirm.

A middle path exists if that trade feels wrong: commit the event to the calendar
**and** create a `Task` with `dueDate: Wednesday` titled "Jessi's graduation" so
it shows on Today. Two rows from one utterance, both visible in the sheet. This
is a one-line change to the router and can be a toggle in settings; it does not
change the architecture either way.

### One note on the existing enum

`TaskCategory = errand | call | someday | general` mixes two axes: `errand` and
`call` describe *what kind of thing it is*, `someday` describes *whether it's
live*. That's why `someday` is special-cased out of `todayAgenda()` while the
others aren't. It works, and untangling it is not in scope here — but the
extractor should treat "someday-ness" as a separate boolean it sets alongside a
category, so that if the enum is ever split the extraction layer doesn't have to
change.

---

## 3. Architecture

```
  ┌─ audio ─────────────────────────────────────────────────────┐
  │  iOS: SpeechTranscriber (on-device)                          │
  │  Web: the OS keyboard's dictation button on a <textarea>     │  ← see §5
  └──────────────────────────────┬───────────────────────────────┘
                                 │  transcript: string
  ┌──────────────────────────────▼───────────────────────────────┐
  │  EXTRACT — the only non-deterministic step                    │
  │  iOS: FoundationModels @Generable (on-device)                 │
  │  Web: one stateless function → Claude Haiku 4.5               │
  │  Offline / unavailable: deterministic rule parser             │
  │                                                               │
  │  Returns ExtractedItem[] — destination + title + RAW phrases. │
  │  NO dates are computed here.                                  │
  └──────────────────────────────┬───────────────────────────────┘
                                 │  ExtractedItem[]
  ┌──────────────────────────────▼───────────────────────────────┐
  │  RESOLVE — pure, clock-injected, shared, timezone-tested       │
  │  src/lib/capture/resolve.ts                                   │
  │  "Thursday" + now → "2026-07-30"                              │
  │  Unresolvable phrases are marked, never dropped.              │
  └──────────────────────────────┬───────────────────────────────┘
                                 │  ProposedItem[]
  ┌──────────────────────────────▼───────────────────────────────┐
  │  CONFIRM — every row visible, every field editable            │
  │  destination · title · resolved date · "was that right?"      │
  └──────────────────────────────┬───────────────────────────────┘
                                 │  user taps "Add 4 things"
  ┌──────────────────────────────▼───────────────────────────────┐
  │  COMMIT — existing store actions only. No new write paths.    │
  └───────────────────────────────────────────────────────────────┘
```

The value of this shape is that only one box is unreliable, and it is bracketed
on both sides by things that aren't.

### Types

New module `src/lib/capture/`, kept pure so the Swift port can mirror it.

```ts
export type Destination = "task" | "chore" | "grocery" | "contact" | "calendar";

/** What the model returns. Deliberately contains no resolved dates. */
export interface ExtractedItem {
  /** The span of the original transcript this came from — shown in the sheet
      so the user can see what was misheard vs. what was misclassified. */
  source: string;
  destination: Destination;
  title: string;
  /** Raw, unresolved, exactly as spoken. */
  datePhrase?: string;      // "Thursday" | "sometime this week"
  timePhrase?: string;      // "5 pm"
  recurrencePhrase?: string;// "every Sunday"
  personName?: string;      // "John"
  someday?: boolean;
}

/** After deterministic resolution. This is what the confirm sheet renders. */
export interface ProposedItem extends ExtractedItem {
  id: string;
  dueDate?: DateISO;
  time?: string;            // "17:00"
  recurrenceDays?: number;
  /** Set when a phrase was present but couldn't be resolved. Rendered on the
      row. The one thing we must never do is drop this silently. */
  unresolved?: string;
  /** Fuzzy match against something the user already has, e.g. an existing
      "Clean the windows" chore. Offered as an alternative, never auto-applied. */
  existingMatch?: { kind: "chore" | "contact" | "grocery"; id: string; title: string };
}

export function resolveItems(items: ExtractedItem[], now: Date): ProposedItem[];
```

`resolveItems` is pure, takes an explicit `now`, and is built on the date layer
fixed in `34d87e5` — which means it inherits the four-timezone test matrix for
free. That is not incidental: "Thursday" resolving to the wrong day for anyone
east of UTC is the single most likely way this feature ships broken.

### Resolution rules

| Phrase | Resolves to | Shown in the sheet as |
|---|---|---|
| "today", "tonight" | `todayDateISO(now)` | today |
| "tomorrow" | `addDaysISO(today, 1)` | tomorrow · Sun 26 Jul |
| a weekday ("Thursday") | the **next** such weekday strictly after today | Thu 30 Jul |
| "next Thursday" | the weekday in the following calendar week | Thu 6 Aug |
| "this week", "sometime this week" | the coming Sunday | this week · by Sun 2 Aug |
| "this weekend" | `thisWeekendISO(now)` — already exists | Sat 1 Aug |
| "in N days/weeks" | `addDaysISO` | — |
| "every Sunday", "weekly", "monthly" | `recurrenceDays` → routes to **Chore** | weekly |
| anything else | `unresolved` is set | ⚠︎ couldn't read a date from "…" |

"sometime this week" collapsing to a hard Sunday due date is a lossy choice, and
the sheet says so explicitly (`by Sun 2 Aug`) rather than pretending. Tend has no
"soft due date" concept and this plan does not add one.

**On chrono-node:** the research flagged that its shipped bundle size couldn't
be confirmed, and that vague phrases like "sometime this week" aren't clearly
covered. Given the table above is ~10 rules and every one of them needs a custom
rendering in the sheet anyway, **write the resolver by hand.** It's perhaps 120
lines on top of `date-utils`, it adds no dependency to a PWA where every KB
ships to the client, and it ports to Swift trivially. Revisit chrono-node only
if the rule list grows past ~20 cases.

---

## 4. Where the intelligence runs

### iOS — genuinely on-device, which is what the issue asked for

Apple's **Foundation Models** framework, which is free, runs entirely on-device,
and — importantly — uses *constraint decoding*, so a `@Generable` Swift struct is
structurally guaranteed to come back well-formed. That maps exactly onto
`ExtractedItem[]`.

```swift
@Generable struct ExtractedItem {
  @Guide(description: "The exact words from the transcript this came from")
  var source: String
  @Guide(.anyOf(["task", "chore", "grocery", "contact", "calendar"]))
  var destination: String
  var title: String
  @Guide(description: "Any date words, copied verbatim. Do NOT compute a date.")
  var datePhrase: String?
  // …
}
```

Constraints, all confirmed in the research:

- **iOS 26+, iPhone 15 Pro / A17 Pro or newer**, Apple Intelligence enabled,
  ~7 GB free. Everything older gets the cloud path. Gate on
  `LanguageModelSession.isAvailable` — never assume.
- **4,096-token context**, prompt and response combined, and Apple has said that
  isn't changing. Fine here (a sentence plus a compact schema is a few hundred
  tokens) but it does rule out ever stuffing the user's full task list in as
  context. If we want the model to match against existing chores, we send a
  short list of *titles only*, capped.
- `session.prewarm()` when the mic opens cuts first-token latency materially.
  Expect ~1–3 s end to end on an A17 Pro.
- WWDC26 added a pluggable `LanguageModel` protocol, so the same
  `LanguageModelSession` call sites can be backed by a cloud model later without
  touching the extraction code. That's the fallback path for free.
- ⚠︎ **Verify before building:** the research could not confirm from Apple's own
  docs whether baseline on-device use needs an entitlement (adapters and Private
  Cloud Compute definitely do). Check this first — it's a 20-minute question that
  could change the phasing.

Dictation uses **`SpeechAnalyzer` / `SpeechTranscriber`** (iOS 26), not the
legacy `SFSpeechRecognizer`: on-device by design, and free of the older API's
1-minute-per-session and 1,000-requests/hour limits.

### Web — there is no on-device path, and pretending otherwise would waste weeks

The research is unambiguous here, and it's worth recording so this doesn't get
re-litigated:

- **Chrome's Prompt API** is stable and does support JSON-schema-constrained
  output — but it is **desktop-only**. Not iOS Safari, not iOS Chrome, not
  Android Chrome. And it needs a ~4 GB opportunistic model download gated behind
  22 GB of free disk. For an app used mostly on a phone, this is a
  progressive-enhancement footnote, not a strategy.
- **Safari exposes no on-device model to web content at all.** Its 2026 AI work
  is agent tooling for the browser, not a `window.ai`.
- **transformers.js / WebLLM** could run a 0.5–1.5B model, but without real
  constrained decoding you need schema-in-prompt plus few-shot plus a JSON
  repair layer to get valid output — meaningfully less reliable than either
  native option, for a ~1–2 GB first-load cost.

So the web path is a cloud call. Which raises the real constraint:

**Tend has no backend, and an API key cannot ship inside a PWA.**

Two honest options:

1. **One stateless Vercel Function** (`/api/extract`), text in, JSON out, key in
   an env var, nothing persisted. The repo already deploys on Vercel. This does
   not compromise the data story at all — there is still no database, no auth,
   no account, and no user data at rest anywhere but the device. The README
   claim becomes "no data backend", which stays true. Needs a rate limit and
   bot protection, since it would otherwise be an open LLM proxy.
2. **Bring-your-own-key** — the user pastes an Anthropic key into settings, it
   lives in `localStorage`, the browser calls the API directly (Anthropic
   supports direct browser access with an explicit opt-in header). Zero backend,
   zero cost to the maintainer, and defensible for a single-user personal app —
   but it's a bad first-run experience and the key sits in the same
   `localStorage` that Safari's ITP evicts.

**Recommend (1), with (2) as an escape hatch in settings.** Cost is not a factor
in this decision: Claude Haiku 4.5 at ~400 in / ~300 out tokens is about
**$0.002 per capture** — $0.57/month at 10 captures a day, $5.70/month at 100.
Every alternative provider is cheaper per token by a few cents a month, which is
not worth running two integrations for. Use structured outputs / `strict` tool
use so the JSON shape is enforced server-side the way `@Generable` enforces it
on device.

### Offline

The deterministic rule parser is the third path, not a separate feature: keyword
routing (`buy|pick up|get more` → grocery, `call|text|ring` → task/call,
`every X` → chore) plus the same date resolver, splitting on `, and`. It will
handle the easy majority of one-clause utterances and mark the rest low
confidence. Since the confirm sheet is mandatory anyway, a mediocre offline
parse is a perfectly acceptable degraded mode — the user is going to check it
either way. This is the payoff of the architecture.

---

## 5. Capture UI

**iOS:** a mic button on Today, `SpeechTranscriber` streaming a live transcript,
`prewarm()` on the session the moment the sheet opens.

**Web:** *do not use the Web Speech API.* It is blocked in installed iOS PWAs —
which is Tend's actual deployment context on the device that matters most. It
works in a Safari tab and stops working the moment the user adds the app to
their home screen, which is the worst possible failure mode: it works when you
test it and breaks for real users.

Instead: a plain `<textarea>` in a sheet. iOS's system keyboard has a dictation
mic button built in; it is OS-level, works in installed PWAs, is on-device, and
costs us nothing to support. The user taps the mic on their keyboard, speaks,
and the text lands in the field. We read text, never audio. Placeholder copy
should invite the brain-dump shape: *"Say or type everything on your mind —
one long sentence is fine."*

**The confirm sheet** (both platforms) — one row per proposal:

```
  ┌────────────────────────────────────────────────────────┐
  │  4 things                             [Edit]  [Add all] │
  ├────────────────────────────────────────────────────────┤
  │  ☎  Call John back            Tasks · Calls            │
  │     by Sun 2 Aug            "call back John sometime…" │
  │  🧺 Onions                    Groceries                 │
  │  🏠 Window cleaning           Tasks · Today            │
  │     Thu 30 Jul                                          │
  │     ↳ you have a chore "Clean the windows" (weekly) →   │
  │  📅 Jessi's graduation        Calendar                  │
  │     Wed 29 Jul, 5:00 PM                                 │
  └────────────────────────────────────────────────────────┘
```

Every row: tap to change destination, tap the date to open the existing
`DatePresetMenu`, swipe to discard. The greyed original phrase under each row is
what lets a user tell "it misheard me" from "it misfiled it" — those have
different fixes and conflating them makes the feature feel worse than it is.

Rows carrying `unresolved` render the warning inline and commit with no date
rather than a guessed one.

---

## 6. Keeping web and iOS from diverging

The review's sharpest structural criticism is that `ios/` is a hand-translated
copy of the domain logic with no mechanism keeping it honest, and that it
diverged in three directions within one commit. This feature would be the
largest thing yet built on both sides simultaneously. So it ships with the
parity mechanism from day one, not eventually:

- **`fixtures/capture-cases.json`** — golden cases, each `{ transcript, now,
  expected: ProposedItem[] }`. Both the vitest suite and the XCTest suite load
  this same file. A routing or resolution change on one platform fails the
  other's build. (The `fixtures/` directory is already being introduced for
  agenda-ordering parity.)
- **`prompts/extract.md`** — one checked-in prompt, shared verbatim by the
  Swift and the TypeScript call sites. If they drift, they drift visibly in a
  diff.
- **The resolver's rule table** (§3) lives in the fixture file as data, not as
  two copies of an `if` chain.

---

## 7. Phasing

Each phase is independently shippable and useful.

### Phase 0 — the taxonomy and the sheet, with no model at all *(~1.5 days)*

- `src/lib/capture/types.ts`, `route.ts` (destination → store action),
  `resolve.ts` (the rule table), all pure.
- The confirm sheet, driven by hand-written `ProposedItem[]` fixtures.
- Commit path wired to existing store actions only.
- Tests: resolver under all four timezones via `npm run test:tz`; sheet
  interaction tests in the existing RTL style.

**Ships:** nothing user-visible yet, but the entire feature except the guess.
**De-risks:** everything. If the model half never lands, none of this is wasted.

### Phase 1 — web extraction *(~1.5 days)*

- `/api/extract` — stateless, rate-limited, structured output, no logging of
  transcripts.
- Textarea capture sheet on Today.
- Deterministic offline fallback parser.
- One-time consent explaining that text (not audio) is sent to a model provider.

**Acceptance:** the issue's sentence produces exactly the four rows in the §5
mock, with correct dates, in `America/Los_Angeles` *and* `Asia/Kolkata`.

### Phase 2 — iOS on-device *(~2 days)*

- `SpeechTranscriber` capture.
- `@Generable` extraction behind `LanguageModelSession.isAvailable`, with the
  cloud path as fallback for pre-A17-Pro devices.
- EventKit write for `calendar` destinations.
- XCTest suite consuming `fixtures/capture-cases.json`.

**Acceptance:** works fully in airplane mode on a supported device.

### Phase 3 — evals and hardening *(~1 day)*

Unit tests prove the resolver is right. They say nothing about whether the model
picks the right destination, and that is the part that will actually fail. So:

- **`evals/capture/cases.jsonl`** — ~40 utterances, deliberately including the
  ones that break things: *"text Jamie back re: the thing on the 3rd"*,
  *"remind me to call the dentist and also we need milk"*, *"I should really do
  the gutters at some point"*, *"mom's birthday is the 14th"*, a bare noun
  ("onions"), a compound with no separators, a misheard transcript.
- Scored on three axes independently — **item count**, **destination**,
  **resolved date** — because they fail for different reasons and averaging them
  hides that.
- A `npm run eval:capture` script, run manually before touching the prompt.
  Not in CI: it costs money and is non-deterministic.
- Publish the baseline in this doc when it exists. If destination accuracy is
  below ~85%, the honest move is to ship the sheet with the deterministic parser
  only and keep the model behind a flag.

---

## 8. Decisions I need from you

1. **Calendar events — Option B (route to the calendar, store nothing)?** This
   is the one that changes the product's shape. §2.
2. **Web inference — a stateless `/api/extract` function?** It's the first
   server-side code in the repo. The alternative is bring-your-own-key. §4.
3. **Should a dictated appointment also create a Task** so it appears on Today,
   or does it live only in the calendar? §2, middle path.

---

## 9. Risks

| Risk | Mitigation |
|---|---|
| Model misclassifies destinations often enough to feel annoying | The sheet makes every row a one-tap fix; the eval gate in Phase 3 decides whether the model ships at all |
| Weekday resolution wrong in the user's timezone | Resolver is pure and clock-injected, covered by the existing four-timezone matrix |
| Foundation Models entitlement turns out to be required | Verify before Phase 2 starts; cloud path already exists as the fallback |
| `/api/extract` gets abused as a free LLM proxy | Rate limit + Vercel BotID; it's a personal app with predictable traffic |
| Web and iOS extraction drift apart | Shared prompt file and shared golden fixtures, both consumed by CI on both sides |
| Transcript privacy | On-device on iOS. On web, explicit one-time consent, no server-side logging of transcripts, and it's text-only — audio never leaves the device on either platform |

---

## Appendix — what was ruled out, and why

Recording these so they don't get proposed again:

- **Chrome Prompt API as the web path** — desktop-only, ~4 GB model download.
  Fine as an optional enhancement; useless as a strategy for a phone app.
- **transformers.js / WebLLM in the browser** — no hard structural JSON
  guarantee at 0.5–1.5B, ~1–2 GB first load.
- **Web Speech API for dictation** — blocked in installed iOS PWAs, which is
  precisely how Tend is used. Would pass every test and fail every real user.
- **chrono-node** — unverified bundle size in a no-backend PWA, and unclear
  handling of the vague phrases this feature specifically needs. ~120 hand-
  written lines cover the rule table with no dependency.
- **Letting the model compute dates** — the documented weakest capability of
  small on-device models, and the one whose failures are least visible.
- **Auto-committing high-confidence items without the sheet** — this is the
  feature's central failure mode, not a nice-to-have guard rail.
