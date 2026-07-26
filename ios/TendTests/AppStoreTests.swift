import XCTest
@testable import Tend

/// Covers the load-failure invariant fixed in this change: a decode failure on data that IS
/// present must never be treated as "no data" and silently replaced with seed data. See the
/// doc comment on `AppStore` for the full invariant.
final class AppStoreTests: XCTestCase {
    private var suiteName: String!
    private var defaults: UserDefaults!

    override func setUp() {
        super.setUp()
        suiteName = "AppStoreTests-\(UUID().uuidString)"
        defaults = UserDefaults(suiteName: suiteName)
    }

    override func tearDown() {
        defaults.removePersistentDomain(forName: suiteName)
        defaults = nil
        suiteName = nil
        super.tearDown()
    }

    // MARK: - First run (genuinely no data)

    func testFirstRunWithNoStoredDataLoadsSeedData() {
        let store = AppStore(defaults: defaults)
        XCTAssertNil(store.loadFailure)
        XCTAssertFalse(store.persistSuspended)
        // Seed data is non-empty and recognizably the demo content.
        XCTAssertFalse(store.contacts.isEmpty)
        XCTAssertTrue(store.contacts.contains { $0.name == "Mom" })
    }

    // MARK: - Successful decode of present data

    func testValidEnvelopeDataDecodesCorrectly() {
        let contact = Contact(
            id: "real-contact", name: "A Real Person", relationship: .friend, cadenceDays: 14,
            lastContactAt: nil, notes: nil, createdAt: "2026-01-01T00:00:00.000Z", archived: nil,
            snoozedUntil: nil, birthday: nil
        )
        let payload = PersistableData(
            tasks: [], chores: [], contacts: [contact], interactions: [], groceries: [],
            usualGroceryItems: [], events: [], settings: AppSettings(todayBudget: 4, hasSeenWelcome: true)
        )
        writeEnvelope(state: payload, version: 1)

        let store = AppStore(defaults: defaults)

        XCTAssertNil(store.loadFailure)
        XCTAssertFalse(store.persistSuspended)
        XCTAssertEqual(store.contacts.map(\.id), ["real-contact"])
        XCTAssertEqual(store.settings.todayBudget, 4)
    }

    // MARK: - The critical case: present data that fails to decode

    func testCorruptPresentDataNeverFallsBackToSeedAndSuspendsWrites() {
        // Simulate a real user's data that's present but unreadable — e.g. a field was renamed,
        // or the bytes are truncated. This is deliberately NOT "no data at the key".
        let garbage = Data("{ this is not valid PersistableData json at all".utf8)
        defaults.set(garbage, forKey: AppStore.storageKey)

        let store = AppStore(defaults: defaults)

        // Must NOT look like seed data — seed data would be indistinguishable from a fresh
        // install and the user would build on top of it, unaware anything was lost.
        XCTAssertTrue(store.contacts.isEmpty)
        XCTAssertTrue(store.tasks.isEmpty)
        XCTAssertTrue(store.chores.isEmpty)
        XCTAssertFalse(store.contacts.contains { $0.name == "Mom" })

        // The failure must be surfaced, not silently swallowed.
        XCTAssertNotNil(store.loadFailure)
        XCTAssertTrue(store.persistSuspended)

        // The original bytes at storageKey must be untouched.
        XCTAssertEqual(defaults.data(forKey: AppStore.storageKey), garbage)

        // A backup of the raw corrupt bytes must exist under a derived key.
        let backupKeys = defaults.dictionaryRepresentation().keys.filter {
            $0.hasPrefix("\(AppStore.storageKey)-corrupt-")
        }
        XCTAssertEqual(backupKeys.count, 1)
        XCTAssertEqual(defaults.data(forKey: backupKeys[0]), garbage)
    }

    func testWritesAreSuppressedWhilePersistSuspendedSoCorruptDataIsNeverOverwritten() {
        let garbage = Data("not json".utf8)
        defaults.set(garbage, forKey: AppStore.storageKey)

        let store = AppStore(defaults: defaults)
        XCTAssertTrue(store.persistSuspended)

        // Any mutating call would normally call persist(); confirm the original bytes at
        // storageKey survive it untouched even after a mutation is attempted.
        store.addContact(name: "New Person", relationship: .friend, cadenceDays: 7)

        XCTAssertEqual(defaults.data(forKey: AppStore.storageKey), garbage)
    }

    func testAcknowledgingTheLoadFailureClearsItAndResumesPersistence() {
        let garbage = Data("not json".utf8)
        defaults.set(garbage, forKey: AppStore.storageKey)

        let store = AppStore(defaults: defaults)
        XCTAssertTrue(store.persistSuspended)

        store.acknowledgeLoadFailureAndStartFresh()

        XCTAssertNil(store.loadFailure)
        XCTAssertFalse(store.persistSuspended)

        // persist() should now actually run and overwrite the old (corrupt) bytes.
        let dataAfterAck = defaults.data(forKey: AppStore.storageKey)
        XCTAssertNotEqual(dataAfterAck, garbage)
        XCTAssertNotNil(dataAfterAck)

        // The corrupt backup must still be there — acknowledging does not delete it.
        let backupKeys = defaults.dictionaryRepresentation().keys.filter {
            $0.hasPrefix("\(AppStore.storageKey)-corrupt-")
        }
        XCTAssertEqual(backupKeys.count, 1)
    }

    // MARK: - Persisted envelope shape matches zustand's `persist` middleware

    func testPersistWritesAZustandShapedEnvelope() {
        let store = AppStore(defaults: defaults) // first run -> seed data
        store.addGroceryItem("Milk") // any mutator triggers persist()

        guard let data = defaults.data(forKey: AppStore.storageKey) else {
            XCTFail("Expected data at storageKey after a mutation")
            return
        }
        let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any]
        XCTAssertNotNil(json?["state"], "Envelope should have a top-level \"state\" key, matching zustand persist")
        XCTAssertNotNil(json?["version"], "Envelope should have a top-level \"version\" key, matching zustand persist")
        let state = json?["state"] as? [String: Any]
        XCTAssertNotNil(state?["groceries"], "PersistableData fields should live under \"state\"")
    }

    // MARK: - Helpers

    private func writeEnvelope(state: PersistableData, version: Int) {
        struct Envelope: Encodable {
            var state: PersistableData
            var version: Int
        }
        let data = try! JSONEncoder().encode(Envelope(state: state, version: version))
        defaults.set(data, forKey: AppStore.storageKey)
    }
}
