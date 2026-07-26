import { create } from "zustand";
import { persist } from "zustand/middleware";
import {
  AppEvent,
  AppSettings,
  Chore,
  Contact,
  Context,
  Effort,
  GroceryItem,
  InteractionLog,
  InteractionType,
  Task,
  TaskCategory,
} from "./types";
import { nowISO } from "./date-utils";
import { seedData } from "./seed";
import { parsePersistableData } from "./schema";

export const STORAGE_KEY = "life-dashboard-storage-v1";

function uid(): string {
  if (typeof crypto !== "undefined" && crypto.randomUUID) {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export interface PersistableData {
  tasks: Task[];
  chores: Chore[];
  contacts: Contact[];
  interactions: InteractionLog[];
  groceries: GroceryItem[];
  usualGroceryItems: string[];
  events: AppEvent[];
  settings: AppSettings;
}

function emptyPersistableData(): PersistableData {
  return {
    tasks: [],
    chores: [],
    contacts: [],
    interactions: [],
    groceries: [],
    usualGroceryItems: [],
    events: [],
    settings: { todayBudget: 6, hasSeenWelcome: false },
  };
}

interface AppState extends PersistableData {
  // Non-persisted: set when rehydrating from localStorage finds data that
  // fails validation (corrupt JSON or a shape that doesn't match the
  // schema). The raw bytes are preserved under a sibling `.corrupt.<ts>`
  // key rather than discarded; this just tells the UI what happened.
  loadError: string | null;

  /**
   * The state of the affected collections immediately *before* the last
   * destructive action, so an undo restores exact order rather than
   * re-appending rows. Transient — never persisted. Overwritten by each new
   * destructive action, so undo is one deep, which is what a toast affords.
   */
  lastDeleted: { label: string; snapshot: Partial<PersistableData> } | null;

  // tasks
  addTask: (input: {
    title: string;
    notes?: string;
    category?: TaskCategory;
    context?: Context;
    effort?: Effort;
    important?: boolean;
    dueDate?: string;
  }) => string;
  updateTask: (id: string, patch: Partial<Task>) => void;
  toggleTaskDone: (id: string) => void;
  snoozeTask: (id: string, untilDateISO: string) => void;
  undoLastDelete: () => void;
  deleteTask: (id: string) => void;
  clearCompletedTasks: () => void;

  // chores
  addChore: (input: {
    title: string;
    notes?: string;
    recurrenceDays: number;
    lastDoneAt?: string;
  }) => void;
  updateChore: (id: string, patch: Partial<Chore>) => void;
  completeChore: (id: string) => void;
  snoozeChore: (id: string, untilDateISO: string) => void;
  deleteChore: (id: string) => void;

  // contacts
  addContact: (input: {
    name: string;
    relationship: Contact["relationship"];
    cadenceDays: number;
    notes?: string;
    birthday?: string;
  }) => void;
  updateContact: (id: string, patch: Partial<Contact>) => void;
  logContact: (id: string, type: InteractionType, note?: string) => void;
  snoozeContact: (id: string, untilDateISO: string) => void;
  deleteContact: (id: string) => void;

  // groceries
  addGroceryItem: (name: string) => void;
  toggleGroceryItem: (id: string) => void;
  deleteGroceryItem: (id: string) => void;
  clearCheckedGroceries: () => void;
  toggleUsualGroceryItem: (name: string) => void;
  addUsualToList: (name: string) => void;

  // settings
  updateSettings: (patch: Partial<AppSettings>) => void;

  // backup
  importData: (data: PersistableData) => void;
  loadSampleData: () => void;
}

// Set by the custom `storage.getItem` below when the persisted bytes aren't
// even valid JSON (as opposed to valid JSON that fails schema validation,
// which is handled in `merge`). Read once by `merge` on the same
// synchronous hydration pass, then irrelevant.
let pendingLoadError: string | null = null;

function backupCorruptBytes(raw: string) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(`${STORAGE_KEY}.corrupt.${Date.now()}`, raw);
  } catch {
    // Best effort — if we can't write to localStorage there's nothing more
    // we can do here; the in-memory fallback state still applies.
  }
}

