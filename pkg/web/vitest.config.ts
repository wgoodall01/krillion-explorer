import { defineConfig } from "vitest/config";

// Its own config: the app's loads the Cloudflare plugin, and these are plain functions.
export default defineConfig({ test: { include: ["src/**/*.test.ts"] } });
