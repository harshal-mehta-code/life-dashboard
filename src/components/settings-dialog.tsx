"use client";

import { useRef } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { todayDateISO } from "@/lib/date-utils";
import { useAppStore } from "@/lib/store";
import { parsePersistableData } from "@/lib/schema";
import { toast } from "sonner";
import { Download, Upload, Sparkles } from "lucide-react";

export function SettingsDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const importData = useAppStore((s) => s.importData);
  const loadSampleData = useAppStore((s) => s.loadSampleData);
  const isEmpty = useAppStore(
    (s) =>
      s.tasks.length === 0 &&
      s.chores.length === 0 &&
      s.contacts.length === 0 &&
      s.groceries.length === 0 &&
      s.usualGroceryItems.length === 0 &&
      s.events.length === 0
  );

  const exportData = () => {
    const state = useAppStore.getState();
    const payload = {
      tasks: state.tasks,
      chores: state.chores,
      contacts: state.contacts,
      interactions: state.interactions,
      groceries: state.groceries,
      usualGroceryItems: state.usualGroceryItems,
      events: state.events,
      settings: state.settings,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `tend-backup-${todayDateISO()}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    toast.success("Exported", { description: "Saved as a .json file." });
  };

  const handleFile = (file: File) => {
    const reader = new FileReader();
    reader.onload = () => {
      let parsed: unknown;
      try {
        parsed = JSON.parse(reader.result as string);
      } catch {
        toast.error("Couldn't read that file", {
          description: "Make sure it's a Tend export .json file.",
        });
        return;
      }

      const result = parsePersistableData(parsed);
      if (!result.ok) {
        const [first, ...rest] = result.errors;
        toast.error("Couldn't import that file", {
          description:
            rest.length > 0 ? `${first} (+${rest.length} more)` : first,
        });
        return;
      }

      const confirmed = window.confirm(
        "This replaces everything currently in Tend with this backup. Continue?"
      );
      if (!confirmed) return;
      importData(result.value);
      toast.success("Restored", { description: "Your data has been imported." });
      onOpenChange(false);
    };
    reader.readAsText(file);
  };

  const handleLoadSampleData = () => {
    if (!isEmpty) {
      const confirmed = window.confirm(
        "This replaces everything currently in Tend with sample data. Continue?"
      );
      if (!confirmed) return;
    }
    loadSampleData();
    toast.success("Sample data loaded", {
      description: "A few example tasks, chores, and contacts to explore Tend with.",
    });
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>Your data</DialogTitle>
          <DialogDescription>
            Everything lives on this device only, for now. Export a backup, or
            restore one on a new device.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-2">
          <Button
            variant="outline"
            className="w-full justify-start gap-2"
            onClick={exportData}
          >
            <Download className="h-4 w-4" /> Export data (.json)
          </Button>
          <Button
            variant="outline"
            className="w-full justify-start gap-2"
            onClick={() => fileInputRef.current?.click()}
          >
            <Upload className="h-4 w-4" /> Import data (.json)
          </Button>
          <input
            ref={fileInputRef}
            type="file"
            accept="application/json"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) handleFile(file);
              e.target.value = "";
            }}
          />
          <Button
            variant="outline"
            className="w-full justify-start gap-2"
            onClick={handleLoadSampleData}
          >
            <Sparkles className="h-4 w-4" /> Load sample data
          </Button>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
