// Bundles the extension into dist/extension.js. `--production` minifies and drops source maps.
const esbuild = require('esbuild');

const production = process.argv.includes('--production');

esbuild
  .build({
    entryPoints: ['src/extension.ts'],
    bundle: true,
    format: 'cjs',
    platform: 'node',
    target: 'node16',
    outfile: 'dist/extension.js',
    external: ['vscode'],
    // jsonc-parser's UMD build breaks when bundled, its ESM build works.
    mainFields: ['module', 'main'],
    minify: production,
    sourcemap: !production,
    sourcesContent: false,
    logLevel: 'warning',
  })
  .catch(() => process.exit(1));
