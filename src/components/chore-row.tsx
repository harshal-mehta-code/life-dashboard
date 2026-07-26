"use client";

import { useState } from "react";
import { Chore } from "@/lib/types";
import { Button } from "@/components/ui/button";
import { useAppStore } from "@/lib/store";
import { addDaysISO, daysSince, formatCadence, relativeDueLabel, todayDateISO } from "@/lib/date-utils";
import { nextDueDateISO } from "@/lib/selectors";
import { Check, MoreVertical, Pencil, Trash2, CalendarPlus } from "lucide-react";
import { cn } from "@/lib/utils";
import { toast } from "sonner";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ChoreDialog } from "@/components/chore-dialog";
import { buildICS, choreToCalendarConfig, downloadICS } from "@/lib/ics";

export function ChoreRow({ chore, showMenu = true }: { chore: Chore; showMenu?: boolean }) {
  const completeChore = useAppStore((s) => s.completeChore);
  const deleteChore = useAppStore((s) => s.deleteChore);
  const undoLastDelete = useAppStore((s) => s.undoLastDelete);
  const [editOpen, setEditOpen] = useState(false);

  const nextDueISO = nextDueDateISO(chore);
  // Strictly *past* the due day. Due today is not overdue — the whole point of
  // the product's tone is that today isn't a debt yet.
  const overdue = daysSince(nextDueISO) > 0;

  return (
    <div className="group flex items-center gap-3 rounded-xl border border-border bg-card px-3 py-2.5 shadow-sm">
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium">{chore.title}</p>
        <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <span>{formatCadence(chore.recurrenceDays)}</span>
          <span className={cn(overdue && "text-destructive")}>
            {relativeDueLabel(nextDueISO)}
          </span>
        </div>
      </div>
      <Button
        variant="ghost"
        size="icon"
        className="h-8 w-8 shrink-0 text-muted-foreground opacity-100 transition-opacity [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:opacity-100"
        title="Add reminder to calendar"
        aria-label={`Add a calendar reminder for ${chore.title}`}
        onClick={() => downloadICS(chore.title, buildICS(choreToCalendarConfig(chore, nextDueISO)))}
      >
        <CalendarPlus className="h-3.5 w-3.5" />
      </Button>
      <Button
        size="sm"
        variant="outline"
        className="h-8 shrink-0 gap-1.5 border-primary text-primary hover:bg-brand-soft hover:text-primary"
        onClick={() => {
          completeChore(chore.id);
          toast.success("Done", {
            description: `Next up ${relativeDueLabel(
              addDaysISO(todayDateISO(), chore.recurrenceDays)
            )}`,
          });
        }}
      >
        <Check className="h-3.5 w-3.5" />
        Done
      </Button>
      {showMenu && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              className="h-8 w-8 shrink-0 text-muted-foreground opacity-100 transition-opacity [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:opacity-100 data-[state=open]:opacity-100"
              aria-label={`More actions for ${chore.title}`}
            >
              <MoreVertical className="h-4 w-4" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onClick={() => setEditOpen(true)}>
              <Pencil className="h-3.5 w-3.5" /> Edit
            </DropdownMenuItem>
            <DropdownMenuItem
              variant="destructive"
              onClick={() => {
                deleteChore(chore.id);
                toast("Deleted", {
                  description: chore.title,
                  action: { label: "Undo", onClick: () => undoLastDelete() },
                });
              }}
            >
              <Trash2 className="h-3.5 w-3.5" /> Delete
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      <ChoreDialog open={editOpen} onOpenChange={setEditOpen} chore={chore} />
    </div>
  );
}
