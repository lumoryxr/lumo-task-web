import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { resolveBuildInfo } from "./build-info";
import { cspPlugin } from "./csp";

// Which build this is — release version (git tag vX.Y.Z), commit and build
// time — resolved once here and baked into the bundle as __BUILD_INFO__
// (shown in Settings → About). See build-info.ts.
const buildInfo = resolveBuildInfo({
  env: process.env,
  git: (args) => {
    try {
      return execFileSync("git", args, { cwd: __dirname, stdio: ["ignore", "pipe", "ignore"] }).toString().trim() || null;
    } catch {
      return null;
    }
  },
});

export default defineConfig({
  plugins: [react(), cspPlugin()],
  define: {
    __BUILD_INFO__: JSON.stringify(buildInfo),
  },
  base: "./",
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  server: { port: 5173, open: true },
  build: {
    rollupOptions: {
      output: {
        // Split heavy, independently-cacheable vendor code out of the entry
        // chunk so the initial payload is smaller and vendor bundles stay
        // cached across app deploys. Routes are split via React.lazy in App.tsx.
        manualChunks(id) {
          if (!id.includes("node_modules")) return undefined;
          if (id.includes("@azure/msal-browser")) return "msal";
          if (id.includes("html2canvas")) return "html2canvas";
          if (
            /[\\/]node_modules[\\/](react|react-dom|react-router|react-router-dom|scheduler)[\\/]/.test(
              id
            )
          ) {
            return "react-vendor";
          }
          return undefined;
        },
      },
    },
  },
  test: {
    environment: "jsdom",
    globals: true,
    setupFiles: ["./src/test/setup.ts"],
    include: ["src/**/*.{test,spec}.{ts,tsx}", "build-info.test.ts", "csp.test.ts", "build/*.test.ts"],
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
});
