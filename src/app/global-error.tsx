"use client";

import { useState } from "react";

// Deliberately duplicated rather than imported from "@/lib/store": this
// boundary exists to catch crashes that might originate from the store
// itself, so it must not depend on that module evaluating successfully.
// Keep this in sync with STORAGE_KEY in src/lib/store.ts.
const STORAGE_KEY = "life-dashboard-storage-v1";

// Same reasoning: not imported from "@/lib/date-utils". It's only a filename,
// but this file's whole job is to still work when the rest of the app doesn't.
// (`.slice(0, 10)` on toISOString() is banned repo-wide because it yields the
// UTC day; here we build the local day from the local getters instead.)
function localDateISO(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

const COLORS = {
  bg: "#FBF6F0",
  bgDark: "#221A15",
  card: "#FFFFFF",
  cardDark: "#2D241D",
  text: "#3A2E24",
  textDark: "#F1E7DC",
  muted: "#8A7A6B",
  mutedDark: "#B8A896",
  accent: "#B85C3E",
  accentText: "#FFFFFF",
  danger: "#A6402A",
  border: "#E7DACB",
  borderDark: "#453A30",
};

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const [downloadStatus, setDownloadStatus] = useState<string | null>(null);
  const [resetStage, setResetStage] = useState<"idle" | "confirming">("idle");

  const handleDownload = () => {
    try {
      if (typeof window === "undefined") return;
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (raw == null) {
        setDownloadStatus("There's no saved data on this device to download.");
        return;
      }
      const blob = new Blob([raw], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `tend-recovery-${localDateISO()}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setDownloadStatus("Downloaded. Keep it somewhere safe.");
    } catch {
      setDownloadStatus("Couldn't read your saved data from this browser.");
    }
  };

  const handleResetClick = () => {
    if (resetStage === "idle") {
      setResetStage("confirming");
      return;
    }
    try {
      if (typeof window !== "undefined") {
        window.localStorage.removeItem(STORAGE_KEY);
      }
    } catch {
      // best effort — reset() below still gives the user a fresh start
    }
    reset();
  };

  return (
    <html lang="en">
      <body
        style={{
          margin: 0,
          minHeight: "100vh",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          padding: "24px",
          fontFamily:
            'ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
          background: COLORS.bg,
          color: COLORS.text,
        }}
      >
        <style>{`
          @media (prefers-color-scheme: dark) {
            body { background: ${COLORS.bgDark} !important; color: ${COLORS.textDark} !important; }
            .ge-card { background: ${COLORS.cardDark} !important; border-color: ${COLORS.borderDark} !important; }
            .ge-muted { color: ${COLORS.mutedDark} !important; }
            .ge-btn-outline { border-color: ${COLORS.borderDark} !important; color: ${COLORS.textDark} !important; }
          }
        `}</style>
        <div
          className="ge-card"
          style={{
            width: "100%",
            maxWidth: 440,
            background: COLORS.card,
            border: `1px solid ${COLORS.border}`,
            borderRadius: 16,
            padding: 28,
            boxShadow: "0 8px 30px rgba(0,0,0,0.06)",
          }}
        >
          <h1 style={{ fontSize: 20, fontWeight: 600, margin: "0 0 8px" }}>
            Something went wrong
          </h1>
          <p className="ge-muted" style={{ margin: "0 0 20px", color: COLORS.muted, lineHeight: 1.5 }}>
            Tend hit an unexpected error and couldn&apos;t continue. Nothing you
            do here touches your saved data unless you ask it to — you can
            grab a copy first, just in case.
          </p>

          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            <button
              onClick={() => reset()}
              style={{
                padding: "10px 16px",
                borderRadius: 10,
                border: "none",
                background: COLORS.accent,
                color: COLORS.accentText,
                fontSize: 14,
                fontWeight: 600,
                cursor: "pointer",
              }}
            >
              Try again
            </button>

            <button
              className="ge-btn-outline"
              onClick={handleDownload}
              style={{
                padding: "10px 16px",
                borderRadius: 10,
                border: `1px solid ${COLORS.border}`,
                background: "transparent",
                color: COLORS.text,
                fontSize: 14,
                fontWeight: 500,
                cursor: "pointer",
              }}
            >
              Download a copy of your data
            </button>
            {downloadStatus && (
              <p className="ge-muted" style={{ margin: 0, fontSize: 13, color: COLORS.muted }}>
                {downloadStatus}
              </p>
            )}

            <div
              style={{
                marginTop: 8,
                paddingTop: 16,
                borderTop: `1px solid ${COLORS.border}`,
              }}
            >
              {resetStage === "confirming" && (
                <p style={{ margin: "0 0 10px", fontSize: 13, color: COLORS.danger, lineHeight: 1.5 }}>
                  This permanently erases Tend&apos;s saved data on this
                  device (tasks, chores, contacts, groceries — everything).
                  This can&apos;t be undone. Download a copy above first if
                  you want to keep it.
                </p>
              )}
              <div style={{ display: "flex", gap: 8 }}>
                <button
                  onClick={handleResetClick}
                  style={{
                    padding: "10px 16px",
                    borderRadius: 10,
                    border: `1px solid ${COLORS.danger}`,
                    background: resetStage === "confirming" ? COLORS.danger : "transparent",
                    color: resetStage === "confirming" ? "#FFFFFF" : COLORS.danger,
                    fontSize: 14,
                    fontWeight: 600,
                    cursor: "pointer",
                    flex: 1,
                  }}
                >
                  {resetStage === "confirming"
                    ? "Yes, erase everything"
                    : "Reset Tend's local data"}
                </button>
                {resetStage === "confirming" && (
                  <button
                    className="ge-btn-outline"
                    onClick={() => setResetStage("idle")}
                    style={{
                      padding: "10px 16px",
                      borderRadius: 10,
                      border: `1px solid ${COLORS.border}`,
                      background: "transparent",
                      color: COLORS.text,
                      fontSize: 14,
                      cursor: "pointer",
                    }}
                  >
                    Cancel
                  </button>
                )}
              </div>
            </div>
          </div>

          <details style={{ marginTop: 20 }}>
            <summary
              className="ge-muted"
              style={{ cursor: "pointer", fontSize: 13, color: COLORS.muted }}
            >
              Error details
            </summary>
            <pre
              style={{
                marginTop: 8,
                padding: 12,
                borderRadius: 8,
                background: "rgba(0,0,0,0.04)",
                fontSize: 12,
                whiteSpace: "pre-wrap",
                wordBreak: "break-word",
              }}
            >
              {error.message}
              {error.digest ? `\n\ndigest: ${error.digest}` : ""}
            </pre>
          </details>
        </div>
      </body>
    </html>
  );
}
