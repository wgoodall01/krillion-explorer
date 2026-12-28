import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { gzipSync } from "node:zlib";
import { cloudflare } from "@cloudflare/vite-plugin";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

export default defineConfig({
  plugins: [duckdbWasm(), react(), tailwindcss(), cloudflare()],
});

/**
 * `virtual:duckdb-wasm` is the URL of DuckDB's WebAssembly, gzipped.
 *
 * Cloudflare refuses static assets over 25 MiB and DuckDB is 34, so a plain `?url` import
 * would build and then fail to deploy. Gzipped it's 8, and the browser unpacks it (see
 * `src/web/lib/duckdb.ts`). Dev has no limit, so it serves the file as it is.
 */
function duckdbWasm(): Plugin {
  const id = "virtual:duckdb-wasm";
  const path = createRequire(import.meta.url).resolve("@duckdb/duckdb-wasm/dist/duckdb-eh.wasm");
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
    // Otherwise the browser only learns it needs this once the page's script has run.
    transformIndexHtml(_html, { bundle }) {
      const file = Object.keys(bundle ?? {}).find((name) => /duckdb-eh\.wasm.*\.gz$/.test(name));
      if (!file) return [];
      const attrs = { rel: "preload", as: "fetch", crossorigin: true, href: `/${file}` };
      return [{ tag: "link", attrs, injectTo: "head" }];
    },
  };
}
