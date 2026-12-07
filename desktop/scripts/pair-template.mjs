// The update pair's own NSIS template, made from the shipped one (src-tauri/nsis/installer.nsi) by
// scripts/build-update-pair.mjs, and read by the bundle's checks (the runner's first run, R1):
// - its two shortcut calls taken out: a silent install would put OnlyWorlds.lnk on the Desktop and in
//   the Start menu of the machine it runs on, a person's own folders there, and overwrite one of that
//   name another OnlyWorlds tool made. Everything else, the install folder above all (P18), is the
//   shipped form;
// - the bundle job (§6): "Delete app data" cannot be ticked in a silent uninstall. The pair's own
//   template, and only it, ticks it when its uninstaller is given /OWDELETEDATA, so the runner's B7
//   and B7b rows read what the box does without changing what the shipped uninstaller does.
// The NSIS lines are plain single-quoted strings joined by a newline: a template literal would read
// each `${…}` as its own.

export const SHORTCUT_CALLS = ['    Call CreateOrUpdateStartMenuShortcut', '    Call CreateOrUpdateDesktopShortcut'];
export const NO_SHORTCUT = '    ; the update pair: no shortcut (scripts/build-update-pair.mjs)';

export const UN_INIT_END = [
  '  ${GetOptions} $CMDLINE "/UPDATE" $UpdateMode',
  '  ${IfNot} ${Errors}',
  '    StrCpy $UpdateMode 1',
  '  ${EndIf}',
  'FunctionEnd',
  '',
  'Section Uninstall',
].join('\n');

export const BOX_TICKED = [
  '  ; the update pair: the box ticked by /OWDELETEDATA (scripts/build-update-pair.mjs)',
  '  ${GetOptions} $CMDLINE "/OWDELETEDATA" $R0',
  '  ${IfNot} ${Errors}',
  '    StrCpy $DeleteAppDataCheckboxState 1',
  '  ${EndIf}',
  'FunctionEnd',
].join('\n');

/** The pair's template from the shipped one; throws when the shipped one no longer reads as written. */
export function pairTemplateOf(template) {
  let t = template.replace(/\r\n/g, '\n');
  for (const c of SHORTCUT_CALLS) {
    if (t.split(c).length !== 2) throw new Error('the template no longer holds exactly one: ' + c.trim());
    t = t.replace(c, NO_SHORTCUT);
  }
  if (t.split(UN_INIT_END).length !== 2) throw new Error("the template no longer holds un.onInit's /UPDATE read as written");
  return t.replace(UN_INIT_END, UN_INIT_END.replace('FunctionEnd', BOX_TICKED));
}
