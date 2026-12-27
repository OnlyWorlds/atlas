// The suite's own game, a tool of the test build's (tools.rs, `planted_game`), with Tangle's policy. It counts its
// frames and its timers, second by second, and keeps each word of its tab with the time it came. What it counted goes
// out by a picture it asks its own address for (`said.log`), so nobody has to look into the page to read it.
const words = window.words = [];
const say = (what) => { new Image().src = `/said?${encodeURIComponent(JSON.stringify({ at: Date.now(), ...what }))}`; };

/** By second: how many frames, how many turns of a timer of 100 ms. A second with neither has no entry. */
const beats = new Map();
const second = () => Math.floor(Date.now() / 1000);
const count = (which) => {
  const b = beats.get(second()) ?? [0, 0];
  b[which]++;
  beats.set(second(), b);
};
let from = 0;
/** The seconds that are over and not said yet. */
const sayBeats = () => {
  const now = second();
  const over = [...beats].filter(([s]) => s >= from && s < now);
  from = now;
  if (over.length) say({ beats: over });
};
const frame = () => { count(0); requestAnimationFrame(frame); };
requestAnimationFrame(frame);
document.addEventListener('visibilitychange', () => say({ seen: document.visibilityState }));
setInterval(() => { count(1); if (second() > from) sayBeats(); }, 100);

// ---- its own store: what the last word found time to write ----
const KEPT = 'kept';
const base = new Promise((ok, no) => {
  const r = indexedDB.open('game', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('kept');
  r.onsuccess = () => ok(r.result);
  r.onerror = () => no(r.error);
});
let open = null;
const before = base.then((db) => new Promise((ok) => {
  const r = db.transaction('kept').objectStore('kept').get(KEPT);
  r.onsuccess = () => { open = db; ok(r.result ?? null); };
}));
window.keptBefore = { local: JSON.parse(localStorage.getItem(KEPT)), base: null };

window.owHost.onTab((on) => {
  const word = { on, at: Date.now() };
  words.push(word);
  localStorage.setItem(KEPT, JSON.stringify(word));
  open?.transaction('kept', 'readwrite').objectStore('kept').put(word, KEPT);
  say({ word: on });
});

const read = async () => {
  const a = await window.owHost.world();
  document.querySelector('h1').textContent = a.state === 'open' ? a.name : a.state;
};
window.owHost.onLook(read);
void read();
void before.then((base) => {
  window.keptBefore.base = base;
  window.ready = true;
  say({ started: true, kept: window.keptBefore });
});
