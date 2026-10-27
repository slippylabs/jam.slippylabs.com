// Scene commands as text: `add box --at 3,4 --params '{"size":[1,2,1]}'`.
//
// The one parser behind tools/scene.mjs AND the studio's Script panel, so a
// line an AI writes works in either: pasted into the panel, or run after
// `node tools/scene.mjs <file>`. Pure: text in, op objects out
// (kit/core/sceneops.js applies them). Asset names are left unresolved
// ({ asset: 'barrel' }); the caller attaches a spec -- a starter, a file --
// because kit/core cannot import js/data.

export class CommandError extends Error {}

export const EDIT_COMMANDS = ['add', 'road', 'set', 'move', 'rotate', 'dup', 'repeat', 'rm', 'settle', 'crowd', 'street'];
const BOOL = new Set(['no-drop', 'drop', 'recursive', 'dry-run', 'json', 'strict', 'no-audit', 'quiet', 'force', 'face']);

/** Shell-ish words: whitespace splits, '...' and "..." group, \ escapes inside "...". */
export function tokenize(line) {
  const out = [];
  let cur = '', inWord = false, q = null;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (q) {
      if (ch === q) { q = null; continue; }
      if (ch === '\\' && q === '"' && i + 1 < line.length) { cur += line[++i]; continue; }
      cur += ch;
      continue;
    }
    if (ch === "'" || ch === '"') { q = ch; inWord = true; continue; }
    if (/\s/.test(ch)) { if (inWord) { out.push(cur); cur = ''; inWord = false; } continue; }
    cur += ch; inWord = true;
  }
  if (q) throw new CommandError(`unclosed ${q} quote`);
  if (inWord) out.push(cur);
  return out;
}

/** Positionals and --flags. Only a double dash starts a flag, so "-3,4" is a number. */
export function splitArgs(words) {
  const pos = [], flags = {};
  for (let i = 0; i < words.length; i++) {
    const a = words[i];
    if (a.startsWith('--') && a.length > 2) {
      const k = a.slice(2);
      const v = words[i + 1];
      if (BOOL.has(k) || v === undefined || v.startsWith('--')) flags[k] = true;
      else { flags[k] = v; i++; }
    } else pos.push(a);
  }
  return { pos, flags };
}

const nums = (s, n, what) => {
  const v = String(s).split(',').map((x) => (x.trim() === '' ? NaN : Number(x)));
  if (v.length !== n || !v.every(Number.isFinite)) throw new CommandError(`${what} must be ${n} comma-separated numbers (got "${s}")`);
  return v;
};
const json = (s, what) => { try { return JSON.parse(s); } catch (e) { throw new CommandError(`${what} is not JSON: ${e.message}`); } };
const value = (s) => { try { return JSON.parse(s); } catch { return s; } };

/**
 * One edit command (already split) -> an op. `add asset:<x>` gives
 * { asset: x } (or { assetFile: x } for a .json path) for the caller to resolve.
 */
