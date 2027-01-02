/**
 * The app's own sentences (the OnlyWorlds desktop app, round B's W).
 *
 * Read only in the desktop shell's build: every place reads
 * `import.meta.env.VITE_ATLAS_SHELL ? appWords('<key>', …) : <the web's sentence>`,
 * so the web build keeps the web's sentence and this file is shaken out of it.
 * Nothing here is the web's: a sentence the web says stays at its place.
 *
 * The words (contract B §1): the app is "the app" in a sentence and
 * "OnlyWorlds" as a name; a world kept in the web view's storage is "kept
 * inside the app"; the person's own browser is "your browser". The editor
 * inside keeps its name, Atlas, where a sentence names the editor.
 *
 * A key is short and holds no word of P11's list. `{name}` slots are filled
 * from `parts`. A sentence built from parts has one key for the whole; a
 * fragment shared by many sentences has a key of its own, under "Fragments".
 * A count travels as a part, and the sentence chooses its plural with
 * `plural()`, the same form Atlas uses (`sync-failure-copy.ts`).
 *
 * Every sentence here is a draft for the owner to rule.
 */

export type WordParts = Record<string, string | number>;
type Entry = string | ((p: WordParts) => string);

/** Atlas's plural (`sync-failure-copy.ts`): the count, then the word. */
export function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** `n === 1` as the sentence reads it. */
const one = (p: WordParts, k = 'count'): boolean => Number(p[k]) === 1;

