import js from "@eslint/js";
import globals from "globals";
import tseslint from "typescript-eslint";
import reactHooks from "eslint-plugin-react-hooks";
import reactRefresh from "eslint-plugin-react-refresh";
import prettier from "eslint-config-prettier/flat";
import { defineConfig } from "eslint/config";
import type { ESLint } from "eslint";

export default defineConfig(
    // Ignore Rust side
    {
        ignores: [
            "dist",
            "build",
            "node_modules",
            "src-tauri/target",
            "src-tauri/gen",
            "src-tauri/icons",
            "src/bindings.ts",
        ],
    },
    js.configs.recommended,
    ...tseslint.configs.recommended,

    // React-related
    {
        files: ["**/*.{ts,tsx}"],
        languageOptions: {
            ecmaVersion: 2022,
            sourceType: "module",
            globals: {
                ...globals.browser,
                ...globals.es2022,
            },
        },
        plugins: {
            // Type assertion
            "react-hooks": reactHooks as unknown as ESLint.Plugin,
            "react-refresh": reactRefresh,
        },
        rules: {
            // The two main rules of react-hooks (equivalent to recommended)
            "react-hooks/rules-of-hooks": "error",
            "react-hooks/exhaustive-deps": "warn",

            // HMR constraints of react-refresh (equivalent to configs.vite)
            "react-refresh/only-export-components": ["warn", { allowConstantExport: true }],
            "@typescript-eslint/no-unused-vars": [
                "warn",
                { argsIgnorePattern: "^_", varsIgnorePattern: "^_" },
            ],
            "@typescript-eslint/no-explicit-any": "warn",
            "no-undef": "off",
        },
    },
    prettier,
);
