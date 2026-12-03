/**
 * Dev-only API base override.
 *
 * Lets a dev build point the whole sync surface (Make-Online, sync engine,
 * v2 element CRUD) at a non-production OnlyWorlds backend — e.g. keel-staging:
 *
 *   localStorage.setItem('atlas_dev_api_base', 'https://keel-staging.onrender.com')
 *
 * The stored value is an ORIGIN: atlas derives every path prefix
 * from it (`/api/v2`; nothing calls the v1 `/api/worldapi` or `/api/worldsync`
 * since create-world-external retired). Legacy stored
 * values that include a `/api/worldapi` or `/api/v2` suffix are normalized.
 *
 * Returns null in production builds unconditionally: the override cannot
 * leak past `import.meta.env.DEV`.
 */
export function devApiOrigin(): string | null {
  // The desktop app's test build (round B, P12 and P15): keel's test site, for the sign-in and every
  // door. The shipped build talks to production only.
  if (import.meta.env.VITE_ATLAS_SHELL && import.meta.env.VITE_ATLAS_TEST_DOOR) return 'https://keel-staging.onrender.com';
  if (!import.meta.env.DEV) return null;
  try {
    const v = localStorage.getItem('atlas_dev_api_base');
    if (!v || !v.trim()) return null;
    return v.trim()
      .replace(/\/+$/, '')
      .replace(/\/api\/(worldapi|worldsync|v2)$/, '');
  } catch {
    return null;
  }
}

/** Dev override for the v2 element API base, or null. */
export function devV2Base(): string | null {
  const origin = devApiOrigin();
  return origin ? `${origin}/api/v2` : null;
}

// The desktop app (round B, P12): a door built synchronously that does not import this module
// (the sharing client) reads the same switch here. A new static import of this module would move
// it in the web build's bundle, so none is added.
if (import.meta.env.VITE_ATLAS_SHELL) {
  (globalThis as unknown as { __owDevApi?: { origin(): string | null } }).__owDevApi = { origin: devApiOrigin };
}
