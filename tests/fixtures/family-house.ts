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

/** Twelve children by five marriages, one after another, with brothers and sisters on both sides. */
export const greatHouse = (): Row[] => {
  const wives: { name: string; life: [number, number]; married: [number, number]; children: [string, number][] }[] = [
    { name: 'Isolde Vane', life: [1102, 1127], married: [1120, 1127], children: [['Edric', 1121], ['Maud', 1123], ['Osric', 1126]] },
    { name: 'Marguerite of Ashdown', life: [1108, 1136], married: [1129, 1136], children: [['Aveline', 1130], ['Godfrey', 1132], ['Rohese', 1135]] },
    { name: 'Bertrada Holt', life: [1114, 1144], married: [1138, 1144], children: [['Thurstan', 1139], ['Emmeline', 1142]] },
    { name: 'Philippa Greywater', life: [1120, 1153], married: [1146, 1153], children: [['Ranulf', 1147], ['Sibylla', 1150]] },
    { name: 'Anselma Roe', life: [1130, 1180], married: [1155, 1171], children: [['Wymarc', 1156], ['Hawise', 1159]] },
  ];
  const sibs = ['Baldwin', 'Cecily', 'Drogo', 'Eluned', 'Fulk'];
  const wife = (i: number) => `wife${i}`, sib = (i: number) => `sib${i}`;
  return [
    person('harald', 'Harald Brackenmoor', 1100, 1171), person('sire', 'Wulfstan Brackenmoor', 1071, 1129), person('dam', 'Gytha Thorne', 1078, 1140), person('second', 'Orla Fenwick', 1085, 1150),
    ...wives.map((w, i) => person(wife(i), w.name, ...w.life)),
    ...wives.flatMap(w => w.children.map(([k, born]) => person(k, `${k} Brackenmoor`, born))),
    ...sibs.map((s, i) => person(sib(i), `${s} Brackenmoor`, 1102 + i * 2)),
    parent('sire', ['harald', ...sibs.map((_, i) => sib(i))]), parent('dam', ['harald', sib(0), sib(1), sib(2)]), parent('second', [sib(3), sib(4)]),
    parent('harald', wives.flatMap(w => w.children.map(([k]) => k))),
    ...wives.map((w, i) => parent(wife(i), w.children.map(([k]) => k))),
    ...wives.map((w, i) => marriage('harald', wife(i), ...w.married)),
  ];
};
