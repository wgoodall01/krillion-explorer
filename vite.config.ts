import { cloudflare } from "@cloudflare/vite-plugin";
import { build, defineConfig } from "vite";

// This bundles the Worker. `cf` runs it, and expects it beside cloudflare.config.ts. The site is
// its own Vite app in pkg/web, and its build output becomes the Worker's static assets.
export default defineConfig(({ command }) => ({
  // Only for builds: in development pkg/web's own server has the site, and this would be stale.
  publicDir: command === "build" && "pkg/web/dist",
  plugins: [
    {
      name: "build-site",
      buildApp: {
        order: "pre",
        handler: async ({ config }) => {
          await build({ root: "pkg/web", mode: config.mode });
        },
      },
    },
    cloudflare(),
  ],
}));
