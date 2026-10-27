import js from "@eslint/js";
import globals from "globals";
import tseslint from "typescript-eslint";
import reactHooks from "eslint-plugin-react-hooks";
import reactRefresh from "eslint-plugin-react-refresh";
import prettier from "eslint-config-prettier/flat";
import { defineConfig } from "eslint/config";
import { ESLint } from "eslint";

export default defineConfig(
    // 忽略 Rust 侧产物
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

    // 官方推荐 JS 规则（flat）
    js.configs.recommended,

    // TS 推荐规则（flat）
    ...tseslint.configs.recommended,

    // React 相关：只用手写 plugins + rules，不展开任何插件 configs
    {
        files: ["**/*.{ts,tsx,js,jsx}"],
        languageOptions: {
            ecmaVersion: 2022,
            sourceType: "module",
            globals: {
                ...globals.browser,
                ...globals.es2022,
            },
        },
        plugins: {
            // 类型断言：插件类型声明与 ESLint 10 的 Plugin 类型不兼容（已知问题）
            "react-hooks": reactHooks as unknown as ESLint.Plugin,
            "react-refresh": reactRefresh,
        },
        rules: {
            // react-hooks 的两条核心规则（等价于 recommended）
            "react-hooks/rules-of-hooks": "error",
            "react-hooks/exhaustive-deps": "warn",

            // react-refresh 的 HMR 约束（等价于 configs.vite）
            "react-refresh/only-export-components": ["warn", { allowConstantExport: true }],

            // 自定义 TS 规则
            "@typescript-eslint/no-unused-vars": [
                "warn",
                { argsIgnorePattern: "^_", varsIgnorePattern: "^_" },
            ],
            "@typescript-eslint/no-explicit-any": "warn",
        },
    },

    // 必须最后：关掉与 Prettier 冲突的规则
    prettier,
);
