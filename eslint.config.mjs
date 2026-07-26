import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

/**
 * Two banned patterns, both of which caused real, shipped, timezone-dependent
 * bugs (a streak that never left 0 west of UTC, and due-today items rendering
 * as overdue red every evening):
 *
 *   `.slice(0, 10)` on a timestamp  → gives the **UTC** calendar day
 *   `new Date(someString)`          → parses date-only strings as **UTC midnight**
 *
 * Both are legitimate operations in the abstract, which is exactly why they
 * kept getting written. The fix isn't to patch the call sites, it's to make the
 * next one impossible: use `toLocalDateISO()` / `parseISO()` from
 * `src/lib/date-utils.ts`, which is the one file allowed to do the raw work.
 */
const dateSafetyRules = {
  "no-restricted-syntax": [
    "error",
    {
      selector:
        "CallExpression[callee.property.name='slice'][arguments.length=2][arguments.0.value=0][arguments.1.value=10]",
      message:
        "`.slice(0, 10)` on a timestamp yields the UTC day, not the user's day. Use toLocalDateISO() from @/lib/date-utils.",
    },
    {
      selector: "NewExpression[callee.name='Date'][arguments.length=1]",
      message:
        "`new Date(string)` parses date-only strings as UTC midnight. Use parseISO() from date-fns, or a helper from @/lib/date-utils.",
    },
  ],
};

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    files: ["src/**/*.{ts,tsx}"],
    rules: dateSafetyRules,
  },
  {
    // The one file allowed to convert between instants and local days, plus the
    // tests that deliberately construct instants to prove the conversions work.
    files: ["src/lib/date-utils.ts", "src/**/*.test.{ts,tsx}"],
    rules: { "no-restricted-syntax": "off" },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
  ]),
]);

export default eslintConfig;