export function commandToOp(cmd, pos, flags) {
  const need = (v, usage) => { if (v === undefined || v === '') throw new CommandError(usage); return v; };
  const drop = flags['no-drop'] ? false : flags.drop ? true : undefined;
  switch (cmd) {
    case 'add': {
      const what = need(pos[0], 'add <type | asset:<name>> -- types: box, sphere, cylinder, ramp, stairs, rail, terrain, scatter, zone, spawn, group, prefab');
      const op = { op: 'add' };
      if (what.startsWith('asset:')) {
        const ref = what.slice(6);
        if (/\.json$/.test(ref)) op.assetFile = ref; else op.asset = ref;
      } else op.type = what;
      if (flags.at) op.at = nums(flags.at, 2, '--at');
      if (flags.pos) op.pos = nums(flags.pos, 3, '--pos');
      if (flags.rot) op.rot = String(flags.rot).includes(',') ? nums(flags.rot, 3, '--rot') : nums(flags.rot, 1, '--rot')[0];
      if (flags.params) op.params = json(flags.params, '--params');
      for (const k of ['name', 'id', 'role', 'material', 'parent', 'collider']) if (typeof flags[k] === 'string') op[k] = flags[k];
      if (drop === false) op.drop = false;
      return op;
    }
    case 'road': {
      if (pos.length < 2) throw new CommandError('road x,z x,z ... (at least two points)');
      const op = { op: 'road', points: pos.map((p, i) => nums(p, 2, `point ${i + 1}`)) };
      if (flags.params) op.params = json(flags.params, '--params');
      for (const k of ['kind', 'name', 'id']) if (typeof flags[k] === 'string') op[k] = flags[k];
      return op;
    }
    case 'set': {
      const id = need(pos[0], 'set <id> path=value ...');
      const set = {};
      for (const kv of pos.slice(1)) {
        const i = kv.indexOf('=');
        if (i < 1) throw new CommandError(`set <id> path=value ... ("${kv}" has no =)`);
        set[kv.slice(0, i)] = value(kv.slice(i + 1));
      }
      if (!Object.keys(set).length) throw new CommandError('set <id> path=value ...');
      return { op: 'set', id, set, drop: !!flags.drop };
    }
    case 'move': {
      const op = { op: 'move', id: need(pos[0], 'move <id> --to x,z | --by dx,dy,dz | --pos x,y,z') };
      if (flags.to) op.to = nums(flags.to, 2, '--to');
      if (flags.by) op.by = nums(flags.by, 3, '--by');
      if (flags.pos) op.pos = nums(flags.pos, 3, '--pos');
      if (!op.to && !op.by && !op.pos && drop !== true) throw new CommandError('move <id> --to x,z | --by dx,dy,dz | --pos x,y,z (or --drop to re-rest it where it is)');
      if (drop !== undefined) op.drop = drop;
      return op;
    }
    case 'rotate': {
      const id = need(pos[0], 'rotate <id> <deg | x,y,z>');
      const r = need(pos[1], 'rotate <id> <deg | x,y,z>');
      return { op: 'rotate', id, rot: r.includes(',') ? nums(r, 3, 'rotation') : nums(r, 1, 'rotation')[0], drop: !!flags.drop };
    }
    case 'dup': {
      const op = { op: 'dup', id: need(pos[0], 'dup <id> [--at x,z]') };
      if (flags.at) op.at = nums(flags.at, 2, '--at');
      if (drop === false) op.drop = false;
      return op;
    }
    case 'repeat': {
      const usage = 'repeat <id> --count n --step dx,dz | --grid nx,nz --step dx,dz | --ring n --radius r [--face]';
      const op = { op: 'repeat', id: need(pos[0], usage) };
      if (flags.ring) {
        op.ring = nums(flags.ring, 1, '--ring')[0];
        op.radius = nums(need(flags.radius, usage), 1, '--radius')[0];
        if (flags.face) op.face = true;
      } else {
        op.step = nums(need(flags.step, usage), 2, '--step');
        if (flags.grid) op.grid = nums(flags.grid, 2, '--grid');
        else op.count = nums(need(flags.count, usage), 1, '--count')[0];
      }
      if (drop === false) op.drop = false;
      return op;
    }
    case 'crowd': {
      // --role guard | --role guard:2,villager:5 | --animal sheep
      const op = { op: 'crowd' };
      if (typeof flags.animal === 'string') op.animal = flags.animal;
      else if (typeof flags.role === 'string') {
        if (flags.role.includes(':') || flags.role.includes(',')) {
          op.role = {};
          for (const part of flags.role.split(',')) {
            const [r, w] = part.split(':');
            const n = w === undefined ? 1 : Number(w);
            if (!r || !(n > 0)) throw new CommandError(`--role ${flags.role}: write role:weight,role:weight (e.g. guard:2,villager:5)`);
            op.role[r.trim()] = n;
          }
        } else op.role = flags.role;
      }
      if (flags.count) op.count = nums(flags.count, 1, '--count')[0];
      if (flags.near) op.near = nums(flags.near, 2, '--near');
      if (flags.radius) op.radius = nums(flags.radius, 1, '--radius')[0];
      if (flags.seed) op.seed = nums(flags.seed, 1, '--seed')[0];
      if (typeof flags.clips === 'string') op.clips = flags.clips.split(',').map((x) => x.trim()).filter(Boolean);
      return op;
    }
    case 'street': {
      const usage = 'street x,z x,z [--district town] [--side left|right|both] [--setback m] [--gap m] [--seed n]   or   street --road <id> ...';
      const op = { op: 'street' };
      if (typeof flags.road === 'string') op.road = flags.road;
      else {
        if (pos.length !== 2) throw new CommandError(usage);
        op.from = nums(pos[0], 2, 'from'); op.to = nums(pos[1], 2, 'to');
      }
      for (const k of ['district', 'side']) if (typeof flags[k] === 'string') op[k] = flags[k];
      for (const k of ['setback', 'gap', 'seed']) if (flags[k] !== undefined) op[k] = nums(flags[k], 1, `--${k}`)[0];
      return op;
    }
    case 'rm': return { op: 'rm', id: need(pos[0], 'rm <id> [--recursive]'), recursive: !!flags.recursive };
    case 'settle': return { op: 'settle', ids: pos.slice() };
    default: throw new CommandError(`unknown command "${cmd}" -- one of ${EDIT_COMMANDS.join(', ')}`);
  }
}

