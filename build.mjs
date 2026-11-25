// Bundles the server into dist/index.js and dist/migrate.js, each one file with its dependencies
// inside, so the image holds no node_modules and Node starts fast. The browser script and the
// stylesheet go to dist/client with the fonts; the article editor is its own script, loaded only
// where it is used. The type check is `npm run typecheck`.
import { build } from "esbuild";
import { cp } from "node:fs/promises";

await Promise.all([
  build({
    entryPoints: ["src/index.ts", "src/migrate.ts"],
    outdir: "dist",
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node22",
    sourcemap: "linked",
    legalComments: "none",
    logLevel: "warning",
    // Some dependencies are CommonJS and call require(); an ES module bundle has none of its own.
    banner: { js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" },
  }),
  build({
    entryPoints: ["src/client/app.ts", "src/client/editor.ts", "src/client/app.css"],
    outdir: "dist/client",
    bundle: true,
    minify: true,
    platform: "browser",
    format: "iife",
    target: "es2022",
    legalComments: "none",
    logLevel: "warning",
    external: ["/assets/*"],
  }),
  cp("src/client/fonts", "dist/client/fonts", { recursive: true }),
]);
