/**
 * Atlas constants — storage keys, small invariants, SDK re-exports.
 */

import { ELEMENT_ICONS as SDK_ELEMENT_ICONS } from '@onlyworlds/sdk';
import type { ElementType } from './types';
import { ELEMENT_FAMILIES, elementColor } from './element-colors';

/** Where another app's export becomes a world: each app has a line of its own under it. */
export const BRING_URL = 'https://bring.onlyworlds.com';

/**
 * Material Symbol name per element type (re-exported from SDK with strict typing).
 * SDK 4.7.3 (dist.19) gives Marker `polyline` and Zone `pentagon`, so the local
 * Marker override is gone.
 */
export const ELEMENT_ICONS = SDK_ELEMENT_ICONS as Record<ElementType, string>;

/**
 * Element-type color palette — used by the context-pane graph for optional
 * edge tinting (per the non-center node's type). Reused from the
 * dcc-viewer / element-viewer-trial palettes; tuned for the dark cyan-leaning
 * atlas background. Picks tend toward higher saturation so the colors stay
 * legible at low alpha when used for edges.
 *
 * Spatial types (map / pin / marker / zone) get a neutral fallback — they
 * don't appear as graph nodes in the context pane anyway.
 */
/**
 * The 22 hand-picked hues are GONE. This is now derived from the single
 * family palette in `core/element-colors.ts` — see that file for the measured
 * reason (the old set failed CVD separation: Title vs Trait were ΔE 1.3 apart
 * for deutan viewers, Object and Construct read as grey).
 *
 * Kept as a named export so existing call sites keep working; new code should
 * call `elementColor(type)` directly.
 */
export const ELEMENT_TYPE_COLORS: Record<ElementType, string> = Object.fromEntries(
  (Object.keys(ELEMENT_FAMILIES) as ElementType[]).map(t => [t, elementColor(t)]),
) as Record<ElementType, string>;

/** Friendly singular/plural per element type. */
export const ELEMENT_LABELS: Record<ElementType, { singular: string; plural: string }> = {
  character: { singular: 'character', plural: 'characters' },
  creature: { singular: 'creature', plural: 'creatures' },
  species: { singular: 'species', plural: 'species' },
  family: { singular: 'family', plural: 'families' },
  collective: { singular: 'collective', plural: 'collectives' },
  institution: { singular: 'institution', plural: 'institutions' },
  location: { singular: 'location', plural: 'locations' },
  object: { singular: 'object', plural: 'objects' },
  construct: { singular: 'construct', plural: 'constructs' },
  ability: { singular: 'ability', plural: 'abilities' },
  trait: { singular: 'trait', plural: 'traits' },
  title: { singular: 'title', plural: 'titles' },
  language: { singular: 'language', plural: 'languages' },
  law: { singular: 'law', plural: 'laws' },
  event: { singular: 'event', plural: 'events' },
  narrative: { singular: 'narrative', plural: 'narratives' },
  phenomenon: { singular: 'phenomenon', plural: 'phenomena' },
  relation: { singular: 'relation', plural: 'relations' },
  map: { singular: 'map', plural: 'maps' },
  pin: { singular: 'pin', plural: 'pins' },
  marker: { singular: 'marker', plural: 'markers' },
  zone: { singular: 'zone', plural: 'zones' },
};


// localStorage keys
export const REGISTRY_STORAGE_KEY = 'atlas_worlds_registry';
export const UI_PREFS_STORAGE_KEY = 'atlas_ui_prefs';
export const SHELL_RATIOS_STORAGE_KEY = 'atlas_shell_ratios_v2';
/** Right-pane open tabs (rightTabs + rightActiveIndex). Persists across reloads. */
export const RIGHT_TABS_STORAGE_KEY = 'atlas_right_tabs';
/** The worlds whose only Map was offered the right pane once (`tabs/right/only-map-first.ts`). */
export const ONLY_MAP_SHOWN_STORAGE_KEY = 'atlas_only_map_shown_v1';
/** Per-world unsaved knowledge draft (`/knowledge/new`). Key = prefix + worldId. */
export const KNOWLEDGE_DRAFT_STASH_PREFIX = 'atlas_knowledge_draft_';
/** This browser profile's id, written into a folder's writer lock (conv. 13). Read once per page. */
export const BROWSER_ID_STORAGE_KEY = 'atlas_browser_id';