/**
 * A pasted script -> ops. Either JSON (an array of ops, or one op), or one
 * command per line. Blank lines and # comments are skipped, and a line may
 * carry the shell prefix an AI copies along with it (`node tools/scene.mjs
 * town.json add ...`, `$T add ...`): everything before the first command word
 * is dropped. Errors name the line.
 */
export function parseScript(text) {
  const t = String(text || '').trim();
  if (!t) return [];
  if (t[0] === '[' || t[0] === '{') {
    let v;
    try { v = JSON.parse(t); } catch (e) { throw new CommandError(`not valid JSON: ${e.message}`); }
    const ops = Array.isArray(v) ? v : [v];
    ops.forEach((op, i) => { if (!op || typeof op !== 'object' || typeof op.op !== 'string') throw new CommandError(`item ${i + 1} is not an op like { "op": "add", ... }`); });
    return ops;
  }
  const ops = [];
  t.split(/\r?\n/).forEach((raw, i) => {
    const line = raw.replace(/^\s*(\$|>)\s+/, '').trim();
    if (!line || line.startsWith('#') || line.startsWith('//')) return;
    try {
      const words = tokenize(line);
      const at = words.findIndex((w) => EDIT_COMMANDS.includes(w));
      if (at < 0) throw new CommandError(`no command in "${line}" -- one of ${EDIT_COMMANDS.join(', ')}`);
      const { pos, flags } = splitArgs(words.slice(at + 1));
      ops.push(commandToOp(words[at], pos, flags));
    } catch (e) {
      if (e instanceof CommandError) throw new CommandError(`line ${i + 1}: ${e.message}`);
      throw e;
    }
  });
  return ops;
}

/**
 * Give every add-an-asset op its spec. `lookup(name)` returns a spec (a
 * starter, say) or null. A name already in the scene's assets is used as it
 * is; `type: "asset:x"` in a JSON op means the same as `asset: "x"`.
 * Unknown names are left for sceneops to report, with its hint.
 */
export function attachAssets(ops, scene, lookup) {
  return ops.map((op) => {
    if (!op || typeof op !== 'object' || op.op !== 'add') return op;
    const o = { ...op };
    if (typeof o.type === 'string' && o.type.startsWith('asset:')) { o.asset = o.type.slice(6); delete o.type; }
    if (o.asset && !o.spec && !scene.assets?.[o.asset]) {
      const spec = lookup(o.asset);
      if (spec) o.spec = spec;
    }
    return o;
  });
}

const fmt = (v) => v.map((x) => +x.toFixed(3)).join(', ');

