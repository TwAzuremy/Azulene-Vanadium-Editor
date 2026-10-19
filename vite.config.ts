import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
// @ts-expect-error type error without @types/node package
import process from "node:process";
import svgr from "vite-plugin-svgr";
const host = process.env.TAURI_DEV_HOST;

// https://vite.dev/config/
export default defineConfig(() => ({
    plugins: [react(), svgr()],

    // Vite options tailored for Tauri development and only applied in `tauri dev` or `tauri build`
    //
    // 1. prevent Vite from obscuring rust errors
    clearScreen: false,
    // 2. tauri expects a fixed port, fail if that port is not available
    server: {
        port: 1420,
        strictPort: true,
        host: host || false,
        hmr: host
            ? {
                protocol: "ws",
                host,
                port: 1421,
            }
            : undefined,
        watch: {
            // 3. tell Vite to ignore watching `src-tauri`
            ignored: ["**/src-tauri/**"],
        },
    },
    envPrefix: ['VITE_', 'TAURI_ENV_'],
    build: {
        target: process.env.TAURI_ENV_PLATFORM === 'windows' ? 'chrome105' : 'safari13'
    },
    resolve: {
        alias: {
            "@": "/src",
            "@api": "/src/api",
            "@ui": "/src/components/ui",
            "@layout": "/src/components/layout",
            "@styles": "/src/styles",
            "@assets": "/src/assets",
            "@features": "/src/features",
            "@icons": "/src/assets/icons",
            "@types": "/src/types"
        }
    }
}));
