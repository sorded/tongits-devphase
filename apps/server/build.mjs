// Bundles the server (engine + protocol included) into a single dist/index.js.
// sql.js is swapped for its build with the WebAssembly inlined, so the output
// has no runtime files to copy around.
import { build } from 'esbuild';

await build({
  entryPoints: ['src/index.ts'],
  outfile: 'dist/index.js',
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node20',
  sourcemap: true,
  alias: { 'sql.js': 'sql.js/dist/sql-wasm-inline.js' },
  external: ['bufferutil', 'utf-8-validate'],
  // Some bundled CommonJS deps call require(); give ESM output a working one.
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
  logLevel: 'info',
});
