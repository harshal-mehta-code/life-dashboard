import XCTest
@testable import Tend

/// Hand-written cases ported from `src/lib/selectors.test.ts`, plus a fixture-driven parity test
/// (`testAgendaFixtureMatchesExpectedOrdering`) that loads `fixtures/agenda-cases.json` — the
/// file shared with the web app, see `fixtures/README.md` — and checks `Selectors.todayAgenda`
/// against it case by case. If that test fails, prefer re-deriving the fixture's `expected`
/// values from `src/lib/selectors.ts` over "fixing" this file to match whatever the code
/// currently does — the whole point is to catch accidental behavior drift.
final class SelectorsTests: XCTestCase {
    private let isoWithFraction: ISO8601DateFormatter = {
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return f
    }()

    override func setUp() {
        super.setUp()
        let fixedNow = isoWithFraction.date(from: "2026-07-20T12:00:00.000Z")!
        DateUtils.now = { fixedNow }
    }

    override func tearDown() {
        DateUtils.now = { Date() }
        super.tearDown()
    }

    // MARK: - Builders (mirror the `make*` helpers in selectors.test.ts)

    private func makeContact(
        id: String = "c1", name: String = "Mom", relationship: Relationship = .family,
        cadenceDays: Int = 7, lastContactAt: String? = nil, notes: String? = nil,
        createdAt: String = "2026-01-01T00:00:00.000Z", archived: Bool? = nil,
        snoozedUntil: String? = nil, birthday: String? = nil
    ) -> Contact {
        Contact(
            id: id, name: name, relationship: relationship, cadenceDays: cadenceDays,
            lastContactAt: lastContactAt, notes: notes, createdAt: createdAt, archived: archived,
            snoozedUntil: snoozedUntil, birthday: birthday
        )
    }

    private func makeChore(
        id: String = "ch1", title: String = "Water plants", notes: String? = nil,
        recurrenceDays: Int = 7, lastDoneAt: String? = nil,
        createdAt: String = "2026-01-01T00:00:00.000Z", archived: Bool? = nil,
        snoozedUntil: String? = nil
    ) -> Chore {
        Chore(
            id: id, title: title, notes: notes, recurrenceDays: recurrenceDays,
            lastDoneAt: lastDoneAt, createdAt: createdAt, archived: archived,
            snoozedUntil: snoozedUntil
        )
    }

    private func makeTask(
        id: String = "t1", title: String = "Buy stamps", notes: String? = nil,
        category: TaskCategory = .errand, context: TaskContext = .anywhere,
        effort: Effort = .quick, important: Bool = false, dueDate: String? = nil,
        status: String = "open", completedAt: String? = nil,
        createdAt: String = "2026-01-01T00:00:00.000Z", snoozedUntil: String? = nil
    ) -> TaskItem {
        TaskItem(
            id: id, title: title, notes: notes, category: category, context: context,
            effort: effort, important: important, dueDate: dueDate, status: status,
            completedAt: completedAt, createdAt: createdAt, snoozedUntil: snoozedUntil
        )
    }

    // MARK: - dueChores / upcomingChores

    func testDueChoresSurfacesAChoreWhoseRecurrenceHasElapsed() {
        let chore = makeChore(recurrenceDays: 7, lastDoneAt: "2026-07-01T00:00:00.000Z")
        let due = Selectors.dueChores([chore])
        XCTAssertEqual(due.count, 1)
        XCTAssertEqual(due[0].chore.id, "ch1")
    }

    func testExcludesAChoreThatIsNotDueYetAndListsItAsUpcomingInstead() {
        let chore = makeChore(recurrenceDays: 7, lastDoneAt: "2026-07-19T00:00:00.000Z")
        XCTAssertEqual(Selectors.dueChores([chore]).count, 0)
        XCTAssertEqual(Selectors.upcomingChores([chore]).count, 1)
    }

    func testDueChoresExcludesArchivedChores() {
        let chore = makeChore(lastDoneAt: "2026-07-01T00:00:00.000Z", archived: true)
        XCTAssertEqual(Selectors.dueChores([chore]).count, 0)
    }

    // MARK: - upcomingBirthdays

