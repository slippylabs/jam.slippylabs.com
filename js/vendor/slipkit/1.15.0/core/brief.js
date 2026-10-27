// The scene brief: everything an AI (or a person picking the project up)
// needs to know about a scene before editing it, as JSON and as Markdown.
//
//   sceneBrief(compiled, { lookdev, physics, audit, animations, camera })
//
// It also profiles the scene -- per-object triangle and draw costs, the
// post-effect bill, texture memory -- and turns what it finds into concrete
// suggestions. Deterministic: the same scene gives byte-identical output, so a
// brief can be diffed between versions (tools/brief.mjs checks that).

import { geometryFor, triangleCount, scatterParts } from './geom.js';
import { auditScene } from './audit.js';
import { roadLength } from './road.js';

const r2 = (v) => Math.round(v * 100) / 100;
const POST_COST = { bloom: 1.0, ao: 2.2, outline: 1.3, vignette: 0.1, smaa: 0.4 };   // rough full-screen-pass weights

export function sceneBrief(compiled, { lookdev = null, physics = null, audit = null, animations = null, camera = null } = {}) {
  const a = audit || auditScene(compiled);
  const B = compiled.bounds;
  const counts = {};
  for (const p of compiled.prims) if (p.render !== false) counts[p.type] = (counts[p.type] || 0) + 1;
  const costs = [];
  let texMem = 0;
  const textures = new Set();
  for (const p of compiled.prims) {
    if (p.render === false) continue;
    let tris = 0, draws = 1;
    if (p.type === 'scatter') {
      const parts = scatterParts(p.params.kind, p.params.seed, p.assetSpec);
      draws = parts.length;
      tris = parts.reduce((s, pt) => s + triangleCount(pt.geom), 0) * (p.instances?.length || 0);
    } else {
      const g = geometryFor(p);
      tris = g ? triangleCount(g) : 0;
    }
    if (p.material.texture) {
      const key = JSON.stringify(p.material.texture);
      if (!textures.has(key)) { textures.add(key); texMem += 256 * 256 * 4 * 3 * 1.33; }   // albedo + normal + roughness, with mips
    }
    costs.push({ id: p.id, name: p.name, type: p.type, tris, draws });
  }
  costs.sort((x, y) => y.tris - x.tris || x.id.localeCompare(y.id));
  const totalTris = costs.reduce((s, c) => s + c.tris, 0), totalDraws = costs.reduce((s, c) => s + c.draws, 0);

  // Repeated identical statics: the classic "should be instanced".
  const sig = new Map();
  for (const p of compiled.prims) {
    if (p.render === false || p.type === 'scatter' || p.type === 'terrain' || p.physics.role === 'dynamic') continue;
    const k = `${p.type}|${JSON.stringify(p.params)}|${JSON.stringify(p.material)}`;
    sig.set(k, (sig.get(k) || 0) + 1);
  }
  const repeats = [...sig.entries()].filter(([, n]) => n >= 8).map(([k, n]) => ({ type: k.split('|')[0], copies: n }));

  const post = lookdev ? Object.entries({ bloom: lookdev.post.bloom.enabled, ao: lookdev.post.ao.enabled, outline: lookdev.post.outline.enabled, vignette: lookdev.post.vignette.enabled, smaa: lookdev.post.smaa })
    .filter(([, on]) => on).map(([k]) => k) : [];
  const postCost = r2(post.reduce((s, k) => s + POST_COST[k], 0));

  const suggestions = [];
  const budget = compiled.budget || { triangles: 150000, drawCalls: 300 };
  if (!compiled.spawns.length) suggestions.push('No spawn point: add one so games and the Physics tab know where the player starts.');
  if (totalDraws > budget.drawCalls * 0.7) suggestions.push(`Draw calls are ${totalDraws} of a ${budget.drawCalls} budget: merge static pieces that share a material, or scatter repeats.`);
  if (totalTris > budget.triangles * 0.7) suggestions.push(`Triangles are ${totalTris} of ${budget.triangles}: the top cost is "${costs[0]?.name}" (${costs[0]?.tris}).`);
  for (const r of repeats) suggestions.push(`${r.copies} identical ${r.type} objects: make them a prefab or a scatter so they draw instanced.`);
  if (lookdev?.shadows.mapSize >= 4096) suggestions.push('Shadow map 4096 costs 4x the memory of 2048; the fitted frustum usually makes 2048 enough.');
  if (post.includes('ao') && totalTris > 80000) suggestions.push('Ambient occlusion is the most expensive post pass; on a heavy scene try it off on low-end devices.');
  const terr = compiled.prims.filter((p) => p.type === 'terrain');
  for (const t of terr) if (t.params.res > 129) suggestions.push(`Terrain "${t.name}" at ${t.params.res}x${t.params.res} is ${(t.params.res - 1) ** 2 * 2} triangles; 129 is plenty for most games.`);
  if (!compiled.zones.length && compiled.spawns.length) suggestions.push('No zones: add a win or checkpoint zone to give the level a goal.');
  const dyn = compiled.prims.filter((p) => p.physics.role === 'dynamic').length;
  if (dyn > 150) suggestions.push(`${dyn} dynamic bodies: past ~150, solver time dominates on phones.`);

  const brief = {
    format: 'slipstudio.brief', version: 1,
    name: compiled.name,
    bounds: { min: B.min.map(r2), max: B.max.map(r2), size: B.max.map((v, i) => r2(v - B.min[i])) },
    counts,
    spawns: compiled.spawns.map((s) => ({ id: s.id, name: s.name, p: s.p.map(r2) })),
    zones: compiled.zones.map((z) => ({ id: z.id, name: z.name, event: z.event, label: z.label, p: z.p.map(r2), size: z.half.map((h) => r2(h * 2)), once: z.once })),
    prefabs: Object.entries(compiled.prefabs || {}).map(([id, pf]) => ({ id, name: pf.name, parts: pf.objects.length })),
    terrain: terr.map((t) => ({ id: t.id, size: t.params.size, res: t.params.res, heightRange: [r2(t.shape.minY), r2(t.shape.maxY)] })),
    roads: compiled.prims.filter((p) => p.type === 'road').map((p) => ({
      id: p.id, name: p.name, kind: p.params.kind, width: p.params.width, length: r2(roadLength(p.params)), points: p.params.points.length,
      closed: p.params.closed, follows: p.params.drape, graded: p.drape.graded.some(Boolean), joins: p.drape.joins.filter(Boolean).length,
      junctions: (p.junctions || []).length,
      corners: (p.junctions || []).reduce((n, j) => n + j.corners, 0), crossings: (p.junctions || []).reduce((n, j) => n + j.crossings, 0),
      furniture: compiled.prims.filter((q) => q.owner === p.id).map((q) => q.furniture).sort(),
      bridges: (p.bridges || []).map((b) => ({ length: b.length, piers: b.piers })),
    })),
    scatter: compiled.prims.filter((p) => p.type === 'scatter').map((p) => ({ id: p.id, kind: p.params.kind, placed: p.instances.length, of: p.params.count })),
    animations: animations ? animations.clips.map((c) => ({ id: c.id, name: c.name, duration: c.duration, loop: c.loop, targets: c.tracks.map((t) => t.target) })) : [],
    camera: camera ? { type: camera.type, distance: camera.distance, fov: camera.fov } : null,
    physics: physics ? { gravity: physics.gravity[1], rate: Math.round(1 / physics.dt), dynamicBodies: dyn, character: { walk: physics.character.walkSpeed, run: physics.character.runSpeed, jump: physics.character.jumpHeight, maxSlope: physics.character.maxSlope, step: physics.character.stepHeight } } : null,
    look: lookdev ? { name: lookdev.name, sky: lookdev.sky.mode, tone: lookdev.tone.mapping, fog: lookdev.fog.enabled, post, postCost } : null,
    budget: { triangles: totalTris, trianglesBudget: budget.triangles, drawCalls: totalDraws, drawCallsBudget: budget.drawCalls, textureMB: r2(texMem / 1048576) },
    costliest: costs.slice(0, 10),
    issues: a.issues.map((i) => ({ level: i.level, code: i.code, id: i.id, msg: i.msg })),
    suggestions,
  };
  return brief;
}

