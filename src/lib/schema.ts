// Hand-written narrowing validators for everything that can come back in on
// import or rehydrate. Deliberately dependency-free (no zod) to keep the
// dependency list lean — see the settings-dialog / store review that flagged
// this.
//
// DESIGN CHOICE: fail the whole import rather than silently dropping
// individually-invalid rows. Dropping rows quietly is the same silent
// data-loss class of bug this file exists to fix — a user who imports a
// backup with one corrupted contact should see an error, not lose that
// contact (and every future import "succeeding" while quietly discarding
// data would be worse than a clear failure). Callers get every collected
// error so they can decide what to do (show them, ask the user to fix the
// file, etc).
import type { PersistableData } from "./store";
import type {
  AppEvent,
  AppSettings,
  Chore,
  Contact,
  GroceryItem,
  InteractionLog,
  Task,
} from "./types";

export type ValidationResult<T> =
  | { ok: true; value: T }
  | { ok: false; errors: string[] };

const MAX_REPORTED_ERRORS = 10;

type Errors = string[];

const TASK_CATEGORIES = ["errand", "call", "someday", "general"] as const;
const CONTEXTS = ["home", "phone", "out", "computer", "anywhere"] as const;
const EFFORTS = ["quick", "medium", "deep"] as const;
const TASK_STATUSES = ["open", "done"] as const;
const RELATIONSHIPS = ["family", "friend", "work", "other"] as const;
const INTERACTION_TYPES = ["call", "text", "in-person", "email", "other"] as const;
const EVENT_KINDS = ["task-done", "chore-done", "contact-logged"] as const;

