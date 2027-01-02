// Bundles the server + engine into one CommonJS file that Electron runs with its built-in Node
// (ELECTRON_RUN_AS_NODE), so the packaged app needs no `tsx`, no `npm install`, no source tree.
// Native / binary packages stay external and are loaded from the app's unpacked node_modules.
import { build } from "esbuild";
import { copyFile, mkdir } from "node:fs/promises";

const external = [
  "playwright", "playwright-core",        // ships its own browsers + native bits
  "embedded-postgres", "@embedded-postgres/*", // platform Postgres binaries
  "pg-native",                            // optional native client pg only require()s if present
  "electron",
];

await mkdir("build", { recursive: true });

await build({
  entryPoints: ["server/start.ts"],
  outfile: "build/server.mjs",
  bundle: true,
  platform: "node",
  format: "esm",          // start.ts uses top-level await
  target: "node20",
  sourcemap: true,
  external,
  logLevel: "info",
  // Our TS imports use explicit ".ts" paths — tell esbuild to resolve them.
  resolveExtensions: [".ts", ".tsx", ".js", ".mjs", ".json"],
  // Node ESM can't `require()`; some externals (pg) use it. Shim it in the output.
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
});

// The server reads schema.sql at runtime; ship it next to the bundle for the packaged app.
await copyFile("server/schema.sql", "build/schema.sql");

console.log("Server bundled → build/server.mjs");
