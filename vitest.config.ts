import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    projects: [
      {
        // Runs inside workerd against the real config, so the bindings can't drift from what
        // ships. Storage is local and thrown away.
        plugins: [
          cloudflareTest({
            config: "cloudflare.config.ts",
            miniflare: { bindings: { ADMIN_TOKEN: "test-token" } },
          }),
        ],
        test: { name: "api", include: ["test/**/*.test.ts"] },
      },
      { test: { name: "web", include: ["src/web/**/*.test.ts"] } },
    ],
  },
});