// IDB schema: the handle vault and the registry's landed copy (no world data in IDB)
export const HANDLE_VAULT_DB = 'atlas-handles';
export const HANDLE_VAULT_STORE = 'handles';
/**
 * The registry's landed copy (`src/registry/registry-copy.ts`): its own
 * database, never a store in the vault, whose version an older tab would
 * refuse.
 */
export const REGISTRY_COPY_DB = 'atlas-registry-copy';

/** Fixed handle-vault key for the atlas root folder (one per browser profile). */
export const ATLAS_ROOT_HANDLE_KEY = '__atlas_root__';
/** Marker file written inside an atlas root folder for future "import existing atlas folder" detection. */
export const ATLAS_ROOT_MARKER = '.atlas-root';
/**
 * Subfolder atlas creates inside a user-picked folder, unless the picked folder
 * is already an atlas root (has `.atlas-root`) or already contains one.
 * Named with brand prefix so it self-identifies in file browsers.
 */
export const ATLAS_ROOT_SUBFOLDER = 'onlyworlds-atlas';

/**
 * Previously-used names for the wrapper subfolder. Re-use detection looks here
 * too so existing setups don't get double-wrapped after a name change.
 * Add new names at index 0; keep old ones forever.
 */
export const ATLAS_ROOT_SUBFOLDER_LEGACY_NAMES = ['atlas-worlds'] as const;

// Folder layout
export const ATLAS_INTERNAL_DIR = '.atlas';
export const SYNC_STATE_FILE = 'sync-state.json';
export const TOMBSTONES_FILE = 'tombstones.json';
/** Saved chart configs — atlas-local, travels with the folder (DESIGN_CHARTS.md). */
export const CHARTS_FILE = 'charts.json';
/** `.atlas/rekey-journal.json`: present only while a re-key is unfinished (`store/rekey.ts`). */
export const REKEY_JOURNAL_FILE = 'rekey-journal.json';
/** World styles — how the world draws its kinds (core/world-styles.ts). */
export const STYLES_FILE = 'styles.json';
/** What the world's user wrote about it that is not an element: notes, cast, calendar lens, writing labels (core/world-prefs.ts). */
export const WORLD_PREFS_FILE = 'world-prefs.json';
export const LOCK_FILE = 'lock';
export const WORLD_META_FILE = 'world.json';
/**
 * The Folder Format spec version a folder atlas CREATES is written against
 * (`world.json.format_version`; spec §4.2, minted v0.3.3, moves whenever the
 * spec's version moves). Stamped ONCE, at a folder's birth, by the store's
 * meta writer; never added to a folder atlas merely opened or edited (a
 * reader must not rewrite keys as a side effect, and an edit is not a
 * capture). Absence means pre-0.3.3 or unknown, which every reader tolerates.
 */
export const FOLDER_FORMAT_VERSION = '0.3.35';
export const ELEMENTS_DIR = 'elements' as const;
export const SPATIAL_DIR = 'spatial' as const;
export const MEDIA_DIR = 'media';

/**
 * The two top-level homes an element file can have.
 *
 * THE LAYOUT RULE (Folder Format spec v0.3, 2026-07-28): `elements/<type>/`
 * is the format for ALL 22 types. `spatial/<type>/` is a NAMED, DATED LEGACY
 * path — atlas through v1.0 wrote maps, pins, zones and markers there, and
 * no other implementation ever did.
 *
 * Atlas therefore READS BOTH (the union read) and WRITES whichever layout the
 * world already uses, defaulting to `elements/` for anything new. Before the
 * union read, a world written by any other tool lost all four spatial types
 * SILENTLY and looked complete — the failure shape the format exists to
 * prevent.
 */
export type LayoutDir = typeof ELEMENTS_DIR | typeof SPATIAL_DIR;

/** Types that a legacy-layout folder keeps under SPATIAL_DIR/<type>/. */
export const SPATIAL_TYPES = new Set(['map', 'pin', 'zone', 'marker']);

// Lock file lifecycle
export const LOCK_HEARTBEAT_MS = 30_000;
export const LOCK_STALE_MS = 90_000;
/**
 * How long a claim waits for the Web Lock a live file lock names (conv. 13):
 * granted in time, the page that held it is gone; not, it lives. The wait
 * also evicts a page Chromium keeps in its back-forward cache.
 */
export const LOCK_CLAIM_WAIT_MS = 2_000;

