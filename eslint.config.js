import js from "@eslint/js";
import regexp from "eslint-plugin-regexp";
import globals from "globals";
import tseslint from "typescript-eslint";

export default tseslint.config(
  { ignores: ["node_modules/", "dist/", "coverage/", "state/", "worktrees/", "patches/", "runs/", "scratch/", "_site/"] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: {
      ecmaVersion: 2023,
      sourceType: "module",
      globals: { ...globals.node },
    },
  },
  {
    files: ["src/**/*.ts", "tests/**/*.ts", "scripts/**/*.ts"],
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
    rules: {
      "@typescript-eslint/require-array-sort-compare": ["error", { ignoreStringArrays: false }],
    },
  },
  {
    // The case page's stage script, shipped to the browser as is.
    files: ["assets/**/*.js"],
    languageOptions: { sourceType: "script", globals: { ...globals.browser } },
  },
  {
    // The landing page's scripts, shipped to the browser as is. paper.js defines pressPaper for night.js,
    // and night.js loads Lenis from vendor/.
    files: ["site/**/*.js"],
    languageOptions: { sourceType: "script", globals: { ...globals.browser, Lenis: "readonly" } },
    rules: { "@typescript-eslint/no-unused-vars": ["error", { vars: "local" }], "no-redeclare": ["error", { builtinGlobals: false }] },
  },
  {
    files: ["site/night.js"],
    languageOptions: { globals: { pressPaper: "readonly" } },
  },
  {
    // flip.js runs after night.js and shares its motion helpers and Lenis instance.
    files: ["site/flip.js"],
    languageOptions: { globals: { quiet: "readonly", still: "readonly", clamp: "readonly", lenis: "readonly" } },
  },
  { plugins: { regexp }, rules: { "regexp/no-super-linear-backtracking": "error", "regexp/no-super-linear-move": "error" } },
);
