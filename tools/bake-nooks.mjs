#!/usr/bin/env node
/* ============================================================================
   bake-nooks.mjs — the only thing that ever writes to the models bucket.

   Reads every master out of  3d-models/  in R2, produces a shelf-size version
   of each, and writes it back to  3d-models/web/  beside it. Nothing is kept
   in the repo and nothing is uploaded from your machine except the small file
   it just made.

   It shells out to `wrangler r2 object get/put`, so it uses whatever login
   wrangler already has. There are no keys in this file and none to configure.

       npm run nooks:bake                 bake anything missing or stale
       npm run nooks:bake -- --force      re-bake everything
       npm run nooks:bake -- --tris 60000 --tex 1024      (lighter)
       npm run nooks:bake -- --local ./some/folder     no R2, just files

   Defaults: 350,000 triangles and 3072-square textures, which lands each
   nook at about 4 MB. That is deliberately generous — see the note on video
   memory below.

   WHY THE MASTERS STILL CANNOT BE USED DIRECTLY, measured on four nooks:

       download        240 MB     vs   16 MB
       triangles       7,500,000  vs   1,400,000
       video memory    ~1.2 GB    vs   ~450 MB

   A 4 MB bake is not 4 MB on the GPU: 3072-square maps decode to about
   108 MB of video memory per nook whatever they cost on disk, so four on a
   shelf is around 450 MB. If that ever bites, the fix is KTX2/Basis textures
   rather than fewer pixels — the GPU keeps those compressed, which would put
   the same 3072-square detail in about a tenth of the memory.

   The weight is textures: three 4096² maps per model, and a GPU holds those
   uncompressed, so 7 MB on disk becomes 64 MB in memory. Eight nooks resident
   is 1.9 GB of texture alone, which no phone survives.

   The masters are still used — the full-size view of an opened nook fetches
   one. That is the only place the difference is visible. See the comparison
   render in docs/ if you want to check that claim yourself.
   ========================================================================= */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

/* ---------------------------------------------------------------- the deps

   The four packages this needs — glTF-Transform, meshoptimizer and sharp —
   are NOT in package.json, deliberately. They are a content pipeline that
   runs on one person's laptop when a model is added, and between them they
   pull in libvips and about forty platform-specific sharp binaries. None of
   that belongs in the dependency tree of a Worker that serves a bookshelf:
   it would be downloaded on every CI build and deployed with every release,
   for a script that runs perhaps twice a year.

   So they are installed on first use with --no-save, which leaves both
   package.json and package-lock.json untouched.                           */

const DEPS = [
  '@gltf-transform/core@^4.5.0',
  '@gltf-transform/extensions@^4.5.0',
  '@gltf-transform/functions@^4.5.0',
  'meshoptimizer@^0.25.0',
  'sharp@^0.34.0'
];

async function loadDeps() {
  const [core, extensions, functions, meshopt, sharpMod] = await Promise.all([
    import('@gltf-transform/core'),
    import('@gltf-transform/extensions'),
    import('@gltf-transform/functions'),
    import('meshoptimizer'),
    import('sharp')
  ]);
  return {
    NodeIO: core.NodeIO,
    ALL_EXTENSIONS: extensions.ALL_EXTENSIONS,
    EXTMeshoptCompression: extensions.EXTMeshoptCompression,
    fns: functions,
    MeshoptSimplifier: meshopt.MeshoptSimplifier,
    MeshoptEncoder: meshopt.MeshoptEncoder,
    sharp: sharpMod.default || sharpMod
  };
}

let deps;
try {
  deps = await loadDeps();
} catch (err) {
  if (err && err.code !== 'ERR_MODULE_NOT_FOUND') throw err;
  console.log('First run — installing the bake tool\'s dependencies.');
  console.log('(--no-save: package.json and package-lock.json are not touched.)\n');
  execFileSync('npm', ['install', '--no-save', '--no-audit', '--no-fund', ...DEPS],
               { stdio: 'inherit' });
  console.log('');
  deps = await loadDeps();
}