/**
 * The public OnlyWorlds demo keys, `0000000000`-`0000000009`.
 *
 * A protocol fact, not an atlas policy: keel resolves this range to READ
 * scope, so nothing can write with one of these keys on any route (a write
 * attempt earns a 403). They also skip PIN enforcement on reads, which is
 * why linking one must take the view-only branch — it has no PIN to give.
 *
 * Legacy non-demo keys are also 10 digits, so the range check is exact
 * rather than length-based.
 */
export function isDemoKey(apiKey: string): boolean {
  return /^000000000[0-9]$/.test(apiKey.trim());
}

/**
 * Atlas-extension field policy (split 2026-07-12).
 *
 * Two buckets with DIFFERENT wire + pull semantics:
 *
 *   - `ATLAS_LOCAL_ONLY_FIELDS` — live only on local element files. Stripped
 *     from every write body AND preserved from the existing local file when
 *     `applyServerRecord` overlays a server response (otherwise pulling an
 *     update on e.g. a Map silently destroys its local `image_media_id`
 *     binding, orphaning the media file under `media/`).
 *
 *   - `ATLAS_WIRE_EXTENSION_FIELDS` — ride the v2 wire via keel's extension
 *     passthrough (`atlas_*`/`x_*`/`shadow_*` round-trip verbatim). Sent on
 *     write; on pull the SERVER value lands like any normal field — preserved
 *     from local only when the server record doesn't carry the field at all
 *     (element last written by a v1-era or non-atlas client). Without this
 *     split, multi-device sync of zone visuals was a silent one-way no-op:
 *     the preserve-loop would clobber every pulled change with the stale
 *     local value.
 *
 * The v1 dialect rejects ALL extension fields (2026-07-12), so wire
 * extensions are v2-only. The sync path is v2 only (`OwV2ClientAdapter`);
 * the v1 adapter this line once described is gone.
 *
 * Add new atlas-only fields to LOCAL_ONLY; new synced extensions to WIRE.
 */
export const ATLAS_WIRE_EXTENSION_FIELDS = [
  // Zone visual extensions (DESIGN_ZONES.md §5): atlas_color is a hex string;
  // atlas_opacity is 0..1; atlas_label_visible is boolean; atlas_shape (ZD6)
  // is 'polygon' | 'line'. Synced under v2 so multi-device zone styling
  // converges. (Pre-v2 these were local-only — the old server 400'd on them,
  // which was learned the hard way.)
  'atlas_color',
  'atlas_opacity',
  'atlas_label_visible',
  'atlas_shape',
  // A map's style (`core/map-ink.ts`): 'ink' draws its zones from their
  // kinds. Synced, so a collaborator opens the map in the same register.
  'atlas_map_style',
  // Calendar config (2B, design 2026-07-14): the machine structure of a
  // calendar Construct (supertype 'calendar' by convention; DETECTION keys on
  // this field's presence, never the supertype). A nested JSON object — the
  // first non-scalar wire extension; keel passthrough round-trips it (probe
  // owed before the sync-touching bout). WIRE (not LOCAL_ONLY) is load-bearing:
  // calendars must travel between devices through the element pipeline, and
  // WIRE membership also hides it from the custom-fields editor
  // (isCustomEditableField excludes the combined list) — builder-only editing.
  'atlas_calendar',
] as const;

/**
 * Who wrote an element, as keel records it: `created_by` (keel membership
 * phase 2, 2026-09-28), `changed_by` and `changed_via` (SDK 4.26:
 * the membership and the door of the LAST write). Server-authored and
 * read-only: kept on disk as received, never sent (keel ignores them in a
 * write body, `elements/serialize.py` IGNORED_READONLY_FIELDS; atlas does not
 * rely on that), never a difference anyone made, and meaningless in another
 * world, so an import drops them. One list for every site that must agree.
 * `changed_client`: the software that made the last write, as it
 * named itself; the same kind of field, kept the same way.
 * `doors` (SDK 4.106): each tool that wrote the element, with the time of
 * its last write there, or null; kept the same way, and kept through an edit
 * here too, since every tool's line stays true until the next pull.
 */
export const SERVER_AUTHOR_FIELDS = ['created_by', 'changed_by', 'changed_via', 'changed_client', 'doors'] as const;

/**
 * What keel tells a visitor of an open world, and no member, where its owner lets it: how an element came in (`seat`,
 * `other`, `before`). It is about the read: no copy keeps it, no export hands it on, and an import doesn't ask about it.
 */
export const SERVER_VISITOR_FIELDS = ['came_in'] as const;

