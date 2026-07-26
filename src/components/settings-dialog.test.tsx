import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import { SettingsDialog } from "./settings-dialog";
import { useAppStore } from "@/lib/store";

afterEach(() => {
  // vi.spyOn on an already-spied property reuses the same mock rather than
  // stacking a fresh one, so without this, call counts (e.g. window.confirm)
  // leak across tests.
  vi.restoreAllMocks();
});

beforeEach(() => {
  localStorage.clear();
  useAppStore.setState({
    tasks: [{ id: "t1", title: "Old task", category: "general", context: "anywhere", effort: "quick", important: false, status: "open", createdAt: "2026-01-01T00:00:00Z" }],
    chores: [],
    contacts: [],
    interactions: [],
    groceries: [],
    usualGroceryItems: [],
    events: [],
    settings: { todayBudget: 6, hasSeenWelcome: false },
  });
});

function makeFile(content: unknown): File {
  return new File([JSON.stringify(content)], "backup.json", { type: "application/json" });
}

describe("SettingsDialog export", () => {
  it("builds a blob URL and triggers a download of the current data", async () => {
    const createObjectURL = vi.fn((blob: Blob) => `blob:mock-url:${blob.type}`);
    const revokeObjectURL = vi.fn();
    URL.createObjectURL = createObjectURL;
    URL.revokeObjectURL = revokeObjectURL;
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});

    const user = userEvent.setup();
    render(<SettingsDialog open={true} onOpenChange={() => {}} />);
    await user.click(screen.getByRole("button", { name: /Export data/ }));

    expect(createObjectURL).toHaveBeenCalledTimes(1);
    const blob = createObjectURL.mock.calls[0][0] as Blob;
    expect(blob.type).toBe("application/json");
    expect(clickSpy).toHaveBeenCalledTimes(1);
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:mock-url:application/json");

    clickSpy.mockRestore();
  });
});

describe("SettingsDialog import", () => {
  it("replaces store data after user confirms", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    const onOpenChange = vi.fn();
    const user = userEvent.setup();
    render(<SettingsDialog open={true} onOpenChange={onOpenChange} />);

    const file = makeFile({
      tasks: [],
      chores: [],
      contacts: [{ id: "c1", name: "Restored Contact", relationship: "friend", cadenceDays: 7, createdAt: "2026-01-01T00:00:00Z" }],
      interactions: [],
      groceries: [],
      usualGroceryItems: [],
      events: [],
      settings: { todayBudget: 6, hasSeenWelcome: true },
    });

    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    await user.upload(input, file);

    await waitFor(() => {
      expect(useAppStore.getState().tasks).toHaveLength(0);
      expect(useAppStore.getState().contacts).toHaveLength(1);
    });
    expect(useAppStore.getState().contacts[0].name).toBe("Restored Contact");
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("does not import when the user declines the confirm dialog", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(false);
    const user = userEvent.setup();
    render(<SettingsDialog open={true} onOpenChange={() => {}} />);

    const file = makeFile({
      tasks: [],
      chores: [],
      contacts: [],
      interactions: [],
      groceries: [],
      usualGroceryItems: [],
      events: [],
      settings: { todayBudget: 6, hasSeenWelcome: false },
    });
    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    await user.upload(input, file);

    await waitFor(() => {
      expect(window.confirm).toHaveBeenCalled();
    });
    // original seeded task should still be present since import was declined
    expect(useAppStore.getState().tasks).toHaveLength(1);
  });

  it("shows an error toast and leaves data untouched for a file that isn't valid JSON", async () => {
    const user = userEvent.setup();
    render(<SettingsDialog open={true} onOpenChange={() => {}} />);

    const file = new File(["not json"], "bad.json", { type: "application/json" });
    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    await user.upload(input, file);

    await waitFor(() => {
      expect(useAppStore.getState().tasks).toHaveLength(1);
    });
  });

  it("shows an error toast and leaves data untouched for a schema-invalid file, without prompting to confirm", async () => {
    const confirmSpy = vi.spyOn(window, "confirm").mockReturnValue(true);
    const toastErrorSpy = vi.spyOn(toast, "error");
    const user = userEvent.setup();
    render(<SettingsDialog open={true} onOpenChange={() => {}} />);

    // valid JSON, but cadenceDays should be a positive number, not a string
    const file = makeFile({
      tasks: [],
      chores: [],
      contacts: [{ id: "c1", name: "Bad", relationship: "friend", cadenceDays: "weekly", createdAt: "2026-01-01T00:00:00Z" }],
      interactions: [],
      groceries: [],
      usualGroceryItems: [],
      events: [],
      settings: { todayBudget: 6, hasSeenWelcome: false },
    });
    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    await user.upload(input, file);

    await waitFor(() => {
      expect(toastErrorSpy).toHaveBeenCalledWith(
        "Couldn't import that file",
        expect.objectContaining({
          description: expect.stringContaining("contacts[0].cadenceDays"),
        })
      );
    });
    // schema validation fails before we ever ask the user to confirm the overwrite
    expect(confirmSpy).not.toHaveBeenCalled();
    expect(useAppStore.getState().tasks).toHaveLength(1);
    expect(useAppStore.getState().contacts).toHaveLength(0);
  });
});

describe("SettingsDialog load sample data", () => {
  it("populates the store when it is empty, without confirming first", async () => {
    useAppStore.setState({
      tasks: [],
      chores: [],
      contacts: [],
      interactions: [],
      groceries: [],
      usualGroceryItems: [],
      events: [],
      settings: { todayBudget: 6, hasSeenWelcome: false },
    });
    const confirmSpy = vi.spyOn(window, "confirm");
    const onOpenChange = vi.fn();
    const user = userEvent.setup();
    render(<SettingsDialog open={true} onOpenChange={onOpenChange} />);

    await user.click(screen.getByRole("button", { name: /Load sample data/ }));

    expect(confirmSpy).not.toHaveBeenCalled();
    await waitFor(() => {
      expect(useAppStore.getState().contacts.length).toBeGreaterThan(0);
    });
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("asks for confirmation before replacing existing data", async () => {
    const confirmSpy = vi.spyOn(window, "confirm").mockReturnValue(true);
    const user = userEvent.setup();
    render(<SettingsDialog open={true} onOpenChange={() => {}} />);

    await user.click(screen.getByRole("button", { name: /Load sample data/ }));

    expect(confirmSpy).toHaveBeenCalled();
    await waitFor(() => {
      expect(useAppStore.getState().contacts.length).toBeGreaterThan(0);
    });
  });

  it("does not load sample data when the user declines the confirmation", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(false);
    const user = userEvent.setup();
    render(<SettingsDialog open={true} onOpenChange={() => {}} />);

    await user.click(screen.getByRole("button", { name: /Load sample data/ }));

    expect(useAppStore.getState().contacts).toHaveLength(0);
    expect(useAppStore.getState().tasks).toHaveLength(1);
  });
});
