import { cloudflare } from "@cloudflare/vite-plugin";
import { build, defineConfig } from "vite";

// Bundles the Worker. The site is its own Vite app in pkg/web, and its build output becomes the
// Worker's static assets. `cf` runs this from the root of the repository, so paths start there.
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
