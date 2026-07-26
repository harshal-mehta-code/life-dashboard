"use client";

import { useEffect } from "react";

/**
 * Registers the app-shell service worker (public/sw.js) so Tend keeps
 * working offline once it's been opened at least once. Only runs in
 * production builds — skipping it in dev avoids fighting with fast refresh
 * and stale caches while iterating locally.
 */
export function ServiceWorkerRegister() {
  useEffect(() => {
    if (process.env.NODE_ENV !== "production") return;
    if (!("serviceWorker" in navigator)) return;

    navigator.serviceWorker.register("/sw.js").catch((error) => {
      console.error("Service worker registration failed:", error);
    });
  }, []);

  return null;
}
