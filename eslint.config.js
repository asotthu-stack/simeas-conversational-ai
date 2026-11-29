// @ts-check
import js from "@eslint/js";
import tseslint from "typescript-eslint";

export default tseslint.config(
  {
    ignores: ["**/dist/**", "**/coverage/**", "**/node_modules/**", "apps/web/vite.config.ts.timestamp-*"],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    rules: {
      "@typescript-eslint/no-unused-vars": ["warn", { argsIgnorePattern: "^_", varsIgnorePattern: "^_" }],
    },
  },
  {
    // Eigenständige Node-Skripte (z. B. Playwright-Prüfungen, Auftrag E12-02 §3: Video-Ein-/Ausspielen), keine App-Bundles.
    files: ["apps/web/scripts/**/*.mjs", "scripts/**/*.mjs", "deploy/scripts/**/*.mjs"],
    languageOptions: {
      globals: {
        process: "readonly",
        console: "readonly",
        document: "readonly",
        window: "readonly",
        fetch: "readonly",
        sessionStorage: "readonly",
        getComputedStyle: "readonly",
        Buffer: "readonly",
        // Auftrag E15-09a (Befund B-13): nur im Browserkontext von `page.evaluate` bzw. im
        // Node-Lauf vorhanden - wie `document`/`window` oben. Sie fehlten, seit
        // `check-home-scenarios.mjs` (E15-07d) sie nutzt; der Lint war dadurch rot.
        setTimeout: "readonly",
        performance: "readonly",
        MutationObserver: "readonly",
      },
    },
  },
);
