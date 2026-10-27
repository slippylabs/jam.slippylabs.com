#!/usr/bin/env node
// Stamp a staged web tree with the commit it was cut from, so a browser can never mix two releases.
//
//   node tools/stamp.mjs <web dir> <rev>          (tools/deploy.sh runs it on the browser's half)
//   node tools/stamp.mjs --check                  stamp a scratch copy of this checkout, and judge it
//
// ES-module imports carry no ?v=, and Cloudflare keeps a .js in the browser for hours: Deepdark once got a
// new main.js beside an old module and hung on its loading screen. So every first-party module URL becomes
// `...js?v=<rev>` (this file is Deepdark's tools/stamp.mjs, plus the Worker's `new URL('./worker.js', ...)`):
//   - every relative import in js/ (static `from '...'`, bare `import '...'`, dynamic `import('...')`) whose
//     target is NOT under js/vendor/ -- the vendored three.js and SlipKit carry their version in their path,
//     and stamping an import of one would load a second copy beside the one its own modules import;
//   - index.html's main.js and style.css.
// Every importer of a module gets the same URL, so each module still loads once.

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const IMPORT = /(\bfrom\s*|\bimport\s*\(\s*|\bimport\s+|\bnew URL\(\s*)(['"])(\.{1,2}\/[^'"?]+?\.js)\2/g;

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out); else if (e.name.endsWith('.js')) out.push(p);
  }
  return out;
}
const inVendor = (web, p) => path.relative(path.join(web, 'js', 'vendor'), p).split(path.sep)[0] !== '..';

export function stamp(web, rev) {
  if (!/^[0-9a-z]{4,40}$/.test(rev)) throw new Error(`stamp: a bad revision "${rev}"`);
  const report = { files: 0, imports: 0, missing: [] };
  for (const file of walk(path.join(web, 'js'))) {
    if (inVendor(web, file)) continue;
    const src = fs.readFileSync(file, 'utf8');
    let out = src.replace(IMPORT, (all, lead, q, spec) => {
      const target = path.resolve(path.dirname(file), spec);
      if (!fs.existsSync(target)) report.missing.push(`${path.relative(web, file)} -> ${spec}`);
      if (inVendor(web, target)) return all;
      report.imports++;
      return `${lead}${q}${spec}?v=${rev}${q}`;
    });
    if (out !== src) { fs.writeFileSync(file, out); report.files++; }
  }
  const html = path.join(web, 'index.html');
  const h = fs.readFileSync(html, 'utf8');
  const h2 = h.replace(/(js\/main\.js|style\.css)\?v=\w+/g, `$1?v=${rev}`);
  if (h2 === h || !h2.includes(`js/main.js?v=${rev}`)) throw new Error('stamp: index.html has no main.js?v= to stamp');
  fs.writeFileSync(html, h2);
  if (report.missing.length) throw new Error(`stamp: imports of files that are not there: ${report.missing.join(', ')}`);
  return report;
}

/** Every first-party module URL in a stamped tree: one URL per module, and every one carrying the rev. */
export function judge(web, rev) {
  const bad = [];
  const urls = new Map();   // target -> Set of spec suffixes seen
  for (const file of walk(path.join(web, 'js'))) {
    if (inVendor(web, file)) continue;
    const src = fs.readFileSync(file, 'utf8');
    for (const m of src.matchAll(/(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+|\bnew URL\(\s*)(['"])(\.{1,2}\/[^'"]+?)\1/g)) {
      const [spec, query = ''] = m[2].split('?');
      const target = path.resolve(path.dirname(file), spec);
      if (inVendor(web, target)) { if (query) bad.push(`${path.relative(web, file)}: a vendored import was stamped (${m[2]})`); continue; }
      if (query !== `v=${rev}`) bad.push(`${path.relative(web, file)}: ${m[2]} is not stamped with ${rev}`);
      if (!urls.has(target)) urls.set(target, new Set());
      urls.get(target).add(query);
    }
  }
  for (const [t, qs] of urls) if (qs.size > 1) bad.push(`${path.relative(web, t)} is imported under ${qs.size} URLs`);
  const html = fs.readFileSync(path.join(web, 'index.html'), 'utf8');
  if (!html.includes(`js/main.js?v=${rev}`) || !html.includes(`style.css?v=${rev}`)) bad.push('index.html is not stamped');
  return { bad, modules: urls.size };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (process.argv[2] === '--check') {
    // A scratch copy of this checkout's tracked files, stamped and judged; then the control: an unstamped
    // copy must be judged bad.
    const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'stamp-'));
    try {
      execFileSync('sh', ['-c', `git -C "${ROOT}" archive HEAD | tar -x -C "${tmp}"`]);
      // The working tree's own js/ and index.html (what is about to be committed), over HEAD's.
      fs.cpSync(path.join(ROOT, 'js'), path.join(tmp, 'js'), { recursive: true });
      fs.copyFileSync(path.join(ROOT, 'index.html'), path.join(tmp, 'index.html'));
      const control = judge(tmp, 'abc1234');
      const r = stamp(tmp, 'abc1234');
      const j = judge(tmp, 'abc1234');
      for (const b of j.bad) console.log(`FAIL ${b}`);
      console.log(`stamped ${r.imports} imports in ${r.files} files; ${j.modules} first-party modules, ${j.bad.length} problems`);
      console.log(control.bad.length ? `control: the unstamped tree was caught (${control.bad.length} problems)` : 'control FAILED: an unstamped tree passed');
      process.exit(j.bad.length || !control.bad.length ? 1 : 0);
    } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  }
  const [web, rev] = process.argv.slice(2);
  const r = stamp(web, rev);
  const j = judge(web, rev);
  if (j.bad.length) { console.error(j.bad.join('\n')); process.exit(1); }
  console.log(`stamped ${rev}: ${r.imports} imports in ${r.files} files, ${j.modules} modules`);
}
