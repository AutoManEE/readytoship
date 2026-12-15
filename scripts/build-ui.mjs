// Builds the release page (Forge Custom UI) into static/release-page (index.html, app.js, app.css).
//   node scripts/build-ui.mjs            the app Forge deploys
//   node scripts/build-ui.mjs --preview  an offline copy with a stand-in bridge and the seed releases, in demo/ui-preview
import { build } from 'esbuild';
import { copyFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const preview = process.argv.includes('--preview');
const SRC = join(ROOT, 'src/custom-ui/release-page');
const OUT = join(ROOT, preview ? 'demo/ui-preview' : 'static/release-page');
mkdirSync(OUT, { recursive: true });
// The score worker reads and scores uploaded files off the page. It is its own file next to app.js (same origin).
await build({
  entryPoints: [join(SRC, 'score-worker.js')], bundle: true, minify: !preview, format: 'iife', target: ['es2020'], outfile: join(OUT, 'worker.js'),
  define: { 'process.env.NODE_ENV': '"production"' }, logLevel: 'warning', legalComments: 'none',
});
await build({
  entryPoints: [join(SRC, 'main.jsx')], bundle: true, minify: !preview, format: 'iife', target: ['es2020'], outfile: join(OUT, 'app.js'),
  jsx: 'automatic', loader: { '.js': 'jsx' }, define: { 'process.env.NODE_ENV': preview ? '"development"' : '"production"', __SCORE_WORKER_FILE__: '"worker.js"' }, logLevel: 'warning', legalComments: 'none',
  alias: preview ? { '@forge/bridge': join(ROOT, 'src/custom-ui/mock-bridge.js') } : {},
});
copyFileSync(join(SRC, 'app.css'), join(OUT, 'app.css'));
copyFileSync(join(SRC, 'index.html'), join(OUT, 'index.html'));
console.log('Built ' + (preview ? 'preview' : 'release page') + ' into ' + OUT);
