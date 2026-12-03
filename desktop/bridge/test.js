  // ---- the test build's additions (spliced into the adapter at /*__OW_TEST__*/) ----
  // The copied specs' root call (P8c): the one test grant, as the shell's folder
  // picker answers it in this build, optionally emptied first (like opfsRoot({ clear })).
  shell.test = Object.freeze({
    /** The address the shell restored at this start (§2b: an action route restores `#/`). */
    restoredHash: boot.restoreHash ?? null,
    /** The test grant's root token, for P5's hostile requests made to the native commands. */
    async rootToken() { return (await call('pick_folder', {})).token; },
  });
  {
    let door;
    const grantRoot = async (opts = {}) => {
      const root = await window.showDirectoryPicker({ mode: 'readwrite' });
      if (opts && opts.clear) {
        for await (const [n] of root.entries()) await root.removeEntry(n, { recursive: true }).catch(() => {});
      }
      return root;
    };
    Object.defineProperty(window, '__atlasTestApi', {
      configurable: true,
      enumerable: true,
      get() { return door; },
      set(v) { door = v; if (v && typeof v === 'object') v.grantRoot = grantRoot; },
    });
  }