export const useAppStore = create<AppState>()(
  persist(
    (set) => ({
      ...emptyPersistableData(),
      loadError: null,
      lastDeleted: null,

      addTask: (input) => {
        const id = uid();
        set((state) => ({
          tasks: [
            {
              id,
              title: input.title,
              notes: input.notes,
              category: input.category ?? "general",
              context: input.context ?? "anywhere",
              effort: input.effort ?? "medium",
              important: input.important ?? false,
              dueDate: input.dueDate,
              status: "open",
              createdAt: nowISO(),
            },
            ...state.tasks,
          ],
        }));
        return id;
      },

      updateTask: (id, patch) =>
        set((state) => ({
          tasks: state.tasks.map((t) => (t.id === id ? { ...t, ...patch } : t)),
        })),

      toggleTaskDone: (id) =>
        set((state) => {
          const target = state.tasks.find((t) => t.id === id);
          const completing = target?.status === "open";
          return {
            tasks: state.tasks.map((t) =>
              t.id === id
                ? t.status === "open"
                  ? { ...t, status: "done", completedAt: nowISO() }
                  : { ...t, status: "open", completedAt: undefined }
                : t
            ),
            events:
              completing && target
                ? [
                    { id: uid(), kind: "task-done", refId: id, label: target.title, at: nowISO() },
                    ...state.events,
                  ]
                : state.events,
          };
        }),

      snoozeTask: (id, untilDateISO) =>
        set((state) => ({
          tasks: state.tasks.map((t) =>
            t.id === id ? { ...t, snoozedUntil: untilDateISO } : t
          ),
        })),

      undoLastDelete: () =>
        set((state) =>
          state.lastDeleted
            ? { ...state.lastDeleted.snapshot, lastDeleted: null }
            : {}
        ),

      deleteTask: (id) =>
        set((state) => ({
          tasks: state.tasks.filter((t) => t.id !== id),
          lastDeleted: {
            label: state.tasks.find((t) => t.id === id)?.title ?? "task",
            snapshot: { tasks: state.tasks },
          },
        })),

      clearCompletedTasks: () =>
        set((state) => {
          const cleared = state.tasks.filter((t) => t.status === "done").length;
          return {
            tasks: state.tasks.filter((t) => t.status !== "done"),
            lastDeleted: {
              label: `${cleared} completed task${cleared === 1 ? "" : "s"}`,
              snapshot: { tasks: state.tasks },
            },
          };
        }),

      addChore: (input) =>
        set((state) => ({
          chores: [
            {
              id: uid(),
              title: input.title,
              notes: input.notes,
              recurrenceDays: input.recurrenceDays,
              lastDoneAt: input.lastDoneAt,
              createdAt: nowISO(),
            },
            ...state.chores,
          ],
        })),

      updateChore: (id, patch) =>
        set((state) => ({
          chores: state.chores.map((c) => (c.id === id ? { ...c, ...patch } : c)),
        })),

      completeChore: (id) =>
        set((state) => {
          const target = state.chores.find((c) => c.id === id);
          return {
            chores: state.chores.map((c) =>
              c.id === id ? { ...c, lastDoneAt: nowISO() } : c
            ),
            events: target
              ? [
                  { id: uid(), kind: "chore-done", refId: id, label: target.title, at: nowISO() },
                  ...state.events,
                ]
              : state.events,
          };
        }),

      snoozeChore: (id, untilDateISO) =>
        set((state) => ({
          chores: state.chores.map((c) =>
            c.id === id ? { ...c, snoozedUntil: untilDateISO } : c
          ),
        })),

      deleteChore: (id) =>
        set((state) => ({
          chores: state.chores.filter((c) => c.id !== id),
          lastDeleted: {
            label: state.chores.find((c) => c.id === id)?.title ?? "chore",
            snapshot: { chores: state.chores },
          },
        })),

      addContact: (input) =>
        set((state) => ({
          contacts: [
            {
              id: uid(),
              name: input.name,
              relationship: input.relationship,
              cadenceDays: input.cadenceDays,
              notes: input.notes,
              birthday: input.birthday,
              createdAt: nowISO(),
            },
            ...state.contacts,
          ],
        })),

      updateContact: (id, patch) =>
        set((state) => ({
          contacts: state.contacts.map((c) =>
            c.id === id ? { ...c, ...patch } : c
          ),
        })),

      logContact: (id, type, note) =>
        set((state) => {
          const date = nowISO();
          const target = state.contacts.find((c) => c.id === id);
          return {
            contacts: state.contacts.map((c) =>
              c.id === id ? { ...c, lastContactAt: date } : c
            ),
            interactions: [
              { id: uid(), contactId: id, date, type, note },
              ...state.interactions,
            ],
            events: target
              ? [
                  { id: uid(), kind: "contact-logged", refId: id, label: target.name, at: date },
                  ...state.events,
                ]
              : state.events,
          };
        }),

      snoozeContact: (id, untilDateISO) =>
        set((state) => ({
          contacts: state.contacts.map((c) =>
            c.id === id ? { ...c, snoozedUntil: untilDateISO } : c
          ),
        })),

      // Deleting a person also deletes every interaction ever logged with
      // them — the most irreversible thing in the app, and until now it
      // happened on a single unconfirmed tap. The snapshot covers both.
      deleteContact: (id) =>
        set((state) => ({
          contacts: state.contacts.filter((c) => c.id !== id),
          interactions: state.interactions.filter((i) => i.contactId !== id),
          lastDeleted: {
            label: state.contacts.find((c) => c.id === id)?.name ?? "contact",
            snapshot: { contacts: state.contacts, interactions: state.interactions },
          },
        })),

      addGroceryItem: (name) =>
        set((state) => ({
          groceries: [
            { id: uid(), name, checked: false, createdAt: nowISO() },
            ...state.groceries,
          ],
        })),

      toggleGroceryItem: (id) =>
        set((state) => ({
          groceries: state.groceries.map((g) =>
            g.id === id ? { ...g, checked: !g.checked } : g
          ),
        })),

      deleteGroceryItem: (id) =>
        set((state) => ({
          groceries: state.groceries.filter((g) => g.id !== id),
          lastDeleted: {
            label: state.groceries.find((g) => g.id === id)?.name ?? "item",
            snapshot: { groceries: state.groceries },
          },
        })),

      clearCheckedGroceries: () =>
        set((state) => {
          const cleared = state.groceries.filter((g) => g.checked).length;
          return {
            groceries: state.groceries.filter((g) => !g.checked),
            lastDeleted: {
              label: `${cleared} item${cleared === 1 ? "" : "s"}`,
              snapshot: { groceries: state.groceries },
            },
          };
        }),

      toggleUsualGroceryItem: (name) =>
        set((state) => {
          const key = name.trim().toLowerCase();
          const exists = state.usualGroceryItems.some((u) => u.toLowerCase() === key);
          return {
            usualGroceryItems: exists
              ? state.usualGroceryItems.filter((u) => u.toLowerCase() !== key)
              : [...state.usualGroceryItems, name.trim()],
          };
        }),

      addUsualToList: (name) =>
        set((state) => {
          const key = name.trim().toLowerCase();
          const uncheckedMatch = state.groceries.find(
            (g) => !g.checked && g.name.toLowerCase() === key
          );
          if (uncheckedMatch) return {};
          const checkedMatch = state.groceries.find(
            (g) => g.checked && g.name.toLowerCase() === key
          );
          if (checkedMatch) {
            return {
              groceries: state.groceries.map((g) =>
                g.id === checkedMatch.id ? { ...g, checked: false } : g
              ),
            };
          }
          return {
            groceries: [
              { id: uid(), name: name.trim(), checked: false, createdAt: nowISO() },
              ...state.groceries,
            ],
          };
        }),

      updateSettings: (patch) =>
        set((state) => ({ settings: { ...state.settings, ...patch } })),

      // Defense-in-depth: the settings dialog already validates before
      // calling this, but importData is an exported store action other
      // callers could reach directly, so it validates again rather than
      // trusting the caller.
      importData: (data) => {
        const result = parsePersistableData(data);
        if (!result.ok) {
          console.error("importData: rejected invalid payload", result.errors);
          return;
        }
        set(() => ({ ...result.value, loadError: null }));
      },

      loadSampleData: () =>
        set(() => ({
          tasks: seedData.tasks,
          chores: seedData.chores,
          contacts: seedData.contacts,
          interactions: seedData.interactions,
          groceries: seedData.groceries,
          usualGroceryItems: [],
          events: [],
          settings: { todayBudget: 6, hasSeenWelcome: false },
          loadError: null,
        })),
    }),
    {
      name: STORAGE_KEY,
      // Bump this whenever PersistableData's shape changes in a way that
      // needs a transform on read (e.g. a field renamed or restructured).
      // `migrate` below is the only place allowed to reshape old data —
      // never mutate `persisted` in place, always return a new object.
      // Add a `case fromVersion === N:` branch per past version; this is a
      // documented no-op today because the shape hasn't changed since v1.
      version: 1,
      // Nothing touches localStorage until <StoreHydration> asks it to, so the
      // prerendered HTML and the first client render agree by construction
      // instead of by a `mounted` boolean copy-pasted into every page.
      skipHydration: true,
      migrate: (persisted) => persisted as PersistableData,
      // Custom storage so we can tell "no data yet" apart from "data that
      // isn't valid JSON" — the default JSON storage would let a JSON.parse
      // exception propagate, which loses the raw bytes. Guard all
      // window/localStorage access: this module is imported by prerendered
      // pages, which run with no `window`.
      storage: {
        getItem: (name) => {
          if (typeof window === "undefined") return null;
          const raw = window.localStorage.getItem(name);
          if (raw == null) return null;
          try {
            return JSON.parse(raw);
          } catch {
            pendingLoadError =
              "Your saved data couldn't be read (it wasn't valid JSON). A backup of the original file was kept in your browser storage, and Tend has started fresh.";
            backupCorruptBytes(raw);
            return null;
          }
        },
        setItem: (name, value) => {
          if (typeof window === "undefined") return;
          window.localStorage.setItem(name, JSON.stringify(value));
        },
        removeItem: (name) => {
          if (typeof window === "undefined") return;
          window.localStorage.removeItem(name);
        },
      },
      // Only persist the actual data, never `loadError` (transient, derived
      // at hydration time) or the action functions (which JSON.stringify
      // would drop anyway, but being explicit here documents intent).
      partialize: (state) => ({
        tasks: state.tasks,
        chores: state.chores,
        contacts: state.contacts,
        interactions: state.interactions,
        groceries: state.groceries,
        usualGroceryItems: state.usualGroceryItems,
        events: state.events,
        settings: state.settings,
      }),
      merge: (persistedState, currentState) => {
        if (persistedState === undefined) {
          // Either genuinely first run, or the custom storage above already
          // caught invalid JSON and recorded it in `pendingLoadError`.
          const loadError = pendingLoadError;
          pendingLoadError = null;
          return { ...currentState, loadError };
        }
        const result = parsePersistableData(persistedState);
        if (!result.ok) {
          if (typeof window !== "undefined") {
            try {
              const raw = window.localStorage.getItem(STORAGE_KEY);
              if (raw != null) backupCorruptBytes(raw);
            } catch {
              // best effort
            }
          }
          const [first, ...rest] = result.errors;
          const summary = rest.length > 0 ? `${first} (+${rest.length} more)` : first;
          return {
            ...currentState,
            ...emptyPersistableData(),
            loadError: `Your saved data looked corrupted and couldn't be loaded: ${summary}. A backup of the original file was kept in your browser storage, and Tend has started fresh.`,
          };
        }
        return { ...currentState, ...result.value, loadError: null };
      },
    }
  )
);