const WORDS: Record<string, Entry> = {
  // ---- Fragments: pieces shared by many sentences ----

  // ---- end Fragments ----

  // ---- A: the first screen, the world doors, the sidebar, the where-question ----
  // the first screen (welcome-panel.ts)
  'welcome.relinkHint': 'Your worlds are still on disk. Re-link the folder below to bring the list back.',
  'welcome.createInFolder': 'In a folder on your drive',
  'welcome.createInside': 'Kept inside the app',
  'welcome.sigilLabel': 'Open onlyworlds.com in your browser',
  'welcome.createDetail': '<p>A new world, in your OnlyWorlds folder: the dialog asks. It is plain files, works offline, and can go online later.</p>',
  // the world doors (world-doors.ts)
  'doors.createLine': 'Plain files, in a folder on your drive. Works offline; take it online any time.',
  'doors.createInsideLine': 'Plain files, kept inside the app. Works offline; take it online any time.',
  'doors.openFileLine': 'A world file Atlas saved, on this computer or any other.',
  'doors.exploreLine': 'The demo world, as your own copy kept inside the app to explore and change. Nothing goes back to OnlyWorlds.',
  // the worlds sidebar (worlds-sidebar.ts)
  'add.createFolder': 'Create a world: in a folder on your drive',
  'add.createInside': 'Create a world: kept inside the app',
  'add.onlineFolder': 'New world on OnlyWorlds: made on onlyworlds.com and on your drive',
  'add.onlineInside': 'New world on OnlyWorlds: made on onlyworlds.com and kept inside the app',
  'add.tourOnlineFolder': 'Create a world that lives on onlyworlds.com as well as on your drive. Yours to use after the tour.',
  'add.tourOnlineInside': 'Create a world that lives on onlyworlds.com as well as inside the app. Yours to use after the tour.',
  'rows.removeCleared': 'Remove "{name}" from your list? Its files in the app\'s own storage are already gone.',
  'rows.downloadInside': 'Open: download this world to keep inside the app',
  'rows.clearedChip': 'Cleared from the app\'s own storage',
  'rows.clearedHint': 'Cleared from the app\'s own storage: this world\'s files there are gone.',
  'rows.keptInside': 'Kept inside the app',
  'open.slow': 'This world is taking unusually long to open. Closing the app and opening it again usually clears it.',
  'open.waitingDrive': 'Waiting for the drive that holds "{name}".',
  'open.driveAway': 'The drive that holds "{name}" cannot be reached. The world stays on your list.',
  'open.driveAwayLetter': 'The drive that holds "{name}" cannot be reached. The world stays on your list. If the drive has another letter now, open the world from there.',
  'open.folderMissing': 'Atlas cannot find the folder of "{name}". It may have been moved, renamed or deleted, or be on a drive that is not connected. If it moved, open it from where it is now.',
  'open.driveAnswered': 'The drive that holds "{name}" answered.',
  'lock.busyInside': '"{name}" stayed closed here: the app may still be finishing with it. Wait a moment, then open it again.',
  'lock.checking': 'Checking whether Atlas in your browser, or on another computer, has "{name}" open…',
  'lock.stayedClosed': '"{name}" stayed closed here. Atlas in your browser, or on another computer, may still have it open. Close it there and open the world again here, or open it again and choose to take it over.',
  'lock.closedHere': '{world} was closed here: Atlas in your browser, or on another computer, may have it open now. Open it again to take it back.',
  'open.failedInside': 'Could not open {name}. Its storage is still there, so nothing was removed. The app may still be finishing with it: wait a moment, then try again.',
  'open.failedFolder': 'Could not open {name}. The folder is still there, so nothing was removed. Try again, and check that Atlas in your browser, or on another computer, does not have it open.',
  'lock.takeOver': '"{name}" appears to be open in Atlas in your browser, or on another computer{age}.\n\nClose it there, or take over here. Taking over while it is still in use there can lose changes.\n\nTake over?',
  'lock.takeOverInside': '"{name}" appears to be still open from the app\'s last run{age}.\n\nWait a moment, or take over here. Taking over while it is still in use can lose changes.\n\nTake over?',
  'lock.age.frag': ' (last active {secs}s ago)', // fragment
  'rows.clearedOnline': '"{name}" was cleared from the app\'s own storage. Its row can bring it back from onlyworlds.com or from a world file.',
  'rows.clearedFile': '"{name}" was cleared from the app\'s own storage. Its row can bring it back from a world file.',
  // the where-question (where-choice.ts, world-parent.ts)
  'where.onlineLine': 'Kept inside the app; the world stays on onlyworlds.com too.',
  'where.insideRow': 'Inside the app',
  'where.folderRefused': 'Atlas could not change your OnlyWorlds folder to put the world there. Try again.',
  'where.insideCaption': 'Only the app can open it, and deleting the app\'s data removes it. You can move it to a folder or download it later.',
  'where.insideOnly': 'It is kept inside the app.',
  // the right pane, the element header, the home
  'pill.localInside': 'Local world: kept inside the app',
  'pill.savedInside.frag': 'inside the app', // fragment
  'element.savedInside': 'Saved inside the app',
  'home.copyOutside': '{world} has a copy outside the app.',
  'home.keptOnlyInside': '{world} is kept only inside the app.',
  'home.changesOnlyInside': 'What you changed in {world} is kept only inside the app.',
  'home.landingCount': 'Saving this world inside the app · {done} of {total} files. Keep the app open until it finishes.',
  'home.landing': 'Saving this world inside the app. Keep the app open until it finishes.',
  'keep.lossFolder': 'If the app\'s data is deleted, or its storage is cleared when the disk runs low, the world goes with it. Download a copy, or move it to a folder on your drive.',
  'keep.lossFile': 'If the app\'s data is deleted, or its storage is cleared when the disk runs low, the world goes with it. Download a copy you can open again anywhere.',
  'keep.titlePart': 'Part of this world lives only inside the app',
  'keep.title': 'This world lives only inside the app',
  'keep.changesInside': 'What you change here stays inside the app for now.',
  // ---- end A ----

  // ---- B: Settings (storage, this world, account, general), the keepsafe card, the home ----

  // Settings, Storage
  'storage.startOver': 'Start over',
  'storage.startOverHint': 'Removes everything the app keeps: the worlds kept inside the app, your account PIN and sign-in, the folders it remembers and every setting. Folders on your drive and worlds on onlyworlds.com stay.',
  'storage.forgetAll': 'Forget everything',
  'storage.olderCopies': (p) => one(p)
    ? 'An older copy of a world that now lives in a folder is still kept inside the app. Atlas does not open it.'
    : `${p.count} older copies of worlds that now live in folders are still kept inside the app. Atlas does not open them.`,
  'storage.keptHeading': 'Kept inside the app',
  'storage.cleared': ' {count} cleared from the app\'s own storage.',
  'storage.usage': ' Atlas uses {size} of the app\'s own storage.',
  // Forget everything
  'forget.partial': 'Atlas could not remove everything kept inside the app, so it stopped before clearing its settings and the list of worlds. Close the app, open it again, and try again.',
  'forget.hint': 'Atlas removes everything it keeps inside the app, and the app starts over as on its first run.',
  'forget.lost': (p) => `Gone for good, because ${one(p) ? 'it exists' : 'they exist'} only inside the app: ${p.names}. Download ${one(p) ? 'it' : 'them'} first (Settings, This world) to keep a copy.`,
  'forget.failed': 'Atlas could not finish forgetting. Close the app, open it again, and try again.',
  // Settings, This world
  'where.inside.frag': 'inside the app', // fragment
  'where.fromInside.frag': 'from the app\'s own storage', // fragment
  'world.heldInside.frag': 'the app was still finishing an earlier save to this world', // fragment
  'world.moveTitle': 'Copy it into a folder on your drive, where other tools can open it, and remove it from the app\'s own storage',
  'world.downloadOpens': 'Atlas 1.17 or later opens it, in the app or in your browser.',
  'world.deleteTitle': 'Remove it from Atlas and from the app\'s own storage',
  'world.storedIn': 'Inside the app',
  'world.unlinkStays': (p) => `  • The world${Number(p.count) > 0 ? ` (${plural(Number(p.count), 'element', 'elements')})` : ''} stays inside the app`,
  'world.unlinkRecord': 'The world is unlinked, but Atlas could not clear its old sync record in this world. Before taking it online again, close the app and open it again; if Make online then shows an empty world, tell us at onlyworlds.com/feedback.',
  // Clipboard
  'clip.copyRefused': 'The app could not copy here. Click in the app, then try again.',
  // Account, General
  'account.tokenFor.frag': 'inside the app', // fragment
  'general.worldsLive': 'Your worlds live as files, in a folder on your drive or inside the app',
  // Clipboard, export, Full page, download
  'clip.blocked': 'Atlas could not use the clipboard. Click in the app, then try again.',
  'export.staysInside': "The file holds the world's elements. Pages, aliases, saved charts, notes, writing formatting and images stay inside the app. Download the whole world keeps all of it in one file.",
  'share.fullPageNote': 'A preview in this window only: its address opens nowhere else. To share the page, publish it.',
  'share.fullPageTitle': 'Open a full-page preview in a new window',
  'download.saving': 'Saving {file} to your Downloads folder. Keep the file: it brings this world back.',
  // Writing
  'writing.spellcheck': 'Spellcheck prose (built in; uncheck to disable squiggle lines)',
  // ---- end B ----

  // ---- C: problems, sync lines, storage full, the lock and the other holder, reloads ----
  'kept.inside.frag': 'inside the app', // fragment
  'kept.app.frag': 'the app', // fragment
  'sync.heldInside.frag': 'the app was still finishing an earlier save to this world', // fragment
  // Storage full
  'storage.full': "The app's own storage is full, so Atlas cannot keep anything more inside the app now. Free some space on your disk, then close the app and open it again.",
  'storage.fullDoing': "The app's own storage is full, so Atlas could not finish {doing}. Free some space on your disk or move a world to a folder, then try again.",
  // No storage inside the app at all
  'storage.none': 'This app cannot keep a world inside itself on this computer. Make or open a world in a folder on your disk instead.',
  'storage.noneDoing': 'This app cannot keep anything inside itself on this computer, so Atlas could not finish {doing}. Keep the world in a folder on your disk instead.',
  // Problems
  'problem.busyInside': 'The app was still finishing an earlier save to this world, so Atlas could not finish {doing}. Wait a moment, then try again.',
  'problem.folderRefused': 'Atlas could not use that folder, so it could not finish {doing}. Try again.',
  'problem.readOnly': 'This file is read-only on your computer, so Atlas could not finish {doing}. Make it writable, then try again.',
  'problem.folderNoSave': "This world's folder does not let Atlas save in it, so Atlas could not finish {doing}. Change the folder's permissions on your computer, then try again.",
  'problem.missingInside': "Atlas could not find a file it needed while {doing}. The app's own storage may have been cleared to free disk space. Your other worlds are fine.",
  'problem.driveAway': "The drive that holds this world's folder cannot be reached, so Atlas could not finish {doing}. Connect it, then try again.",
  'problem.driveAwayHome': 'The drive that holds your OnlyWorlds folder cannot be reached, so Atlas could not finish {doing}. Connect it, then try again.',
  'problem.driveAwayPicked': 'The drive that holds that folder cannot be reached, so Atlas could not finish {doing}. Connect it, then try again.',
  'refused.keptInside': ' It stays saved inside the app.',
  // The lock and the other holder
  'lock.heldFolder': 'Atlas in your browser, or on another computer, may still have this world open. Close it there, then try again.',
  'lock.heldInside': 'The app may still be finishing with this world: wait a moment, then try again.',
  'lock.moveHeld': 'The app may still be finishing with this world, so it cannot be moved yet. Wait a moment, then try again.',
  // Details
  'details.system': 'App: OnlyWorlds, Windows',
  'details.worldInside': '{base}, inside the app',
  // Seat, invite, key, list of worlds
  'seat.secretGone': 'This world was opened on a seat, and the app no longer has its seat secret, so it cannot sync.',
  'invite.signInGone': "OnlyWorlds no longer takes the app's sign-in. Sign in again in Settings, OnlyWorlds.",
  'key.saveFailed': "Atlas could not save the new key in the app's own storage, so the old one stays. Free some space on your disk, then try again.",
  'registry.saveFailedInside': "Atlas could not save your list of worlds in the app's own storage, so changes to it may be gone when the app opens again. Worlds kept inside the app share that storage, so free some space on your disk, then close the app and open it again.",
  'registry.saveFailedFolders': "Atlas could not save your list of worlds in the app's own storage, so changes to it may be gone when the app opens again. Your world folders are not affected. If your disk is low on space, free some, then close the app and open it again.",
  // Sync
  'sync.pullHeldInside': (p) => `${plural(Number(p.count), 'newer copy', 'newer copies')} from OnlyWorlds could not be saved because the app was still finishing an earlier save to this world. Refresh in a moment to try again.`,
  // Reloads
  'code.loadFailed': 'Part of Atlas could not load. Reload to keep going.',
  'editor.loadFailed': 'The editor could not load. Close the app and open it again, then try again.',
  // ---- end C ----

  // ---- D: tour, help, open and join doors, pages, the rest ----

  // The tour
  'tour.firstMeta': 'The tour world is kept inside the app, not in a folder on your drive. At the end of the tour you can keep it.',
  'tour.finaleKept': 'Keep this world to go on building in it inside the app, or start fresh. Start fresh deletes the tour world and everything you made in it.',
  'tour.keepHeldLater': 'Atlas could not open {name} to keep it. The app may still be finishing with it; Atlas tries again the next time it starts.',
  'tour.keepHeld': 'Atlas could not open {name} to keep it. The app may still be finishing with it: wait a moment, then press Keep this world again.',
  'tour.keepFull': 'Atlas could not save your list of worlds, so keeping {name} did not finish. Free some space on your disk, then press Keep this world again; Atlas also finishes it the next time it starts.',
  'tour.keptToast': '{name} is yours now. It is kept inside the app.',
  'tour.finishedInFolder': '{name} is yours now, in your OnlyWorlds folder.',
  'tour.keptNoHome': '{name} is yours, kept inside the app: no OnlyWorlds folder is set yet. Settings, This world, can move it to a folder.',
  'tour.keptNotMoved': '{name} is yours and is kept inside the app; moving it to your folder did not finish. Settings, This world, can move it.',
  // Help
  'help.findOut': 'at the foot of Home, leave yourself a question for next time; when you come back to Atlas it stands right under the name, with the names in it to press, I know now to write the answer under it, or only put it away, and Something else to change it; it is kept inside the app alone, never in the files of the world, a download or a page you publish',
  'help.strandLine': "a short line above a story, an Event, a Character or a Location of the strand takes you where it can grow, its link in the words: the writing room, the timeline in Charts, a map, the Character's page; over a Location in a world with no map yet stand two buttons instead, Draw its map and Bring a picture; it goes once you have opened that room or page, or pinned the Location, or on its ×, in the app only; a story with no supertype, such as one begun on onlyworlds.com, has Write it instead: it gives the story your first writing label and opens it in the writing room",
  // Doors and pickers
  'join.waitsSignIn': 'Sign in under Account with your OnlyWorlds account. The invitation opens again after that; if you close the app before then, open the link again.',
  'picker.cancelled': 'No folder chosen. If the picker refused one, choose a subfolder: the app does not open the top of Desktop, Documents or Downloads.',
  'fix.stillNoFolder': 'Atlas still cannot use the folder. Try again.',
  // ---- end D ----

  // ---- E: landing, moving, deleting and bringing back a world kept inside the app; world files; public and new worlds ----

  'root.permChange': 'Atlas needs permission to change your OnlyWorlds folder. Try again.',
  'root.permPick': 'Atlas needs permission to change that folder. Pick it again.',
  'root.permUse': 'Atlas needs permission to use your OnlyWorlds folder. Try again.',
  'root.alreadyInside': 'This world is already in Atlas, kept inside the app. Use Move to a folder in Settings, under This world.',
  'back.listNotSaved': 'Atlas could not save its list of worlds inside the app, so the world was not brought back. Free some space on your disk, then try again.',
  'back.changedMeanwhile': 'This world changed while it was downloading: the app may still be finishing with it. Look at its row, then try again.',
  'back.notClearedNow': 'This world is no longer cleared: it may already be back. Look at its row.',
  'back.onlyCleared': 'Only a world cleared from the app\'s own storage can be downloaded again.',
  'back.intro': 'This world was cleared from the app\'s own storage. Atlas downloads it again from onlyworlds.com into your OnlyWorlds folder, under the same row.',
  'back.done': '"{name}" is back inside the app.{more}',
  'remove.failed': 'Atlas could not delete "{name}" from the app\'s own storage, so nothing was removed. The app may still be finishing with it: wait a moment, then try again.',
  'remove.intro': 'This removes the world from Atlas and deletes it from the app\'s own storage: elements, maps and media. There is no undo.',
  'remove.listNotSaved': 'Deleted {name}. Atlas could not save your list of worlds, so the next time the app opens it may show as cleared: remove it from the list then.',
  'move.notFinished': 'Moving "{name}" did not finish, so nothing changed: it is still kept inside the app.',
  'move.cancelled': 'Nothing was moved: "{name}" is still kept inside the app.',
  'stage.moveCancelled': 'Nothing was moved: "{name}" was not put in your OnlyWorlds folder, so the app did not keep it.',
  'stage.partLeft': 'A copy of it, whole or in part, may be left in your OnlyWorlds folder as "{folder}": the app could not remove it, so delete it there if you do not want it.',
  'tour.keptNotMovedCancelled': '{name} is yours and is kept inside the app; nothing was moved. Settings, This world, can move it.',
  'move.listNotSaved': 'Atlas could not save its list of worlds inside the app, so it stopped before changing anything. Free some space on your disk, then try again.',
  'move.waitSaved': 'Wait until this world is saved inside the app, then move it.',
  'move.stillMoving': 'This world is still moving to a folder. Open it once that finishes.',
  'move.tryAgain': 'To move the world there, try again.',
  // fragment
  'move.removes.frag': 'removes it from the app\'s own storage',
  'move.oldCopyLeft': ' Its old copy in the app\'s own storage is removed the next time the app starts.',
  'landing.doing': 'saving "{name}" inside the app',
  'landing.notKept': '"{name}" was not kept inside the app.{changes} {back}',
  'landing.stillSaving': 'This world is still being saved inside the app. {doing} it once that finishes.',
  'landing.failedHere': 'This world could not be saved inside the app.',
  'public.ask': 'Open a view-only copy of "{name}" in the app? If it is your world, sign in instead to open it as your own.',
  'public.askSignedIn': '"{name}" is not one of your worlds (you are signed in as {who}). Open a view-only copy in the app?',
  'public.askOther': '"{name}" is not one of the worlds of the account Atlas is signed in with. Open a view-only copy in the app?',
  'download.tooBig': 'This world is too big to download as one file.',
  'file.listNotSaved': 'Atlas could not save its list of worlds inside the app, so the world file was not opened. Free some space on your disk, then try again.',
  'file.changedMeanwhile': 'This world changed while the file was opening: the app may still be finishing with it. Wait a moment, then try again.',
  'file.tooBig': 'That file is too big for the app to open.',
  'file.opened': 'Opened "{name}". It is kept inside the app.',
  'file.notMoved': '"{name}" is in Atlas and is kept inside the app; it did not open, so it was not moved to your folder. Settings, This world, can move it.',
  'take.cardLine': 'A link carries a world named "{name}". It opens as a new world of your own, in your OnlyWorlds folder.',
  'take.opened': 'Opened "{name}" from the link. It lives in your OnlyWorlds folder, as a new world of your own.',
  'take.listNotSaved': 'Atlas could not save its list of worlds inside the app, so the world from the link was not opened. Free some space on your disk, then open the link again from the page that made it.',
  'demo.opened': 'Opened "{name}": your own copy, kept inside the app. Nothing you change goes back to OnlyWorlds.',
  'demo.restored': 'Brought back a fresh copy of "{name}" inside the app.',
  'newWorld.creating': 'Creating "{name}" inside the app…',
  'online.linkedMeanwhile': 'While linking, "{name}" was linked to this OnlyWorlds world too. Unlink one of them, then run Make online again.',
  'seat.notSaved': 'Atlas could not save the new seat inside the app. Try again.',
  // ---- end E ----

  // ---- F: the doors (Sign in with OnlyWorlds from the app, P12; Show folder, P16; the storage door, P17) ----
  'signin.tooLong': 'The sign-in took too long, so the app stopped waiting for it. Press Sign in with OnlyWorlds to try again.',
  'signin.notStarted': 'That sign-in was not started in the app, so Atlas did not finish it. Press Sign in with OnlyWorlds again.',
  'world.showFolderTitle': "Opens this world's folder in Explorer.",
  'world.showFolderFailed': 'The app could not open the folder in Explorer. Its name is shown beside the button.',
  // ---- end F ----

  // ---- G: the roads that make a world (P13) ----
  'stage.moveFailed': '"{name}" could not be put in your OnlyWorlds folder, so the app did not keep it. Try again.',
  'stage.notOpened': '"{name}" did not open, so the app did not keep it or put it in your OnlyWorlds folder. Try again.',
  'stage.backInFolder': '"{name}" is back, in your OnlyWorlds folder.{more}',
  'copy.openedInMemory': 'Opened {copy}. The app shows it from memory only: it is not kept, and it is gone when the app closes.',
  'where.confirmLine': 'The world comes down into your OnlyWorlds folder, and the app makes a key for it on onlyworlds.com.',
  // A reload while a world moves into its folder (core/move-hold.ts), in the voice of the shell's close question (MOVING_CLOSE)
  'reload.moving': 'A world is still moving into its folder. Wait to let it finish, then reload. If you reload now, the move is undone when the app starts again.',
  'reload.movingYes': 'Reload anyway',
  'reload.movingWait': 'Wait',
  // ---- end G ----
};

/** The app's sentence for `key`, its `{name}` slots filled from `parts`. An unknown key is a fault of the build. */
export function appWords(key: string, parts: WordParts = {}): string {
  const e = WORDS[key];
  if (e === undefined) {
    console.error(`[app-words] no sentence for "${key}"`);
    return '';
  }
  const text = typeof e === 'function' ? e(parts) : e;
  return text.replace(/\{(\w+)\}/g, (m, k: string) => (k in parts ? String(parts[k]) : m));
}

/** Every key, for the shell suite's walk. */
export function appWordKeys(): string[] {
  return Object.keys(WORDS);
}

void one;