/**
 * keel's marks about an element, said only to some readers: `hidden: true`
 * on a body served to whoever sees a hidden element (the
 * owner, a co-builder, its maker), absent otherwise. Server-said like
 * `SERVER_AUTHOR_FIELDS` and kept the same way: on disk as received, never
 * sent (keel ignores it in a write), never a difference anyone made, dropped
 * on import. A pull without it removes it (an unhide).
 * `x_served_trimmed`: the fields of a body keel served with ids this
 * reader may not see left out (the message profile). Kept the same way,
 * and never sent: keel refuses a write that carries it with a 422 (folder
 * spec §4.4 rule 6). Being an x_ key, an import keeps it as any other.
 */
export const SERVER_MARK_FIELDS = ['hidden', 'x_served_trimmed'] as const;

/**
 * keel's seal on a body served whole to a reader who does not see everything
 * (`left_out_seal`: folder spec §5 v0.3.29, the `sent_back` list of
 * `server_fields.json`): an opaque string naming, sealed, the ids left out of
 * that copy. Unlike `SERVER_MARK_FIELDS` it goes up: a seal and the values it
 * came with are one copy, so the file keeps it byte for byte with the values
 * of the read it came from, and a write of those values carries it, which lets
 * keel keep what this reader never saw. Like them it is never a difference
 * anyone made (never compared), never taken from a write's answer (the file
 * keeps the seal of the values it sent), left off keel's stub, and meaningless
 * in another world or on another row (an import and an export drop it; a
 * re-key leaves it as no id, and a new row's first stamp drops it). A copy
 * adopted as keel's takes keel's seal with keel's stamp.
 */
export const SERVER_SENT_BACK_FIELDS = ['left_out_seal'] as const;
export const LEFT_OUT_SEAL = 'left_out_seal';

/**
 * Keys a door derives for its reader and that are never a field: keel's MCP answers carry
 * `date_labels` (each date field said in the world's calendar), never a REST body, and a write
 * that carries one is refused (the SDK's served-keys list, 4.251.0). A folder written from such
 * an answer can hold it: Atlas keeps the file as it is, and never sends, shares or exports the key.
 */
export const SERVER_DERIVED_FIELDS = ['date_labels'] as const;

/**
 * keel's own record of an element beside who wrote it: the world it is in,
 * when it was made and last changed there, and its commit counter. On disk
 * where a pull wrote them (`created_at` is on a file made here too;
 * `change_seq` on older files only, a pull no longer writes it), and never
 * content: with `SERVER_AUTHOR_FIELDS` and `SERVER_MARK_FIELDS` they are
 * what the server says about an element, which a published page never
 * carries (`isCardSkipField`).
 */
export const SERVER_STAMP_FIELDS = ['world', 'created_at', 'updated_at', 'change_seq'] as const;

export const ATLAS_LOCAL_ONLY_FIELDS = [
  'image_media_id',
  // Writing workspace richtext payload (DESIGN_WRITING.md §Storage model, convention #47).
  // TipTap JSON document for Narrative elements. The canonical `story` field
  // holds markdown serialization for OW-tool interop; this field holds the
  // high-fidelity richtext for atlas-only features. Stripped on API push.
  'atlas_richtext_json',
  // Name aliases for any element (DESIGN_WRITING.md §Linking, convention #49).
  // string[] of alternate names that the @ picker and first-mention auto-link
  // match against in addition to the canonical `name` field. Atlas-local;
  // stripped on API push. Council-motion candidate (DESIGN.md tracking section).
  'atlas_aliases',
  // Per-narrative suggestion dismissals for the writing-context pane. Writer
  // ×-dismisses a suggested element in the Suggested list → its id is added
  // to this array on the narrative (a name no element has, as `name:<name>`).
  // Surfaces NOT to suggest again for this
  // narrative. Atlas-local; never pushed.
  'atlas_dismissed_suggestions',
  // What a story was made of (1.173.0, `core/told.ts`): `{event, length, print}`, the Event somebody went on from and
  // how much of its text was taken over, so that what the Event gains later can be told apart (`core/told-since.ts`).
  'atlas_told',
  // Sharing page composition (DESIGN_SHARING.md, core/sharing.ts). Stored on
  // Narrative elements with subtype 'page'. The blocks array is how this
  // machine sets the page's text; `atlas_page_refs` is the flat element-id mirror that
  // keeps element-card bindings safe when ids change (the re-key kernel's
  // rekeyBody handles flat arrays and walks the blocks too; blocksOf() heals
  // nested ids from the mirror). Intent is the
  // sharing axis (show/reference/publish); theme is reserved for the S3
  // token work. The canonical `story` field carries a derived plain-markdown
  // compilation (synced); these four never reach the OW API.
  'atlas_page_blocks',
  'atlas_page_refs',
  'atlas_page_intent',
  'atlas_page_theme',
  // Published-state mirror (S4, SHARING_CONTRACT v0.2): `{ id, slug,
  // published_at, updated_at, revoked }` from the sharing backend, written
  // after each publish/republish/revoke so the share room can display state
  // offline. The sharing API rows are the truth; this is a display cache.
  // Never reaches the OW worldapi.
  'atlas_page_pub',
  // keel's word on the hidden mark (conv. 170): true when
  // keel's last answer to a write showed an element whose file holds the mark
  // (keel takes it in a write on a create only; a key that can hide sends the hide, conv. 173). Written and removed with the push
  // stamp (`stampedBody`), dropped by every pull and on import; never sent.
  'atlas_hidden_shown_online',
  // A copy with no record of what OnlyWorlds held (conv. 192, `core/baseline-unknown.ts`): true beside
  // keel's stamp when a file with no baseline met an id keel holds with other content. Written only with
  // a sync stamp, dropped by the next push stamp and by every pull; never sent.
  // An object under the same name is a page's text as OnlyWorlds had it (`core/page-base.ts`).
  'atlas_baseline_unknown',
] as const;

