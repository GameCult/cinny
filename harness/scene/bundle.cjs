// Bundles ridgeDemo.ts into $OUT/bundle.js plus an index.html.
// usage: node bundle.cjs <outdir>     (esbuild from NODE_PATH).
const esbuild = require('esbuild');
const fs = require('fs');
const path = require('path');
const out = process.argv[2];
fs.mkdirSync(out, { recursive: true });
esbuild
  .build({
    entryPoints: [path.join(__dirname, 'ridgeDemo.ts')],
    bundle: true,
    outfile: path.join(out, 'bundle.js'),
    format: 'iife',
    target: 'es2020',
    define: { 'import.meta.env.BASE_URL': '"/"' },
  })
  .then(() => {
    fs.writeFileSync(
      path.join(out, 'index.html'),
      '<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1"><title>Ratatoskr ridge scene</title><body style="margin:0;background:#07111a"><div id=stage style="position:relative;width:100vw;height:100vh;overflow:hidden"><canvas id=c style="width:100%;height:100%;display:block"></canvas></div><script src=bundle.js></script>'
    );
  });
