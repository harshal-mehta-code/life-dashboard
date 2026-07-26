import XCTest
@testable import Tend

/// Ported 1:1 from the web app's `src/lib/date-utils.test.ts`, using the same fixed "now"
/// (2026-07-20T12:00:00Z) so the expected values here can be cross-checked against that file.
final class DateUtilsTests: XCTestCase {
    private let isoWithFraction: ISO8601DateFormatter = {
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime]
        return f
    }()

    override func setUp() {
        super.setUp()
        let fixedNow = isoWithFraction.date(from: "2026-07-20T12:00:00Z")!
        DateUtils.now = { fixedNow }
    }

    override func tearDown() {
        DateUtils.now = { Date() }
        super.tearDown()
    }

    // MARK: - todayDateISO

    func testTodayDateISOReturnsFixedDate() {
        XCTAssertEqual(DateUtils.todayDateISO(), "2026-07-20")
    }

    // MARK: - addDaysISO

    func testAddDaysISOAddsPositiveDays() {
        XCTAssertEqual(DateUtils.addDaysISO("2026-07-20", 5), "2026-07-25")
    }

    func testAddDaysISOSubtractsWithNegativeDays() {
        XCTAssertEqual(DateUtils.addDaysISO("2026-07-20", -1), "2026-07-19")
    }

    func testAddDaysISOCrossesAMonthBoundary() {
        XCTAssertEqual(DateUtils.addDaysISO("2026-07-31", 1), "2026-08-01")
    }

    // MARK: - daysSince

    func testDaysSinceIsZeroForToday() {
        XCTAssertEqual(DateUtils.daysSince("2026-07-20"), 0)
    }

    func testDaysSinceIsPositiveForAPastDate() {
        XCTAssertEqual(DateUtils.daysSince("2026-07-10"), 10)
    }

    func testDaysSinceIsNegativeForAFutureDate() {
        XCTAssertEqual(DateUtils.daysSince("2026-07-25"), -5)
    }

    // MARK: - isPastOrToday

    func testIsPastOrTodayIsTrueForToday() {
        XCTAssertTrue(DateUtils.isPastOrToday("2026-07-20"))
    }

    func testIsPastOrTodayIsTrueForAPastDate() {
        XCTAssertTrue(DateUtils.isPastOrToday("2026-07-01"))
    }

    func testIsPastOrTodayIsFalseForAFutureDate() {
        XCTAssertFalse(DateUtils.isPastOrToday("2026-07-21"))
    }

    // MARK: - isToday

    func testIsTodayMatchesTodaysDate() {
        XCTAssertTrue(DateUtils.isToday("2026-07-20"))
        XCTAssertFalse(DateUtils.isToday("2026-07-19"))
    }

    // MARK: - relativeDueLabel

    func testRelativeDueLabelFormatsRelativeToToday() {
        XCTAssertEqual(DateUtils.relativeDueLabel("2026-07-20"), "today")
        XCTAssertEqual(DateUtils.relativeDueLabel("2026-07-21"), "tomorrow")
        XCTAssertEqual(DateUtils.relativeDueLabel("2026-07-25"), "in 5 days")
        XCTAssertEqual(DateUtils.relativeDueLabel("2026-07-19"), "yesterday")
        XCTAssertEqual(DateUtils.relativeDueLabel("2026-07-15"), "5 days overdue")
    }

    // MARK: - gentleDueLabel

    func testGentleDueLabelNeverBlames() {
        XCTAssertEqual(DateUtils.gentleDueLabel("2026-07-01"), "when you can")
    }

    func testGentleDueLabelFormatsNearTermDates() {
        XCTAssertEqual(DateUtils.gentleDueLabel("2026-07-20"), "today")
        XCTAssertEqual(DateUtils.gentleDueLabel("2026-07-21"), "tomorrow")
        XCTAssertEqual(DateUtils.gentleDueLabel("2026-07-25"), "in 5 days")
    }

    // MARK: - relativeSinceLabel

    func testRelativeSinceLabelIsNeverForNil() {
        XCTAssertEqual(DateUtils.relativeSinceLabel(nil), "never")
    }

    func testRelativeSinceLabelFormatsVariants() {
        // Noon UTC (not midnight) so this is robust to non-UTC local timezones: a midnight-UTC
        // instant falls on the *previous* local calendar day west of UTC, which would shift every
        // one of these expectations by a day. See fixtures/README.md for the same convention.
        XCTAssertEqual(DateUtils.relativeSinceLabel("2026-07-20T12:00:00Z"), "today")
        XCTAssertEqual(DateUtils.relativeSinceLabel("2026-07-19T12:00:00Z"), "yesterday")
        XCTAssertEqual(DateUtils.relativeSinceLabel("2026-07-13T12:00:00Z"), "7 days ago")
        XCTAssertEqual(DateUtils.relativeSinceLabel("2026-06-20T12:00:00Z"), "4 weeks ago")
        XCTAssertEqual(DateUtils.relativeSinceLabel("2026-04-20T12:00:00Z"), "3 months ago")
    }

    // MARK: - daysUntilAnnual

    func testDaysUntilAnnualReturnsNilForMalformedInput() {
        XCTAssertNil(DateUtils.daysUntilAnnual("not-a-date"))
        XCTAssertNil(DateUtils.daysUntilAnnual("2026-07-20"))
    }

    func testDaysUntilAnnualIsZeroForTodaysDate() {
        XCTAssertEqual(DateUtils.daysUntilAnnual("07-20"), 0)
    }

    func testDaysUntilAnnualCountsForwardWithinTheSameYear() {
        XCTAssertEqual(DateUtils.daysUntilAnnual("07-25"), 5)
    }

    func testDaysUntilAnnualWrapsToNextYearOnceTheDateHasPassed() {
        // Fixed "now" is 2026-07-20, so 07-01 already passed this year.
        // 2027-07-01 is 346 days after 2026-07-20.
        XCTAssertEqual(DateUtils.daysUntilAnnual("07-01"), 346)
    }

    // MARK: - formatCadence

    func testFormatCadence() {
        XCTAssertEqual(DateUtils.formatCadence(1), "daily")
        XCTAssertEqual(DateUtils.formatCadence(7), "weekly")
        XCTAssertEqual(DateUtils.formatCadence(14), "every 2 weeks")
        XCTAssertEqual(DateUtils.formatCadence(30), "monthly")
        XCTAssertEqual(DateUtils.formatCadence(90), "every 3 months")
        XCTAssertEqual(DateUtils.formatCadence(21), "every 3 weeks")
        XCTAssertEqual(DateUtils.formatCadence(5), "every 5 days")
    }
}