/**
 * Combined list — the v1-dialect strip set (v1 rejects every extension field)
 * and the historical name most call sites grew up with. Prefer the split
 * constants above for new code; this stays the correct set for "fields the
 * OLD server never accepts" (v1 adapter, import/export compatibility checks).
 */
export const ATLAS_LOCAL_EXTENSION_FIELDS = [
  ...ATLAS_LOCAL_ONLY_FIELDS,
  ...ATLAS_WIRE_EXTENSION_FIELDS,
] as const;
export type AtlasLocalExtensionField = typeof ATLAS_LOCAL_EXTENSION_FIELDS[number];

/**
 * The extension NAMESPACES keel v2 round-trips verbatim (T2, probed
 * live 2026-07-12): any field whose name starts with one of these prefixes is
 * legal wire data — including user-defined custom fields (D9's enablement
 * layer). Import keeps them, the validator doesn't flag them, export carries
 * them, and the v2 adapter sends them (minus ATLAS_LOCAL_ONLY_FIELDS, which
 * stay atlas-internal machinery).
 */
export const EXTENSION_FIELD_NAMESPACES = ['atlas_', 'x_', 'shadow_'] as const;

/** True when a field name lives in one of the extension namespaces. */
export function isExtensionField(name: string): boolean {
  return EXTENSION_FIELD_NAMESPACES.some(ns => name.startsWith(ns));
}

/**
 * Published extension profiles' keys (schema-dist `profiles/`): a meaning other
 * tools read the same way, so a person never names, edits or deletes one as a
 * custom field. `x_identity_key` says two elements are one being (the
 * cross-world identity profile, 2026-10-20): a typed "Identity key" would
 * merge two beings, and a deleted one would split one (2026-10-20). Shown
 * read-only, and never rewritten by a re-key (the profile's rule 9). `x_packet_`
 * is the work packet's (2026-10-21): its ids are the source
 * world's as they were when the packet was made, so a re-key never enters it.
 * `x_review_` is the review profile's (dist.37, 2026-10-22): a new
 * element's proposed mark and its last check, sent like any `x_` field.
 * `x_room_` is the room profile's (dist.45): `x_room_of`, the parlor's mark on
 * what its room makes (core/parlor-room.ts).
 * `x_checks_` is the checks profile's (dist.47):
 * `x_checks_rules` on a work world's Charter, which a reader never writes.
 * `x_spine_` is the spine profile's (dist.55): a software ecosystem's rows,
 * their address, status and what each depends on.
 * `x_charter_` is the charter profile's (dist.83): `x_charter_of`, the mark
 * that makes a Charter, Guide or Domain the world's reading aid.
 * `x_lens_` is the lens profile's (dist.74), beside its recipe key `x_lens`
 * itself (PROFILE_FIELD_NAMES).
 * `x_report_` is the report profile's (dist.112): `x_report_answers`, the work
 * items a report answers.
 */
export const PROFILE_FIELD_PREFIXES = ['x_identity_', 'x_packet_', 'x_review_', 'x_room_', 'x_checks_', 'x_spine_', 'x_charter_', 'x_lens_', 'x_report_'] as const;