const { NodeIO, ALL_EXTENSIONS, EXTMeshoptCompression, MeshoptSimplifier, MeshoptEncoder, sharp } = deps;
const { dedup, flatten, join, weld, simplify, prune, textureCompress, quantize } = deps.fns;

/* ----------------------------------------------------------------- options */

const argv = process.argv.slice(2);
const flag = (name, fallback) => {
  const i = argv.indexOf('--' + name);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : fallback;
};
const has = (name) => argv.includes('--' + name);

const BUCKET  = flag('bucket', 'shelves-photos');
const PREFIX  = flag('prefix', '3d-models');
const TRIS    = Number(flag('tris', 350000));
const TEX     = Number(flag('tex', 3072));
const QUALITY = Number(flag('quality', 82));
const FORCE   = has('force');
const LOCAL   = flag('local', null);          // a folder of .glb instead of R2
const REMOTE  = !LOCAL;

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'nook-bake-'));
const MB = (n) => (n / 1048576).toFixed(2) + ' MB';

/* ------------------------------------------------------------------ wrangler */

function wrangler(args, opts = {}) {
  return execFileSync('npx', ['wrangler', ...args], {
    encoding: opts.binary ? 'buffer' : 'utf8',
    stdio: ['ignore', 'pipe', 'inherit'],
    maxBuffer: 1024 * 1024 * 512
  });
}

function listMasters() {
  if (LOCAL) {
    return fs.readdirSync(LOCAL)
      .filter((f) => f.endsWith('.glb'))
      .map((f) => ({ key: path.join(LOCAL, f), slug: path.basename(f, '.glb') }));
  }
  /* `r2 object list` isn't in every wrangler; the bucket listing comes back as
     JSON from the API sub-command, and we only want the top level — anything
     under web/ is our own output. */
  const raw = wrangler(['r2', 'bucket', 'object', 'list', BUCKET, '--prefix', PREFIX + '/']);
  let keys;
  try {
    const parsed = JSON.parse(raw);
    keys = (parsed.objects || parsed.result || parsed).map((o) => o.key || o.name);
  } catch {
    keys = raw.split('\n').map((l) => l.trim()).filter((l) => l.endsWith('.glb'));
  }
  return keys
    .filter((k) => k && k.endsWith('.glb') && !k.includes('/web/'))
    .map((k) => ({ key: k, slug: path.basename(k, '.glb') }));
}

function pull(key, dest) {
  if (LOCAL) { fs.copyFileSync(key, dest); return; }
  wrangler(['r2', 'object', 'get', `${BUCKET}/${key}`, '--file', dest, '--remote']);
}

function push(file, key) {
  if (LOCAL) { fs.copyFileSync(file, path.join(LOCAL, 'web', path.basename(key))); return; }
  wrangler([
    'r2', 'object', 'put', `${BUCKET}/${key}`,
    '--file', file, '--remote',
    '--content-type', 'model/gltf-binary',
    '--cache-control', 'public, max-age=31536000, immutable'
  ]);
}

function alreadyThere(key) {
  if (FORCE) return false;
  if (LOCAL) return fs.existsSync(path.join(LOCAL, 'web', path.basename(key)));
  try {
    wrangler(['r2', 'object', 'get', `${BUCKET}/${key}`, '--file', path.join(TMP, 'probe.bin'), '--remote']);
    return true;
  } catch { return false; }
}

/* --------------------------------------------------------------- the bake */

await MeshoptSimplifier.ready;
await MeshoptEncoder.ready;

const io = new NodeIO()
  .registerExtensions(ALL_EXTENSIONS)
  .registerDependencies({ 'meshopt.encoder': MeshoptEncoder });