/**
 * What each op did, as lines: { level: 'op' | 'note' | 'warn', text }. The
 * CLI prints them and the Script panel lists them, in the same words.
 */
export function resultLines(results, scene) {
  const lines = [];
  const byId = new Map(scene.objects.map((o) => [o.id, o]));
  for (const r of results) {
    const o = byId.get(r.id);
    let s;
    switch (r.op) {
      case 'add': { const ty = r.type || o?.type || '?', as = r.asset || (o?.type === 'mesh' ? o.params.asset : null); s = `added ${r.id} (${ty}${as ? ` ${as}` : ''}) at (${fmt(r.position || o.position)})${o ? '' : ' (removed later in this batch)'}`; break; }
      case 'road': s = o ? `added ${r.id} (road, ${o.params.kind}, ${o.params.points.length} points, ${o.params.width} m wide)` : `added ${r.id} (road)`; break;
      case 'repeat': s = `repeated ${r.id}: ${r.ids.length} cop${r.ids.length === 1 ? 'y' : 'ies'} (${r.ids.length > 6 ? `${r.ids.slice(0, 3).join(', ')} ... ${r.ids[r.ids.length - 1]}` : r.ids.join(', ')})${r.nothingBelowIds ? ` -- ${r.nothingBelowIds.length} with NOTHING BELOW` : ''}`; break;
      case 'dup': s = `copied to ${r.ids.join(', ')}${r.position || o ? ` at (${fmt(r.position || o.position)})` : ''}`; break;
      case 'settle': s = r.moved.length ? `settled ${r.moved.map((m) => `${m.id} (${m.by > 0 ? '+' : ''}${m.by} m)`).join(', ')}` : 'settle: everything already rests on what is below it'; break;
      case 'crowd': s = `crowd: ${r.ids.length} added (${r.ids.length > 6 ? `${r.ids.slice(0, 3).join(', ')} ... ${r.ids[r.ids.length - 1]}` : r.ids.join(', ')})${r.skipped?.length ? ` -- NO ROOM for ${r.skipped.length}: ${r.skipped.join(', ')}` : ''}`; break;
      case 'street': s = `street: ${r.ids.length} buildings (${r.ids.length > 6 ? `${r.ids.slice(0, 3).join(', ')} ... ${r.ids[r.ids.length - 1]}` : r.ids.join(', ')})`; break;
      case 'rm': s = `removed ${r.removed.join(', ')}${r.assetsRemoved.length ? `; unused assets dropped: ${r.assetsRemoved.join(', ')}` : ''}`; break;
      default: s = `${r.op} ${r.id} -> (${fmt(r.position || o.position)}) rot (${fmt(r.rotation || o.rotation)})`;
    }
    if (r.on) s += ` on ${r.on}`;
    if (r.gap) s += ` -- ${r.gap > 0 ? `FLOATS ${r.gap} m above` : `SUNK ${-r.gap} m into`} ${r.over} (rest it with: move ${r.id} --drop)`;
    if (r.nothingBelow) s += ' -- NOTHING BELOW it, left where it was';
    lines.push({ level: r.gap || r.nothingBelow || r.skipped?.length ? 'warn' : 'op', main: true, text: s });
    if (r.unevenness > 0.05) lines.push({ level: 'note', text: `note: the ground under it varies by ${r.unevenness} m -- it rests on the highest point; one side is in the air` });
    if (r.disturbed?.length) lines.push({ level: 'warn', text: `WARN: the ground moved under ${r.disturbed.map((d) => `${d.id} (${d.groundMoved === null ? 'now nothing below' : `${d.groundMoved > 0 ? '+' : ''}${d.groundMoved} m`})`).join(', ')} -- re-rest with: settle ${r.disturbed.map((d) => d.id).join(' ')}` });
    if (r.overlaps?.length) lines.push({ level: 'warn', text: `WARN: overlaps ${r.overlaps.join(', ')} (find room with: free --size w,d --near x,z)` });
  }
  return lines;
}
