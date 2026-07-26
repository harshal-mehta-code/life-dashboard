import { describe, it, expect } from "vitest";
import { parsePersistableData } from "./schema";

function validPayload() {
  return {
    tasks: [
      {
        id: "t1",
        title: "Buy stamps",
        category: "errand",
        context: "out",
        effort: "quick",
        important: false,
        status: "open",
        createdAt: "2026-01-01T00:00:00Z",
      },
    ],
    chores: [
      {
        id: "c1",
        title: "Water plants",
        recurrenceDays: 7,
        createdAt: "2026-01-01T00:00:00Z",
      },
    ],
    contacts: [
      {
        id: "p1",
        name: "Sam",
        relationship: "friend",
        cadenceDays: 21,
        createdAt: "2026-01-01T00:00:00Z",
      },
    ],
    interactions: [
      { id: "i1", contactId: "p1", date: "2026-01-01T00:00:00Z", type: "call" },
    ],
    groceries: [
      { id: "g1", name: "Milk", checked: false, createdAt: "2026-01-01T00:00:00Z" },
    ],
    usualGroceryItems: ["Milk", "Eggs"],
    events: [
      { id: "e1", kind: "task-done", refId: "t1", label: "Buy stamps", at: "2026-01-01T00:00:00Z" },
    ],
    settings: { todayBudget: 6, hasSeenWelcome: true },
  };
}

describe("parsePersistableData", () => {
  it("accepts a fully valid payload", () => {
    const result = parsePersistableData(validPayload());
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.tasks).toHaveLength(1);
      expect(result.value.contacts[0].name).toBe("Sam");
      expect(result.value.settings).toEqual({ todayBudget: 6, hasSeenWelcome: true });
    }
  });

  it("rejects a non-object payload", () => {
    const result = parsePersistableData("just a string");
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors[0]).toMatch(/payload: expected an object/);
    }
  });

  it("defaults missing optional top-level arrays to [] (older exports predate them)", () => {
    const payload = validPayload() as Record<string, unknown>;
    delete payload.events;
    delete payload.usualGroceryItems;

    const result = parsePersistableData(payload);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.events).toEqual([]);
      expect(result.value.usualGroceryItems).toEqual([]);
    }
  });

  it("defaults missing settings to the app default", () => {
    const payload = validPayload() as Record<string, unknown>;
    delete payload.settings;

    const result = parsePersistableData(payload);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.settings).toEqual({ todayBudget: 6, hasSeenWelcome: false });
    }
  });

  it("fails when a present top-level key is not an array", () => {
    const payload = { ...validPayload(), contacts: "not an array" };
    const result = parsePersistableData(payload);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors).toContain("contacts: expected array, got string");
    }
  });

  it("fails when settings is present but not an object", () => {
    const payload = { ...validPayload(), settings: "nope" };
    const result = parsePersistableData(payload);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors[0]).toMatch(/^settings: expected object, got string/);
    }
  });

  describe("tasks", () => {
    it("catches a missing required field with a readable path", () => {
      const payload = validPayload();
      // @ts-expect-error deliberately malformed for the test
      delete payload.tasks[0].title;
      const result = parsePersistableData(payload);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.errors).toContain("tasks[0].title: expected string, got undefined");
      }
    });

    it("catches an invalid enum value with the actual value reported", () => {
      const payload = validPayload();
      payload.tasks[0].category = "urgent";
      const result = parsePersistableData(payload);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.errors[0]).toMatch(/tasks\[0\]\.category: expected one of/);
        expect(result.errors[0]).toContain('"urgent"');
      }
    });
  });

  describe("chores", () => {
    it("requires recurrenceDays to be a positive number", () => {
      const payload = validPayload();
      payload.chores[0].recurrenceDays = -3;
      const result = parsePersistableData(payload);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.errors).toContain("chores[0].recurrenceDays: expected a positive number, got -3");
      }
    });

    it("rejects a non-numeric recurrenceDays", () => {
      const payload = validPayload();
      // @ts-expect-error deliberately malformed for the test
      payload.chores[0].recurrenceDays = "weekly";
      const result = parsePersistableData(payload);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.errors).toContain("chores[0].recurrenceDays: expected number, got string");
      }
    });
  });

  describe("contacts", () => {
    it("catches an invalid relationship enum with the right path", () => {
      const payload = validPayload();
      payload.contacts[0].relationship = "coworker";
      const result = parsePersistableData(payload);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.errors[0]).toMatch(/^contacts\[0\]\.relationship: expected one of/);
      }
    });

    it("requires cadenceDays to be a positive number", () => {
      const payload = validPayload();
      // @ts-expect-error deliberately malformed for the test
      payload.contacts[0].cadenceDays = "weekly";
      const result = parsePersistableData(payload);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.errors).toContain("contacts[0].cadenceDays: expected number, got string");
      }
    });
  });

  describe("interactions", () => {
    it("catches an invalid interaction type", () => {
      const payload = validPayload();
      payload.interactions[0].type = "smoke-signal";
      const result = parsePersistableData(payload);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.errors[0]).toMatch(/^interactions\[0\]\.type: expected one of/);
      }
    });
  });

  describe("groceries", () => {
    it("requires checked to be a boolean", () => {
      const payload = validPayload();
      // @ts-expect-error deliberately malformed for the test
      payload.groceries[0].checked = "yes";
      const result = parsePersistableData(payload);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.errors).toContain("groceries[0].checked: expected boolean, got string");
      }
    });
  });

  describe("events", () => {
    it("catches an invalid event kind", () => {
      const payload = validPayload();
      payload.events[0].kind = "task-created";
      const result = parsePersistableData(payload);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.errors[0]).toMatch(/^events\[0\]\.kind: expected one of/);
      }
    });
  });

  describe("usualGroceryItems", () => {
    it("requires every entry to be a string", () => {
      const payload = { ...validPayload(), usualGroceryItems: ["Milk", 42] };
      const result = parsePersistableData(payload);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.errors).toContain("usualGroceryItems[1]: expected string, got number");
      }
    });
  });

  describe("settings", () => {
    it("requires todayBudget to be a finite number", () => {
      const payload = { ...validPayload(), settings: { todayBudget: "six", hasSeenWelcome: true } };
      const result = parsePersistableData(payload);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.errors).toContain("settings.todayBudget: expected number, got string");
      }
    });

    it("requires hasSeenWelcome to be a boolean", () => {
      const payload = { ...validPayload(), settings: { todayBudget: 6, hasSeenWelcome: "yes" } };
      const result = parsePersistableData(payload);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.errors).toContain("settings.hasSeenWelcome: expected boolean, got string");
      }
    });
  });

  it("caps the reported error list and notes how many more there were", () => {
    const payload = validPayload();
    payload.tasks = Array.from({ length: 15 }, (_, i) => ({
      id: `t${i}`,
      title: `Task ${i}`,
      category: "not-a-real-category",
      context: "out",
      effort: "quick",
      important: false,
      status: "open",
      createdAt: "2026-01-01T00:00:00Z",
    }));
    const result = parsePersistableData(payload);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors).toHaveLength(11);
      expect(result.errors[10]).toMatch(/^…and \d+ more$/);
    }
  });
});
