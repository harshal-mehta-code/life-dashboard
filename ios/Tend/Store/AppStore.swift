import Foundation
import Observation

/// Single source of truth for all app data, persisted as one JSON blob to UserDefaults under the
/// same key the web app's zustand `persist` middleware uses for localStorage:
/// `"life-dashboard-storage-v1"`. The on-disk *envelope* also matches zustand's shape —
/// `{ "state": { ...PersistableData fields... }, "version": 1 }` — via the private `Envelope`
/// type below, so this key is byte-for-byte what zustand would have written, which keeps a future
/// device-sync feature plausible.
///
/// NOTE: `exportJSON()` / `importData(_:)` further down are a *different*, user-facing backup
/// format — they read/write a bare `PersistableData` with no envelope, for the "Export data
/// (.json)" feature in Settings. Don't confuse the two: only the UserDefaults key below uses the
/// zustand envelope.
///
/// ## Load-failure invariant — do not weaken this
/// Bytes at `storageKey` are in exactly one of two states: **absent** (first run) or **present**.
///  - Absent → load seed data. This is the ONLY path that may load seed data.
///  - Present, decodes successfully → load it.
///  - Present, fails to decode → this is corruption or an unhandled schema change, *not* "no
///    data". Falling back to seed here would be silent data loss: seed data looks like plausible
///    real data (it's literally named "Mom", "Dad", "Sam"), the user would keep using the app,
///    and the very next `persist()` call would overwrite the only copy of whatever was actually
///    stored. Instead: the raw bytes are copied verbatim to a `"<storageKey>-corrupt-<timestamp>"`
///    backup key (left there for manual recovery — this class never deletes it), the in-memory
///    store loads **empty** (not seed, for the same reason), `persistSuspended` is set to `true`,
///    and `loadFailure` is set to a message the UI can surface. While `persistSuspended` is true,
///    `persist()` is a no-op, so nothing already on disk can be clobbered. The only way out is
///    `acknowledgeLoadFailureAndStartFresh()`, which requires an explicit call site (i.e. the user
///    tapping something), never an automatic one.
@Observable
final class AppStore {
    static let storageKey = "life-dashboard-storage-v1"
    private static let envelopeVersion = 1

    var tasks: [TaskItem]
    var chores: [Chore]
    var contacts: [Contact]
    var interactions: [InteractionLog]
    var groceries: [GroceryItem]
    var usualGroceryItems: [String]
    var events: [AppEvent]
    var settings: AppSettings

    /// Non-nil iff the bytes at `storageKey` were present but failed to decode. The UI is
    /// expected to surface this (see `RootTabView`) and let the user choose to
    /// `acknowledgeLoadFailureAndStartFresh()`. See the load-failure invariant doc above.
    var loadFailure: String?

    /// True while recovering from a load failure. `persist()` becomes a no-op in this state, so a
    /// half-populated (empty) in-memory model can never overwrite bytes that failed to parse.
    private(set) var persistSuspended = false

    private let defaults: UserDefaults

    /// On-disk wire format for `storageKey`, matching zustand's `persist` middleware envelope.
    private struct Envelope: Codable {
        var state: PersistableData
        var version: Int
    }

    init(defaults: UserDefaults = .standard) {
        self.defaults = defaults

        guard let data = defaults.data(forKey: Self.storageKey) else {
            // Genuinely nothing at this key — first run. The only place seed data may load from.
            let seed = Seed.makeInitialData()
            tasks = seed.tasks
            chores = seed.chores
            contacts = seed.contacts
            interactions = seed.interactions
            groceries = seed.groceries
            usualGroceryItems = seed.usualGroceryItems
            events = seed.events
            settings = seed.settings
            return
        }

        do {
            let envelope = try JSONDecoder().decode(Envelope.self, from: data)
            let decoded = envelope.state
            tasks = decoded.tasks
            chores = decoded.chores
            contacts = decoded.contacts
            interactions = decoded.interactions
            groceries = decoded.groceries
            usualGroceryItems = decoded.usualGroceryItems
            events = decoded.events
            settings = decoded.settings
        } catch {
            // Data WAS present and failed to decode. Never fall back to seed here — see the
            // load-failure invariant doc on this type for why.
            let backupKey = "\(Self.storageKey)-corrupt-\(Int(Date().timeIntervalSince1970))"
            defaults.set(data, forKey: backupKey)

            let empty = PersistableData.empty
            tasks = empty.tasks
            chores = empty.chores
            contacts = empty.contacts
            interactions = empty.interactions
            groceries = empty.groceries
            usualGroceryItems = empty.usualGroceryItems
            events = empty.events
            settings = empty.settings

            persistSuspended = true
            loadFailure = "Your saved data couldn't be read (\(error.localizedDescription)). " +
                "Nothing has been changed or overwritten — a copy of the raw file was kept under " +
                "the key \"\(backupKey)\" in app storage."
        }
    }