    func testUpcomingBirthdaysIncludesAContactWithinTheLeadWindow() {
        let contact = makeContact(birthday: "07-25")
        let result = Selectors.upcomingBirthdays([contact], leadDays: 7)
        XCTAssertEqual(result.count, 1)
        XCTAssertEqual(result[0].daysUntil, 5)
    }

    func testUpcomingBirthdaysExcludesAContactOutsideTheLeadWindow() {
        let contact = makeContact(birthday: "09-01")
        XCTAssertEqual(Selectors.upcomingBirthdays([contact], leadDays: 7).count, 0)
    }

    func testUpcomingBirthdaysExcludesArchivedContactsAndContactsWithoutABirthday() {
        let archived = makeContact(id: "a", archived: true, birthday: "07-21")
        let noBirthday = makeContact(id: "b")
        XCTAssertEqual(Selectors.upcomingBirthdays([archived, noBirthday], leadDays: 7).count, 0)
    }

    // MARK: - todayAgenda

    func testTodayAgendaMergesContactsChoresAndTasksAndCapsToTheBudget() {
        let contact = makeContact(cadenceDays: 7, lastContactAt: "2026-07-01T00:00:00.000Z")
        let chore = makeChore(recurrenceDays: 7, lastDoneAt: "2026-07-01T00:00:00.000Z")
        let task = makeTask(important: true)
        let agenda = Selectors.todayAgenda(contacts: [contact], chores: [chore], tasks: [task], budget: 2)
        XCTAssertEqual(agenda.count, 2)
    }

    func testTodayAgendaExcludesItemsSnoozedIntoTheFuture() {
        let contact = makeContact(
            cadenceDays: 7, lastContactAt: "2026-07-01T00:00:00.000Z", snoozedUntil: "2026-07-21"
        )
        let agenda = Selectors.todayAgenda(contacts: [contact], chores: [], tasks: [], budget: 10)
        XCTAssertEqual(agenda.count, 0)
    }

    func testTodayAgendaIncludesAnItemSnoozedIntoThePast() {
        let contact = makeContact(
            cadenceDays: 7, lastContactAt: "2026-07-01T00:00:00.000Z", snoozedUntil: "2026-07-19"
        )
        let agenda = Selectors.todayAgenda(contacts: [contact], chores: [], tasks: [], budget: 10)
        XCTAssertEqual(agenda.count, 1)
    }

    func testTodayAgendaDeduplicatesACadenceDueContactWithAnUpcomingBirthday() {
        let contact = makeContact(
            cadenceDays: 7, lastContactAt: "2026-07-01T00:00:00.000Z", birthday: "07-22"
        )
        let agenda = Selectors.todayAgenda(contacts: [contact], chores: [], tasks: [], budget: 10)
        XCTAssertEqual(agenda.count, 1)
        XCTAssertEqual(agenda[0].kind, "contact")
    }

    func testTodayAgendaSurfacesAnOverdueTaskAheadOfAMerelyImportantOne() {
        let overdue = makeTask(id: "overdue", important: false, dueDate: "2026-07-01")
        let important = makeTask(id: "important", important: true)
        let agenda = Selectors.todayAgenda(contacts: [], chores: [], tasks: [overdue, important], budget: 10)
        XCTAssertEqual(agenda.first?.id, "task-overdue")
    }

    func testTodayAgendaExcludesSomedayTasksAndAlreadyDoneTasks() {
        let someday = makeTask(id: "someday", category: .someday, important: true)
        let done = makeTask(id: "done", important: true, status: "done")
        let agenda = Selectors.todayAgenda(contacts: [], chores: [], tasks: [someday, done], budget: 10)
        XCTAssertEqual(agenda.count, 0)
    }

    func testTodayAgendaExcludesANonImportantTaskWhoseDueDateIsWeeksAway() {
        let farOut = makeTask(id: "far-out", important: false, dueDate: "2026-08-15")
        let agenda = Selectors.todayAgenda(contacts: [], chores: [], tasks: [farOut], budget: 10)
        XCTAssertEqual(agenda.count, 0)
    }

    func testTodayAgendaStillSurfacesAFarFutureDueTaskIfItIsMarkedImportant() {
        let farOut = makeTask(id: "far-out", important: true, dueDate: "2026-08-15")
        let agenda = Selectors.todayAgenda(contacts: [], chores: [], tasks: [farOut], budget: 10)
        XCTAssertEqual(agenda.count, 1)
    }

