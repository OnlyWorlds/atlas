/**
 * A made-up house for the family tree: two parents with parents of one of
 * them, a full and a half sibling, two marriages and a child whose other
 * parent nobody named. Ids are uuids made from a word, so a test names people.
 */
export interface Row { id: string; type: string; name?: string; [field: string]: unknown }

export const idOf = (word: string): string => {
  let hex = '';
  for (const c of word) hex += c.charCodeAt(0).toString(16).padStart(2, '0');
  hex = hex.padEnd(32, '0').slice(0, 32);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20)}`;
};

export const person = (word: string, name: string, born?: number, died?: number, extra: Record<string, unknown> = {}): Row => ({
  id: idOf(word), type: 'character', name,
  ...(born !== undefined ? { birth_date: born } : {}), ...(died !== undefined ? { death_date: died } : {}), ...extra,
});

let n = 0;
const kin = (subtype: string, actor: string | null, characters: string[], extra: Record<string, unknown> = {}): Row => ({
  id: idOf(`rel${String(++n).padStart(4, '0')}`), type: 'relation', name: subtype, supertype: 'Kinship', subtype,
  ...(actor ? { actor: idOf(actor) } : {}), characters: characters.map(idOf), ...extra,
});
export const parent = (actor: string | null, children: string[], extra: Record<string, unknown> = {}): Row => kin('Parent', actor, children, extra);
export const marriage = (a: string, b: string, from?: number, to?: number, extra: Record<string, unknown> = {}): Row =>
  kin('Marriage', null, [a, b], { ...(from !== undefined ? { start_date: from } : {}), ...(to !== undefined ? { end_date: to } : {}), ...extra });

export const house = (): Row[] => [
  person('aldric', 'Aldric Ferrow', 1150, 1201), person('edda', 'Edda Marl', 1156, 1209), person('maud', 'Maud Tarn', 1151),
  person('gerold', 'Gerold Ferrow', 1121, 1178), person('marsaili', 'Marsaili Dunn', 1127, 1190),
  person('osmund', 'Osmund Ferrow', 1180, 1239), person('ysolde', 'Ysolde Ferrow', 1183, 1240), person('corwin', 'Corwin Tarn', 1172),
  person('elin', 'Elin Harrow', 1184, 1214), person('brida', 'Brida Voss', 1190, 1251),
  person('rowan', 'Rowan Ferrow', 1204), person('tess', 'Tess Ferrow', 1207, 1262), person('piers', 'Piers Ferrow', 1218, 1270),
  person('wat', 'Wat of the Mill', 1200), person('joan', 'Joan Aske', 1206), person('hugh', 'Hugh Ferrow', 1228), person('alys', 'Alys Ferrow', 1231),
  parent('aldric', ['osmund', 'ysolde', 'corwin']), parent('edda', ['osmund', 'ysolde']), marriage('aldric', 'edda', 1178, 1201),
  parent('maud', ['corwin']), parent(null, ['wat']), parent('gerold', ['aldric']), parent('marsaili', ['aldric']),
  parent('osmund', ['wat', 'rowan', 'tess', 'piers']), parent('elin', ['rowan', 'tess']), parent('brida', ['piers']),
  marriage('osmund', 'elin', 1203, 1214), marriage('osmund', 'brida', 1216),
  parent('rowan', ['hugh', 'alys']), parent('joan', ['hugh', 'alys']), marriage('rowan', 'joan', 1226),
];

/** Twelve children by five marriages, with brothers and sisters on both sides. */
export const greatHouse = (): Row[] => {
  const wives = ['Isolde Vane', 'Marguerite of Ashdown', 'Bertrada Holt', 'Philippa Greywater', 'Anselma Roe'];
  const kids = ['Edric', 'Maud', 'Osric', 'Aveline', 'Godfrey', 'Rohese', 'Thurstan', 'Emmeline', 'Ranulf', 'Sibylla', 'Wymarc', 'Hawise'];
  const sibs = ['Baldwin', 'Cecily', 'Drogo', 'Eluned', 'Fulk'];
  const wife = (i: number) => `wife${i}`, kid = (i: number) => `kid${i}`, sib = (i: number) => `sib${i}`;
  return [
    person('harald', 'Harald Brackenmoor', 1100, 1171), person('sire', 'Wulfstan Brackenmoor', 1071, 1129), person('dam', 'Gytha Thorne', 1078, 1140), person('second', 'Orla Fenwick', 1085, 1150),
    ...wives.map((w, i) => person(wife(i), w, 1102 + i * 6, 1125 + i * 9)),
    ...kids.map((k, i) => person(kid(i), `${k} Brackenmoor`, 1121 + i * 3)),
    ...sibs.map((s, i) => person(sib(i), `${s} Brackenmoor`, 1102 + i * 2)),
    parent('sire', ['harald', ...sibs.map((_, i) => sib(i))]), parent('dam', ['harald', sib(0), sib(1), sib(2)]), parent('second', [sib(3), sib(4)]),
    parent('harald', kids.map((_, i) => kid(i))),
    ...wives.map((_, w) => parent(wife(w), kids.map((__, i) => i).filter(i => i % 5 === w).map(kid))),
    ...wives.map((_, w) => marriage('harald', wife(w), 1120 + w * 9, 1125 + w * 9)),
  ];
};