async function bake(src, dst) {
  const doc = await io.read(src);
  const root = doc.getRoot();

  const count = () => {
    let t = 0;
    for (const mesh of root.listMeshes())
      for (const prim of mesh.listPrimitives()) {
        const idx = prim.getIndices();
        t += (idx ? idx.getCount() : prim.getAttribute('POSITION').getCount()) / 3;
      }
    return t;
  };

  const before = count();

  await doc.transform(
    dedup(), flatten(), join(),
    /* welding first matters: the scans come through as triangle soup, and the
       simplifier cannot collapse an edge whose two sides are separate vertices */
    weld({ tolerance: 0.0001 }),
    simplify({ simplifier: MeshoptSimplifier, ratio: Math.min(1, TRIS / before), error: 0.004 }),
    prune()
  );

  /* the model's own proportions, for nook_models.aspect */
  let min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (const mesh of root.listMeshes())
    for (const prim of mesh.listPrimitives()) {
      const a = prim.getAttribute('POSITION');
      const mn = a.getMin([]), mx = a.getMax([]);
      for (let i = 0; i < 3; i++) { min[i] = Math.min(min[i], mn[i]); max[i] = Math.max(max[i], mx[i]); }
    }

  await doc.transform(
    textureCompress({ encoder: sharp, targetFormat: 'webp', resize: [TEX, TEX], quality: QUALITY }),
    quantize({ quantizePosition: 14, quantizeNormal: 10, quantizeTexcoord: 12 })
  );
  doc.createExtension(EXTMeshoptCompression)
    .setRequired(true)
    .setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.QUANTIZE });

  await io.write(dst, doc);

  return {
    before: Math.round(before),
    after: Math.round(count()),
    aspect: +((max[0] - min[0]) / (max[1] - min[1])).toFixed(3)
  };
}

/* ------------------------------------------------------------------- run */

const masters = listMasters();
if (!masters.length) {
  console.error(`No .glb found under ${LOCAL || `${BUCKET}/${PREFIX}/`}.`);
  process.exit(1);
}
if (LOCAL) fs.mkdirSync(path.join(LOCAL, 'web'), { recursive: true });

console.log(`${masters.length} master${masters.length === 1 ? '' : 's'} → ${TRIS.toLocaleString()} tris, ${TEX}² textures\n`);

const rows = [];
let inTotal = 0, outTotal = 0, skipped = 0;

for (const { key, slug } of masters) {
  const webKey = LOCAL ? `web/${slug}.glb` : `${PREFIX}/web/${slug}.glb`;
  if (alreadyThere(webKey)) {
    console.log(`  ${slug.padEnd(22)} already baked — skipping (use --force to redo)`);
    skipped++;
    continue;
  }

  const src = path.join(TMP, slug + '.master.glb');
  const dst = path.join(TMP, slug + '.web.glb');
  process.stdout.write(`  ${slug.padEnd(22)} pulling…`);
  pull(key, src);
  process.stdout.write(' baking…');
  const r = await bake(src, dst);
  process.stdout.write(' pushing…');
  push(dst, webKey);

  const inB = fs.statSync(src).size, outB = fs.statSync(dst).size;
  inTotal += inB; outTotal += outB;
  rows.push({ slug, key, aspect: r.aspect, master_bytes: inB, web_bytes: outB });
  console.log(` ${MB(inB)} → ${MB(outB)}   ${r.before.toLocaleString()} → ${r.after.toLocaleString()} tris`);
  fs.rmSync(src); fs.rmSync(dst);
}

fs.rmSync(TMP, { recursive: true, force: true });

if (rows.length) {
  console.log(`\n  ${MB(inTotal)} → ${MB(outTotal)}  (${(inTotal / outTotal).toFixed(0)}× smaller)`);
  console.log('\nSQL for any nook not yet in the catalogue:\n');
  for (const r of rows) {
    const name = r.slug.replace(/_nook$/, '').replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
    console.log(
      `INSERT OR IGNORE INTO nook_models (slug, name, object_key, aspect) VALUES ` +
      `('${r.slug}', '${name}', '${r.key}', ${r.aspect});`
    );
    console.log(
      `UPDATE nook_models SET aspect = ${r.aspect}, master_bytes = ${r.master_bytes}, ` +
      `web_bytes = ${r.web_bytes} WHERE slug = '${r.slug}';`
    );
  }
}
if (skipped) console.log(`\n${skipped} already baked.`);
