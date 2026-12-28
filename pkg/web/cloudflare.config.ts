import { bindings, defineConfig, exports, triggers } from "cf/config";
import * as entrypoint from "../api/src/index.ts" with { type: "cf-worker" };

const name = "krillion-explorer";

export default defineConfig({
  accountId: "dfd083c9490364800d31a6e3a745ad6c",
  worker: {
    name,
    entrypoint,
    compatibilityDate: "2026-12-01",
    assets: { notFoundHandling: "single-page-application", runWorkerFirst: ["/api/*"] },
    cache: { enabled: true, crossVersionCache: true },
    observability: { enabled: true },
    triggers: [triggers.scheduled({ schedule: "50 * * * *" })],
    exports: { Fetcher: exports.durableObject({ storage: "sqlite" }) },
    env: {
      BUCKET: bindings.r2({ name }),
      DB: bindings.d1({ name }),
      ADMIN_TOKEN: bindings.secret(),
    },
  },
});
