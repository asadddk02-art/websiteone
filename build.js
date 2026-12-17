'use strict';
const fs = require('node:fs');
const path = require('node:path');
const esbuild = require('esbuild');

const src = path.join(__dirname, 'client');
const out = path.join(src, 'dist');
fs.mkdirSync(out, { recursive: true });
for (const file of ['index.html', 'styles.css']) fs.copyFileSync(path.join(src, file), path.join(out, file));

esbuild.build({
  entryPoints: [path.join(src, 'src', 'main.jsx')],
  outfile: path.join(out, 'app.js'),
  bundle: true,
  minify: true,
  jsx: 'automatic',
  define: { 'process.env.NODE_ENV': '"production"' },
}).catch(() => process.exit(1));
