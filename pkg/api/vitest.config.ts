import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

// Runs inside workerd against the real config, so the bindings can't drift from what ships.
// Storage is local and thrown away.
export default defineConfig({
  plugins: [
    cloudflareTest({
      config: "../web/cloudflare.config.ts",
      miniflare: { bindings: { ADMIN_TOKEN: "test-token" } },
    }),
  ],
});
