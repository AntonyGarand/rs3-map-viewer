// Every rule that oxlint has is on. The exceptions below say why.

import { defineConfig } from "oxlint";
import type { OxlintConfig } from "oxlint";

const config: OxlintConfig = defineConfig({
  options: { typeAware: true, denyWarnings: true, reportUnusedDisableDirectives: "error" },
  plugins: ["eslint", "typescript", "unicorn", "oxc", "import", "jsdoc", "promise", "node"],
  categories: {
    correctness: "error",
    suspicious: "error",
    pedantic: "error",
    perf: "error",
    style: "error",
    restriction: "error",
    nursery: "error",
  },
  rules: {
    // Rules with a choice: the stricter one, or the one that fits TypeScript.
    "eslint/class-methods-use-this": ["error", { ignoreOverrideMethods: true }],
    "eslint/capitalized-comments": ["error", "always", { ignoreConsecutiveComments: true }],
    "eslint/complexity": ["error", 12],
    "eslint/func-style": ["error", "declaration", { allowArrowFunctions: true }],
    "eslint/max-classes-per-file": ["error", 3],
    "eslint/max-depth": ["error", 4],
    "eslint/max-lines": ["error", { max: 300, skipBlankLines: true, skipComments: true }],
    "eslint/max-params": ["error", 5],
    "eslint/max-statements": ["error", 20],
    "eslint/no-console": ["error", { allow: ["warn", "error"] }],
    "eslint/no-duplicate-imports": ["error", { allowSeparateTypeImports: true }],
    "eslint/no-plusplus": ["error", { allowForLoopAfterthoughts: true }],
    "eslint/no-use-before-define": ["error", { functions: false }],
    "eslint/no-void": ["error", { allowAsStatement: true }],
    "eslint/one-var": ["error", "never"],
    "import/max-dependencies": ["error", { max: 20, ignoreTypeImports: true }],
    "typescript/array-type": ["error", { default: "array-simple" }],
    "typescript/explicit-member-accessibility": ["error", { accessibility: "no-public" }],
    "typescript/no-floating-promises": [
      "error",
      { allowForKnownSafeCalls: [{ from: "package", name: "test", package: "node:test" }] },
    ],
    "typescript/strict-boolean-expressions": [
      "error",
      { allowNullableObject: false, allowNumber: false, allowString: false },
    ],

    // They forbid a part of the language that is good to have.
    "eslint/no-ternary": "off",
    "eslint/no-undefined": "off",
    "oxc/no-async-await": "off",
    "oxc/no-optional-chaining": "off",
    "oxc/no-rest-spread-properties": "off",
    "unicorn/no-null": "off",

    // Others already see to it: TypeScript, the formatter, or a rule that wants the opposite.
    "eslint/default-case": "off", // See typescript/switch-exhaustiveness-check.
    "eslint/no-undef": "off", // TypeScript
    "eslint/require-await": "off", // See typescript/require-await.
    "eslint/sort-imports": "off", // The formatter
    "import/exports-last": "off",
    "import/group-exports": "off",
    "import/no-named-export": "off", // See import/no-default-export.
    "import/prefer-default-export": "off", // The same
    "jsdoc/require-param": "off", // Types and names tell.
    "jsdoc/require-returns": "off",
    "unicorn/number-literal-case": "off", // The formatter

    // They do not fit what this project does.
    "eslint/id-length": "off", // Names such as x, y, z, u, v and t are the right ones here.
    "eslint/no-inline-comments": "off",
    "eslint/no-magic-numbers": "off", // Maths is full of them; those with a meaning have a name.
    "eslint/sort-keys": "off", // The order tells what belongs together.
    "import/no-relative-parent-imports": "off",
    "node/no-top-level-await": "off", // Nothing here is loaded with require().
    "typescript/prefer-readonly-parameter-types": "off", // Elements and WebGL objects can never be readonly.
    "unicorn/require-post-message-target-origin": "off", // Workers have no such argument.
  },
  overrides: [
    {
      // The files of the game and the shaders pack several things into one number.
      files: ["src/world/**"],
      rules: { "eslint/no-bitwise": "off" },
    },
    {
      // Programs for the command line.
      files: ["scripts/**", "test/**", "*.config.ts"],
      rules: {
        "eslint/no-console": "off",
        "import/no-nodejs-modules": "off",
        "node/no-process-env": "off",
        "node/no-sync": "off",
      },
    },
    {
      // A test of a page is one long story.
      files: ["test/browser.ts"],
      rules: { "eslint/max-statements": ["error", 40] },
    },
    {
      // The tools look for a default export.
      files: ["*.config.ts"],
      rules: { "import/no-default-export": "off" },
    },
  ],
});

export default config;