    /// Clears the load-failure state and resumes normal persistence, starting from an empty
    /// store. Call this only after the user has explicitly acknowledged the risk (e.g. tapped
    /// "Start Fresh" on the alert `RootTabView` shows while `loadFailure != nil`) — never
    /// automatically. The raw corrupt bytes backed up during `init` are left in UserDefaults
    /// under their `-corrupt-<timestamp>` key for manual recovery; this method does not touch them.
    func acknowledgeLoadFailureAndStartFresh() {
        loadFailure = nil
        persistSuspended = false
        persist()
    }

    private func persist() {
        // Suppressed while recovering from a load failure — see the invariant doc on this type.
        guard !persistSuspended else { return }
        let snapshot = PersistableData(
            tasks: tasks, chores: chores, contacts: contacts, interactions: interactions,
            groceries: groceries, usualGroceryItems: usualGroceryItems, events: events, settings: settings
        )
        let envelope = Envelope(state: snapshot, version: Self.envelopeVersion)
        guard let data = try? JSONEncoder().encode(envelope) else { return }
        defaults.set(data, forKey: Self.storageKey)
    }

    // MARK: - Tasks

    @discardableResult
    func addTask(title: String, notes: String? = nil, category: TaskCategory = .general, context: TaskContext = .anywhere, effort: Effort = .medium, important: Bool = false, dueDate: String? = nil) -> String {
        let id = UUID().uuidString
        let task = TaskItem(id: id, title: title, notes: notes, category: category, context: context, effort: effort, important: important, dueDate: dueDate, status: "open", completedAt: nil, createdAt: DateUtils.nowISO(), snoozedUntil: nil)
        tasks.insert(task, at: 0)
        persist()
        return id
    }

    func updateTask(_ id: String, _ mutate: (inout TaskItem) -> Void) {
        guard let idx = tasks.firstIndex(where: { $0.id == id }) else { return }
        mutate(&tasks[idx])
        persist()
    }

    func toggleTaskDone(_ id: String) {
        guard let idx = tasks.firstIndex(where: { $0.id == id }) else { return }
        let completing = tasks[idx].status == "open"
        if completing {
            tasks[idx].status = "done"
            tasks[idx].completedAt = DateUtils.nowISO()
            events.insert(AppEvent(id: UUID().uuidString, kind: "task-done", refId: id, label: tasks[idx].title, at: DateUtils.nowISO()), at: 0)
        } else {
            tasks[idx].status = "open"
            tasks[idx].completedAt = nil
        }
        persist()
    }

    func snoozeTask(_ id: String, until dateISO: String) {
        updateTask(id) { $0.snoozedUntil = dateISO }
    }

    func deleteTask(_ id: String) {
        tasks.removeAll { $0.id == id }
        persist()
    }

    func clearCompletedTasks() {
        tasks.removeAll { $0.status == "done" }
        persist()
    }

    // MARK: - Chores

    func addChore(title: String, notes: String? = nil, recurrenceDays: Int, lastDoneAt: String? = nil) {
        let chore = Chore(id: UUID().uuidString, title: title, notes: notes, recurrenceDays: recurrenceDays, lastDoneAt: lastDoneAt, createdAt: DateUtils.nowISO(), archived: nil, snoozedUntil: nil)
        chores.insert(chore, at: 0)
        persist()
    }

    func updateChore(_ id: String, _ mutate: (inout Chore) -> Void) {
        guard let idx = chores.firstIndex(where: { $0.id == id }) else { return }
        mutate(&chores[idx])
        persist()
    }

    func completeChore(_ id: String) {
        guard let idx = chores.firstIndex(where: { $0.id == id }) else { return }
        chores[idx].lastDoneAt = DateUtils.nowISO()
        events.insert(AppEvent(id: UUID().uuidString, kind: "chore-done", refId: id, label: chores[idx].title, at: DateUtils.nowISO()), at: 0)
        persist()
    }

