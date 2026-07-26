"use client";

import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { useAppStore } from "@/lib/store";

/**
 * One deliberate hydration point for the whole app.
 *
 * Every page is statically prerendered, and the store reads from
 * `localStorage`, so the server HTML and the first client render never agree.
 * Previously each page worked around that with its own `mounted` boolean — one
 * page had it, three didn't, and the two genuinely time-dependent nodes on
 * Today (the greeting and the date) had no gate at all, so the deployed HTML
 * said "Good evening, Saturday, July 25" to everyone at every hour until React
 * took over.
 *
 * The store now sets `skipHydration: true`, so nothing reads `localStorage`
 * until this component asks it to. Components call {@link useHydrated} and
 * render placeholders until it's true.
 */
const HydratedContext = createContext(false);

export function StoreHydration({ children }: { children: ReactNode }) {
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void Promise.resolve(useAppStore.persist.rehydrate()).then(() => {
      if (!cancelled) setHydrated(true);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  return <HydratedContext.Provider value={hydrated}>{children}</HydratedContext.Provider>;
}

/**
 * `false` during the server render and the first client render; `true` once the
 * persisted store has been read. Gate anything that depends on stored data or
 * on the current time.
 */
export function useHydrated(): boolean {
  return useContext(HydratedContext);
}