/** Whole profile keys no prefix covers: a lens's recipe, a record's mark, what an element grew from. */
export const PROFILE_FIELD_NAMES = ['x_lens', 'x_record', 'x_grew_from'] as const;

export function isProfileField(name: string): boolean {
  return (PROFILE_FIELD_NAMES as readonly string[]).includes(name) || PROFILE_FIELD_PREFIXES.some(p => name.startsWith(p));
}

/**
 * The profile keys a re-key never enters, each by its own page: the identity
 * key (folder spec v0.3.11, the one exception to §3.3), the packet (its ids are
 * the source world's as they were) and the review marks. Every other profile
 * key is an `x_` value like any other, so a value that is exactly a moved id
 * moves with it (§3.3): the spine's `x_spine_depends_on`, the room's sitting in
 * `x_room_of` and its Take's `x_room_item` are ids in this world, and so are a
 * report's `x_report_answers`, each also in its `relations`, which move too.
 */
export const REKEY_EXEMPT_PREFIXES = ['x_identity_', 'x_packet_', 'x_review_'] as const;

export function isRekeyExemptField(name: string): boolean {
  return REKEY_EXEMPT_PREFIXES.some(p => name.startsWith(p));
}

/**
 * A user-editable custom field: extension-namespaced but NOT atlas machinery
 * (page blocks, richtext, aliases, zone visuals, ...) and not a published
 * profile's key, nor keel's own mark (`x_served_trimmed`). The D9 custom-fields
 * section in element detail renders exactly these; a `null` value is the field's
 * delete tombstone (keel keeps null-valued extension keys — probed 2026-07-12)
 * and hides the row.
 */
export function isCustomEditableField(name: string): boolean {
  return isExtensionField(name)
    && !(ATLAS_LOCAL_EXTENSION_FIELDS as readonly string[]).includes(name)
    && !(SERVER_MARK_FIELDS as readonly string[]).includes(name)
    && !isProfileField(name);
}

/**
 * What a converter writes beside an entry for its own use, by name: nobody filled it in, so a page with nothing else in
 * it is still one with little in it. Never by the prefix: `x_kanka_age` is what somebody wrote, with no field of its own.
 */
const CONVERTER_NOTES: ReadonlySet<string> = new Set(['x_kanka_id', 'x_kanka_entity_id', 'x_kanka_module', 'x_kanka_status_id', 'x_kanka_mentions', 'x_kanka_visibility_id', 'x_kanka_entity_tags']);
/** Its two ends, on a Relation alone: a Character's "Source" is an attribute somebody wrote. */
const RELATION_NOTES: ReadonlySet<string> = new Set(['x_kanka_source', 'x_kanka_target', 'x_kanka_two_way', 'x_kanka_mirror']);
const WORDS = /[^0-9a-f-]/i;
export const isConverterNote = (el: { type: string }, name: string): boolean => {
  if (CONVERTER_NOTES.has(name)) return true;
  if (RELATION_NOTES.has(name)) return el.type === 'relation';
  const v = (el as Record<string, unknown>)[name];
  // An id, never words; and what Kanka keeps of a picture, never a line about one.
  if (name === 'x_kanka_parent') return !(typeof v === 'string' && WORDS.test(v));
  return name === 'x_kanka_image' && typeof v === 'object';
};

/**
 * Does a custom-field value carry real content? `''` is a live-but-empty
 * field (created, not yet filled — still renders a row); `null` is deleted.
 * Used by suggestion derivation and delete-confirm gating, where only
 * content matters.
 */
export function isPopulatedCustomValue(value: unknown): boolean {
  if (value === null || value === undefined) return false;
  if (typeof value === 'string') return value.trim().length > 0;
  if (Array.isArray(value)) return value.length > 0;
  return typeof value === 'number' || typeof value === 'boolean';
}

// Map visual prefs storage keys (DESIGN_MAPS.md §11).
export const MAP_VIEW_PREFS_DEFAULTS_KEY = 'atlas_map_view_defaults';
export const MAP_VIEW_PREFS_BY_MAP_KEY = 'atlas_map_view_prefs';

/**
 * Per-map camera state (zoom + pan center). Saved as the user pans/zooms so
 * a reload or tab-switch lands back where they left off. Falls back to
 * fitToCanvas when no entry exists for the map.
 *
 * Schema: `Record<mapId, { center: [lat, lng], zoom: number }>`.
 */
export const MAP_CAMERA_STATE_KEY = 'atlas_map_camera_state';
