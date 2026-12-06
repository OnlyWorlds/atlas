// Equal as JSON values (spec §2e, S1): objects by their keys, lists in their order, numbers and
// strings as they are; a `text` whose content is itself JSON is compared as the value it holds.
export function jsonEqual(a, b, path = '$') {
  if (typeof a === 'string' && typeof b === 'string') {
    if (a === b) return null;
    const pa = tryParse(a), pb = tryParse(b);
    if (pa.ok && pb.ok) return jsonEqual(pa.v, pb.v, path + '<json>');
    return `${path}: ${JSON.stringify(a).slice(0, 120)} != ${JSON.stringify(b).slice(0, 120)}`;
  }
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') {
    return Object.is(a, b) || a === b ? null : `${path}: ${JSON.stringify(a)?.slice(0, 120)} != ${JSON.stringify(b)?.slice(0, 120)}`;
  }
  if (Array.isArray(a) !== Array.isArray(b)) return `${path}: list vs object`;
  if (Array.isArray(a)) {
    if (a.length !== b.length) return `${path}: length ${a.length} != ${b.length}`;
    for (let i = 0; i < a.length; i++) { const d = jsonEqual(a[i], b[i], `${path}[${i}]`); if (d) return d; }
    return null;
  }
  const ka = Object.keys(a).sort(), kb = Object.keys(b).sort();
  if (ka.join('\u0000') !== kb.join('\u0000')) return `${path}: keys [${ka}] != [${kb}]`;
  for (const k of ka) { const d = jsonEqual(a[k], b[k], `${path}.${k}`); if (d) return d; }
  return null;
}
function tryParse(s) { try { return { ok: true, v: JSON.parse(s) }; } catch { return { ok: false }; } }
