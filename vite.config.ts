import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { gzipSync } from "node:zlib";
import { cloudflare } from "@cloudflare/vite-plugin";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

// Lives at the root, with index.html, because the Cloudflare plugin looks for
// cloudflare.config.ts in Vite's root, and that file describes the API as much as the site.
export default defineConfig({
  publicDir: "pkg/web/public",
  plugins: [duckdbWasm(), react(), tailwindcss(), cloudflare()],
});

/**
 * `virtual:duckdb-wasm` is the URL of DuckDB's WebAssembly, gzipped.
 *
 * Cloudflare refuses static assets over 25 MiB and DuckDB is 34, so a plain `?url` import
 * would build and then fail to deploy. Gzipped it's 8, and the browser unpacks it (see
 * `pkg/web/src/lib/duckdb.ts`). Dev has no limit, so it serves the file as it is.
 */
function duckdbWasm(): Plugin {
  const id = "virtual:duckdb-wasm";
  const path = createRequire(new URL("./pkg/web/package.json", import.meta.url).href).resolve(
    "@duckdb/duckdb-wasm/dist/duckdb-eh.wasm",
  );
  let building = false;
  return {
    name: "duckdb-wasm",
    configResolved(config) {
      building = config.command === "build";
    },
    resolveId: (source) => (source === id ? `\0${id}` : undefined),
    async load(source) {
      if (source !== `\0${id}`) return undefined;
      if (!building) return `export { default } from ${JSON.stringify(`${path}?url`)};`;
      const ref = this.emitFile({
        type: "asset",
        name: "duckdb-eh.wasm.gz",
        source: gzipSync(await readFile(path), { level: 9 }),
      });
      return `export default import.meta.ROLLUP_FILE_URL_${ref};`;
    },
  };
}