export function briefMarkdown(b) {
  const L = [];
  L.push(`# Scene brief: ${b.name}`, '');
  L.push(`Size ${b.bounds.size.join(' x ')} m. Objects: ${Object.entries(b.counts).map(([k, v]) => `${v} ${k}`).join(', ') || 'none'}.`, '');
  L.push(`Budget: ${b.budget.triangles} / ${b.budget.trianglesBudget} triangles, ${b.budget.drawCalls} / ${b.budget.drawCallsBudget} draw calls, ${b.budget.textureMB} MB textures.`, '');
  if (b.spawns.length) L.push(`Spawns: ${b.spawns.map((s) => `${s.name} at (${s.p.join(', ')})`).join('; ')}.`, '');
  if (b.roads.length) { L.push('## Roads', ''); for (const r of b.roads) L.push(`- **${r.name}**: ${r.kind}, ${r.width} m wide, ${r.length} m long over ${r.points} points${r.closed ? ', a loop' : ''}; follows ${r.follows}${r.graded ? ', grades the terrain' : ''}${r.junctions ? `, ${r.junctions} junction${r.junctions > 1 ? 's' : ''} (${r.corners} kerb corner${r.corners === 1 ? '' : 's'}, ${r.crossings} zebra crossing${r.crossings === 1 ? '' : 's'})` : ''}${r.furniture.length ? `; at its junctions: ${Object.entries(r.furniture.reduce((m, k) => ({ ...m, [k]: (m[k] || 0) + 1 }), {})).map(([k, n]) => `${n} ${k}`).join(', ')}` : ''}${r.bridges.length ? `, bridges: ${r.bridges.map((b) => `${b.length} m on ${b.piers} pier${b.piers === 1 ? '' : 's'}`).join(', ')}` : ''}`); L.push(''); }
  if (b.zones.length) { L.push('## Zones', ''); for (const z of b.zones) L.push(`- **${z.name}** (${z.event}${z.label ? `: ${z.label}` : ''}) at (${z.p.join(', ')}), ${z.size.join(' x ')} m${z.once ? ', fires once' : ''}`); L.push(''); }
  if (b.terrain.length) L.push(`Terrain: ${b.terrain.map((t) => `${t.size.join('x')} m at ${t.res}x${t.res}, heights ${t.heightRange.join('-')} m`).join('; ')}.`, '');
  if (b.scatter.length) L.push(`Scatter: ${b.scatter.map((s) => `${s.placed} ${s.kind}`).join(', ')}.`, '');
  if (b.prefabs.length) L.push(`Prefabs: ${b.prefabs.map((p) => `${p.name} (${p.parts} parts)`).join(', ')}.`, '');
  if (b.animations.length) L.push(`Animations: ${b.animations.map((a) => `${a.name} (${a.duration}s, ${a.loop})`).join(', ')}.`, '');
  if (b.physics) L.push(`Physics: gravity ${b.physics.gravity}, ${b.physics.rate} Hz, ${b.physics.dynamicBodies} dynamic bodies; character walk ${b.physics.character.walk} / run ${b.physics.character.run} m/s, jump ${b.physics.character.jump} m.`, '');
  if (b.look) L.push(`Look: ${b.look.name} (${b.look.sky} sky, ${b.look.tone} tone map${b.look.post.length ? `, post: ${b.look.post.join(', ')}` : ''}).`, '');
  L.push('## Costliest objects', '', '| object | type | triangles | draws |', '| --- | --- | ---: | ---: |');
  for (const c of b.costliest) L.push(`| ${c.name} | ${c.type} | ${c.tris} | ${c.draws} |`);
  L.push('');
  L.push('## Checks', '');
  if (!b.issues.length) L.push('- none');
  for (const i of b.issues) L.push(`- ${i.level}: ${i.id ? `${i.id}: ` : ''}${i.msg}`);
  L.push('', '## Suggestions', '');
  if (!b.suggestions.length) L.push('- none');
  for (const s of b.suggestions) L.push(`- ${s}`);
  return L.join('\n') + '\n';
}
