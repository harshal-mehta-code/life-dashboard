import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import path from "path";

// Default to UTC so component tests are deterministic, but let an explicit TZ
// from the environment win — `npm run test:tz` reruns the pure `lib/` suite
// under several offsets, which is the only reason the date bugs in v5 were
// invisible to 116 passing tests.
process.env.TZ = process.env.TZ || "UTC";

export default defineConfig({
  plugins: [react()],
  test: {
    environment: "jsdom",
    globals: true,
    setupFiles: ["./vitest.setup.ts"],
    include: ["src/**/*.test.{ts,tsx}"],
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
});