    func snoozeChore(_ id: String, until dateISO: String) {
        updateChore(id) { $0.snoozedUntil = dateISO }
    }

    func deleteChore(_ id: String) {
        chores.removeAll { $0.id == id }
        persist()
    }

    // MARK: - Contacts

    func addContact(name: String, relationship: Relationship, cadenceDays: Int, notes: String? = nil, birthday: String? = nil) {
        let contact = Contact(id: UUID().uuidString, name: name, relationship: relationship, cadenceDays: cadenceDays, lastContactAt: nil, notes: notes, createdAt: DateUtils.nowISO(), archived: nil, snoozedUntil: nil, birthday: birthday)
        contacts.insert(contact, at: 0)
        persist()
    }

    func updateContact(_ id: String, _ mutate: (inout Contact) -> Void) {
        guard let idx = contacts.firstIndex(where: { $0.id == id }) else { return }
        mutate(&contacts[idx])
        persist()
    }

    func logContact(_ id: String, type: InteractionType, note: String? = nil) {
        guard let idx = contacts.firstIndex(where: { $0.id == id }) else { return }
        let date = DateUtils.nowISO()
        contacts[idx].lastContactAt = date
        interactions.insert(InteractionLog(id: UUID().uuidString, contactId: id, date: date, type: type, note: note), at: 0)
        events.insert(AppEvent(id: UUID().uuidString, kind: "contact-logged", refId: id, label: contacts[idx].name, at: date), at: 0)
        persist()
    }

    func snoozeContact(_ id: String, until dateISO: String) {
        updateContact(id) { $0.snoozedUntil = dateISO }
    }

    func deleteContact(_ id: String) {
        contacts.removeAll { $0.id == id }
        interactions.removeAll { $0.contactId == id }
        persist()
    }

    // MARK: - Groceries

    func addGroceryItem(_ name: String) {
        groceries.insert(GroceryItem(id: UUID().uuidString, name: name, checked: false, createdAt: DateUtils.nowISO()), at: 0)
        persist()
    }

    func toggleGroceryItem(_ id: String) {
        guard let idx = groceries.firstIndex(where: { $0.id == id }) else { return }
        groceries[idx].checked.toggle()
        persist()
    }

    func deleteGroceryItem(_ id: String) {
        groceries.removeAll { $0.id == id }
        persist()
    }

    func clearCheckedGroceries() {
        groceries.removeAll { $0.checked }
        persist()
    }

    func toggleUsualGroceryItem(_ name: String) {
        let key = name.trimmingCharacters(in: .whitespaces).lowercased()
        if let idx = usualGroceryItems.firstIndex(where: { $0.lowercased() == key }) {
            usualGroceryItems.remove(at: idx)
        } else {
            usualGroceryItems.append(name.trimmingCharacters(in: .whitespaces))
        }
        persist()
    }

    func addUsualToList(_ name: String) {
        let key = name.trimmingCharacters(in: .whitespaces).lowercased()
        if groceries.contains(where: { !$0.checked && $0.name.lowercased() == key }) {
            return
        }
        if let idx = groceries.firstIndex(where: { $0.checked && $0.name.lowercased() == key }) {
            groceries[idx].checked = false
            persist()
            return
        }
        groceries.insert(GroceryItem(id: UUID().uuidString, name: name.trimmingCharacters(in: .whitespaces), checked: false, createdAt: DateUtils.nowISO()), at: 0)
        persist()
    }

    // MARK: - Settings

    func updateSettings(_ mutate: (inout AppSettings) -> Void) {
        mutate(&settings)
        persist()
    }

    // MARK: - Backup

    func exportJSON() -> Data? {
        let snapshot = PersistableData(
            tasks: tasks, chores: chores, contacts: contacts, interactions: interactions,
            groceries: groceries, usualGroceryItems: usualGroceryItems, events: events, settings: settings
        )
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.prettyPrinted, .sortedKeys]
        return try? encoder.encode(snapshot)
    }

    func importData(_ data: PersistableData) {
        tasks = data.tasks
        chores = data.chores
        contacts = data.contacts
        interactions = data.interactions
        groceries = data.groceries
        usualGroceryItems = data.usualGroceryItems
        events = data.events
        settings = data.settings
        persist()
    }

    func resetToSeed() {
        importData(Seed.makeInitialData())
    }
}