    func testTodayAgendaSurfacesATaskOnceItsDueDateIsWithinACoupleOfDays() {
        let soon = makeTask(id: "soon", important: false, dueDate: "2026-07-22")
        let agenda = Selectors.todayAgenda(contacts: [], chores: [], tasks: [soon], budget: 10)
        XCTAssertEqual(agenda.count, 1)
        XCTAssertEqual(agenda[0].id, "task-soon")
    }

    // MARK: - estimateAgendaMinutes

    func testEstimateAgendaMinutesSumsEffortBasedMinutesAcrossItemKinds() {
        let agenda: [AgendaItem] = [
            .task(makeTask(effort: .deep), score: 1),
            .chore(makeChore(), score: 1),
            .contact(makeContact(), score: 1, reason: nil, daysUntil: nil),
        ]
        XCTAssertEqual(Selectors.estimateAgendaMinutes(agenda), 40 + 10 + 5)
    }

    // MARK: - currentStreak

    private func event(_ at: String) -> AppEvent {
        AppEvent(id: at, kind: "task-done", refId: "x", label: "x", at: at)
    }

    func testCurrentStreakIsZeroWithNoEvents() {
        XCTAssertEqual(Selectors.currentStreak([]), 0)
    }

    func testCurrentStreakCountsConsecutiveDaysEndingToday() {
        let events = [
            event("2026-07-20T09:00:00.000Z"),
            event("2026-07-19T09:00:00.000Z"),
            event("2026-07-18T09:00:00.000Z"),
        ]
        XCTAssertEqual(Selectors.currentStreak(events), 3)
    }

    func testCurrentStreakStillCountsAStreakThatEndedYesterday() {
        let events = [event("2026-07-19T09:00:00.000Z"), event("2026-07-18T09:00:00.000Z")]
        XCTAssertEqual(Selectors.currentStreak(events), 2)
    }

    func testCurrentStreakIsZeroOnceThereIsAGapBeforeYesterday() {
        let events = [event("2026-07-17T09:00:00.000Z")]
        XCTAssertEqual(Selectors.currentStreak(events), 0)
    }

    // MARK: - Fixture-driven parity test (see fixtures/README.md)

    private struct FixtureExpectedItem: Decodable {
        var kind: String
        var id: String
    }

    private struct FixtureCase: Decodable {
        var name: String
        var description: String
        var now: String
        var budget: Int
        var contacts: [Contact]
        var chores: [Chore]
        var tasks: [TaskItem]
        var expected: [FixtureExpectedItem]
    }

    private struct FixtureFile: Decodable {
        var cases: [FixtureCase]
    }

    func testAgendaFixtureMatchesExpectedOrdering() throws {
        let bundle = Bundle(for: Self.self)
        guard let url = bundle.url(forResource: "agenda-cases", withExtension: "json") else {
            XCTFail(
                "Couldn't find agenda-cases.json in the test bundle. It should be bundled via " +
                "the TendTests target's `resources:` entry in ios/project.yml — check that " +
                "`xcodegen generate` picked it up, and that fixtures/agenda-cases.json exists."
            )
            return
        }

        let data = try Data(contentsOf: url)
        let file = try JSONDecoder().decode(FixtureFile.self, from: data)
        XCTAssertFalse(file.cases.isEmpty, "Fixture file loaded but contained no cases.")

        for testCase in file.cases {
            guard let now = isoWithFraction.date(from: testCase.now) else {
                XCTFail("Case \"\(testCase.name)\": couldn't parse `now` = \"\(testCase.now)\"")
                continue
            }
            DateUtils.now = { now }

            let agenda = Selectors.todayAgenda(
                contacts: testCase.contacts,
                chores: testCase.chores,
                tasks: testCase.tasks,
                budget: testCase.budget
            )

            // AgendaItem.id is already the composite "<kind>-<modelId>" form, so this directly
            // compares against the fixture's {kind, id} pairs without any translation.
            let actualIds = agenda.map { $0.id }
            let expectedIds = testCase.expected.map { "\($0.kind)-\($0.id)" }

            XCTAssertEqual(
                actualIds, expectedIds,
                "Case \"\(testCase.name)\": \(testCase.description)"
            )
        }
    }
}
