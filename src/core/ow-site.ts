/**
 * The onlyworlds.com pages Atlas sends people to (the journey floor
 * 2026-10-14): making an account, setting its PIN, and a world's Access pane,
 * where only the website can make an invite link today (keel
 * `portal/urls.py`: invites are portal views, the v2 API has no route).
 */

import type { WorldRegistryEntry, AccountWorldRow } from './types';

export const OW_SIGNUP_URL = 'https://www.onlyworlds.com/accounts/signup/';
export const OW_PIN_URL = 'https://www.onlyworlds.com/account/settings/pin';
/** The website's Account settings page: the account PIN and Account tokens live there (keel portal/urls.py). */
export const OW_SETTINGS_URL = 'https://www.onlyworlds.com/account/settings';
/** Its part for account tokens: the page shows one part at a time. */
export const OW_ACCOUNT_TOKENS_URL = `${OW_SETTINGS_URL}#account-tokens`;
/** The OnlyWorlds app made for a phone (#279): a phone visitor hears of it from the first screen and help. */
export const LANTERN_URL = 'https://lantern.onlyworlds.com';

/** The line that points a phone visitor at Lantern. */
export function lanternLineHtml(): string {
  return `On a phone, <a class="atlas-settings-link atlas-link-inline" data-link="lantern" href="${LANTERN_URL}" target="_blank" rel="noopener">Lantern</a> is the app made for one: it catches notes at the table and keeps your world offline.`;
}

/** The desktop app's page (desktop.html, served beside the app): the warning first, then the download. */
export const DESKTOP_PAGE = '/desktop.html';

/** Whether to offer the desktop app: on Windows, by the browser's own word, and never inside the app itself. */
export function offerDesktop(nav?: { userAgent?: string; userAgentData?: { platform?: string } }): boolean {
  if (import.meta.env.VITE_ATLAS_SHELL) return false;
  return onWindows(nav ?? (navigator as { userAgent?: string; userAgentData?: { platform?: string } }));
}

export function onWindows(nav: { userAgent?: string; userAgentData?: { platform?: string } }): boolean {
  const platform = nav.userAgentData?.platform;
  if (platform) return platform === 'Windows';
  return /\bWindows\b/.test(nav.userAgent ?? '');
}

/** The line that points a Windows visitor at the desktop app. */
export function desktopLineHtml(): string {
  return `On Windows, <a class="atlas-settings-link atlas-link-inline" data-link="desktop" href="${DESKTOP_PAGE}" target="_blank" rel="noopener">OnlyWorlds for Windows</a> (a beta) keeps your worlds as folders on your own disk, with Atlas inside.`;
}

/** A world's own page on onlyworlds.com, for its members; signed out, the site's sign-in returns there. */
export function owWorldUrl(apiWorldId: string): string {
  return `https://www.onlyworlds.com/account/worlds/${encodeURIComponent(apiWorldId)}`;
}

/** A world's page on onlyworlds.com, opened at Share (people and players, and their waiting links): its own path, kept through the site's sign-in. */
export function owShareUrl(apiWorldId: string): string {
  return `https://www.onlyworlds.com/account/worlds/${encodeURIComponent(apiWorldId)}/share`;
}

/**
 * Whether to offer "Invite someone" for this world: linked, not a seat, not
 * view-only, and not a world the signed-in account only collaborates on (its
 * Access pane is the owner's). Without the account list, the owner is the
 * likely case, and the website says so plainly if not. With the list loaded
 * (`listLoaded`), a world missing from it is someone else's: keel makes links
 * for the owner only, so it is not offered (#341).
 */
export function canOfferInvite(world: WorldRegistryEntry, accountRows: readonly AccountWorldRow[], listLoaded = false): boolean {
  const api = world.api;
  if (world.state !== 'api-linked' || !api?.world_id) return false;
  if (api.seat || api.read_only) return false;
  const row = accountRows.find(r => r.id === api.world_id);
  if (listLoaded) return row?.role === 'owner';
  return !row || row.role === 'owner';
}

/**
 * Under every field that asks for the account PIN: nobody is told of a PIN when they make an account, and the field
 * alone is a wall to whoever never chose one or has forgotten it. Nothing can show an old one, so the way on is a new
 * one. Where the form makes a world online (`makes`), an account without a PIN takes the digits typed there as its own
 * (`sync/make-online.ts`), and needs no way elsewhere.
 */
export function pinHelpHtml(opts: { makes?: boolean } = {}): string {
  const choose = (words: string): string => `<a class="atlas-settings-link atlas-link-inline" data-link="set-pin" href="${OW_PIN_URL}" target="_blank" rel="noopener">${words}</a>`;
  return `<p class="atlas-modal-hint" data-role="pin-help">${opts.makes
    ? `No account PIN yet? The four digits you type here become it, for your whole account. Forgotten it? ${choose('Choose a new one on onlyworlds.com')}.`
    : `No account PIN yet, or forgotten it? ${choose('Choose four digits on onlyworlds.com')}, then type them here. It is one for your whole account.`}</p>`;
}

/** The "no account yet" line under a sign-in or PIN form. */
export function noAccountYetHtml(): string {
  return `No account yet? <a class="atlas-settings-link atlas-link-inline" data-link="signup" href="${OW_SIGNUP_URL}" target="_blank" rel="noopener">Make a free one on onlyworlds.com</a>, then <a class="atlas-settings-link atlas-link-inline" data-link="set-pin" href="${OW_PIN_URL}" target="_blank" rel="noopener">set its account PIN</a>.`;
}