function typeOf(v: unknown): string {
  if (v === null) return "null";
  if (Array.isArray(v)) return "array";
  return typeof v;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function str(
  obj: Record<string, unknown>,
  key: string,
  path: string,
  errors: Errors,
  required = true
) {
  const v = obj[key];
  if (v === undefined) {
    if (required) errors.push(`${path}.${key}: expected string, got undefined`);
    return;
  }
  if (typeof v !== "string") {
    errors.push(`${path}.${key}: expected string, got ${typeOf(v)}`);
  }
}

function bool(
  obj: Record<string, unknown>,
  key: string,
  path: string,
  errors: Errors,
  required = true
) {
  const v = obj[key];
  if (v === undefined) {
    if (required) errors.push(`${path}.${key}: expected boolean, got undefined`);
    return;
  }
  if (typeof v !== "boolean") {
    errors.push(`${path}.${key}: expected boolean, got ${typeOf(v)}`);
  }
}

function num(
  obj: Record<string, unknown>,
  key: string,
  path: string,
  errors: Errors,
  opts: { required?: boolean; positive?: boolean } = {}
) {
  const { required = true, positive = false } = opts;
  const v = obj[key];
  if (v === undefined) {
    if (required) errors.push(`${path}.${key}: expected number, got undefined`);
    return;
  }
  if (typeof v !== "number" || !Number.isFinite(v)) {
    errors.push(`${path}.${key}: expected number, got ${typeOf(v)}`);
    return;
  }
  if (positive && v <= 0) {
    errors.push(`${path}.${key}: expected a positive number, got ${v}`);
  }
}

function enumField(
  obj: Record<string, unknown>,
  key: string,
  path: string,
  values: readonly string[],
  errors: Errors,
  required = true
) {
  const v = obj[key];
  if (v === undefined) {
    if (required) {
      errors.push(`${path}.${key}: expected one of ${values.join("|")}, got undefined`);
    }
    return;
  }
  if (typeof v !== "string" || !(values as readonly string[]).includes(v)) {
    errors.push(`${path}.${key}: expected one of ${values.join("|")}, got ${JSON.stringify(v)}`);
  }
}

function validateTask(raw: unknown, path: string, errors: Errors) {
  if (!isRecord(raw)) {
    errors.push(`${path}: expected object, got ${typeOf(raw)}`);
    return;
  }
  str(raw, "id", path, errors);
  str(raw, "title", path, errors);
  str(raw, "notes", path, errors, false);
  enumField(raw, "category", path, TASK_CATEGORIES, errors);
  enumField(raw, "context", path, CONTEXTS, errors);
  enumField(raw, "effort", path, EFFORTS, errors);
  bool(raw, "important", path, errors);
  str(raw, "dueDate", path, errors, false);
  enumField(raw, "status", path, TASK_STATUSES, errors);
  str(raw, "completedAt", path, errors, false);
  str(raw, "createdAt", path, errors);
  str(raw, "snoozedUntil", path, errors, false);
}

function validateChore(raw: unknown, path: string, errors: Errors) {
  if (!isRecord(raw)) {
    errors.push(`${path}: expected object, got ${typeOf(raw)}`);
    return;
  }
  str(raw, "id", path, errors);
  str(raw, "title", path, errors);
  str(raw, "notes", path, errors, false);
  num(raw, "recurrenceDays", path, errors, { positive: true });
  str(raw, "lastDoneAt", path, errors, false);
  str(raw, "createdAt", path, errors);
  bool(raw, "archived", path, errors, false);
  str(raw, "snoozedUntil", path, errors, false);
}

function validateContact(raw: unknown, path: string, errors: Errors) {
  if (!isRecord(raw)) {
    errors.push(`${path}: expected object, got ${typeOf(raw)}`);
    return;
  }
  str(raw, "id", path, errors);
  str(raw, "name", path, errors);
  enumField(raw, "relationship", path, RELATIONSHIPS, errors);
  num(raw, "cadenceDays", path, errors, { positive: true });
  str(raw, "lastContactAt", path, errors, false);
  str(raw, "notes", path, errors, false);
  str(raw, "createdAt", path, errors);
  bool(raw, "archived", path, errors, false);
  str(raw, "snoozedUntil", path, errors, false);
  str(raw, "birthday", path, errors, false);
}

function validateInteraction(raw: unknown, path: string, errors: Errors) {
  if (!isRecord(raw)) {
    errors.push(`${path}: expected object, got ${typeOf(raw)}`);
    return;
  }
  str(raw, "id", path, errors);
  str(raw, "contactId", path, errors);
  str(raw, "date", path, errors);
  enumField(raw, "type", path, INTERACTION_TYPES, errors);
  str(raw, "note", path, errors, false);
}

function validateGrocery(raw: unknown, path: string, errors: Errors) {
  if (!isRecord(raw)) {
    errors.push(`${path}: expected object, got ${typeOf(raw)}`);
    return;
  }
  str(raw, "id", path, errors);
  str(raw, "name", path, errors);
  bool(raw, "checked", path, errors);
  str(raw, "createdAt", path, errors);
}

function validateEvent(raw: unknown, path: string, errors: Errors) {
  if (!isRecord(raw)) {
    errors.push(`${path}: expected object, got ${typeOf(raw)}`);
    return;
  }
  str(raw, "id", path, errors);
  enumField(raw, "kind", path, EVENT_KINDS, errors);
  str(raw, "refId", path, errors);
  str(raw, "label", path, errors);
  str(raw, "at", path, errors);
}

function validateUsualGroceryItem(raw: unknown, path: string, errors: Errors) {
  if (typeof raw !== "string") {
    errors.push(`${path}: expected string, got ${typeOf(raw)}`);
  }
}

function validateSettings(raw: unknown, errors: Errors): AppSettings {
  const path = "settings";
  const fallback: AppSettings = { todayBudget: 6, hasSeenWelcome: false };
  // Missing settings is fine (predates a field, or a very old export) — default it.
  if (raw === undefined) return fallback;
  if (!isRecord(raw)) {
    errors.push(`${path}: expected object, got ${typeOf(raw)}`);
    return fallback;
  }
  num(raw, "todayBudget", path, errors);
  bool(raw, "hasSeenWelcome", path, errors);
  return {
    todayBudget: typeof raw.todayBudget === "number" ? raw.todayBudget : fallback.todayBudget,
    hasSeenWelcome:
      typeof raw.hasSeenWelcome === "boolean" ? raw.hasSeenWelcome : fallback.hasSeenWelcome,
  };
}

/** Validates one top-level array field. Missing is fine (defaults to `[]` —
 * older exports predate `events`/`usualGroceryItems`); present-but-not-an-array
 * is an error. Each element is validated individually and errors accumulate
 * with a readable `key[index].field` path. */
function arrayField(
  input: Record<string, unknown>,
  key: string,
  errors: Errors,
  validateItem: (raw: unknown, path: string, errors: Errors) => void
): unknown[] {
  const value = input[key];
  if (value === undefined) return [];
  if (!Array.isArray(value)) {
    errors.push(`${key}: expected array, got ${typeOf(value)}`);
    return [];
  }
  value.forEach((item, i) => validateItem(item, `${key}[${i}]`, errors));
  return value;
}

export function parsePersistableData(input: unknown): ValidationResult<PersistableData> {
  const errors: Errors = [];

  if (!isRecord(input)) {
    return { ok: false, errors: [`payload: expected an object, got ${typeOf(input)}`] };
  }

  const tasks = arrayField(input, "tasks", errors, validateTask);
  const chores = arrayField(input, "chores", errors, validateChore);
  const contacts = arrayField(input, "contacts", errors, validateContact);
  const interactions = arrayField(input, "interactions", errors, validateInteraction);
  const groceries = arrayField(input, "groceries", errors, validateGrocery);
  const events = arrayField(input, "events", errors, validateEvent);
  const usualGroceryItems = arrayField(
    input,
    "usualGroceryItems",
    errors,
    validateUsualGroceryItem
  );
  const settings = validateSettings(input["settings"], errors);

  if (errors.length > 0) {
    const capped =
      errors.length > MAX_REPORTED_ERRORS
        ? [
            ...errors.slice(0, MAX_REPORTED_ERRORS),
            `…and ${errors.length - MAX_REPORTED_ERRORS} more`,
          ]
        : errors;
    return { ok: false, errors: capped };
  }

  return {
    ok: true,
    value: {
      tasks: tasks as Task[],
      chores: chores as Chore[],
      contacts: contacts as Contact[],
      interactions: interactions as InteractionLog[],
      groceries: groceries as GroceryItem[],
      usualGroceryItems: usualGroceryItems as string[],
      events: events as AppEvent[],
      settings,
    },
  };
}
