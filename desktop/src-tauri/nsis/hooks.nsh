; The installer's hooks (the bundle job, §2b): the service's three files travel with the app, so an
; install or an uninstall first meets the service that runs from them. Named by
; bundle.windows.nsis.installerHooks; the template (installer.nsi) stays as it is and includes this
; file before it declares its own variables, so everything here is a macro, expanded where the
; template inserts it, with the values it needs passed in.
;
; Every verb is the installed service's own program file, run by nsExec::ExecToStack (stock NSIS,
; §8.9): hidden, no console window, its output and exit code read and written to the details. No
; process is ended by name or by force: the only end is the service's own `quit`. Nothing here
; reads an environment variable, shows a dialog, or asks for a restart.
;
; These verbs, their JSON and reconnect.json's shape are a contract from the bundle job on: a later
; installer's PREINSTALL runs this version's verbs, and a later upgrade can run this version's own
; uninstaller (`status`, `quit`, `launch`, `connect release`, `connect restore`).

!define OW_SERVICE "onlyworlds-service.exe"
!define OW_NODE "node.exe"
; how long the hooks wait for a quit service to end, and then for its two files to be free (ms)
!define OW_QUIT_WAIT 10000
!define OW_FREE_WAIT 5000
; how long a rename back is tried again before the hook gives up on it (ms; gate 1, A-S1)
!define OW_BACK_WAIT 5000

; 1 when PREINSTALL (or PREUNINSTALL) found the service running: its `status` came through the door.
Var OwFoundRunning

; ---- helpers ---------------------------------------------------------------------------------

; ${out} = 1 when ${hay} holds ${needle}, else 0. Uses $R9, $R8, $R7 (kept).
!macro OW_Holds out hay needle
  !define OW_H_ID ${__LINE__}
  Push $R9
  Push $R8
  Push $R7
  StrCpy $R9 0
  StrLen $R8 `${needle}`
  ow_holds_loop_${OW_H_ID}:
    StrCpy $R7 `${hay}` $R8 $R9
    StrCmp $R7 "" ow_holds_no_${OW_H_ID}
    StrCmp $R7 `${needle}` ow_holds_yes_${OW_H_ID}
    IntOp $R9 $R9 + 1
    Goto ow_holds_loop_${OW_H_ID}
  ow_holds_yes_${OW_H_ID}:
    StrCpy $R9 1
    Goto ow_holds_done_${OW_H_ID}
  ow_holds_no_${OW_H_ID}:
    StrCpy $R9 0
  ow_holds_done_${OW_H_ID}:
  Pop $R7
  Pop $R8
  Exch $R9
  Pop ${out}
  !undef OW_H_ID
!macroend

; Runs the installed service's verb ${args}: its exit code in $0, its output in $1, both in the details.
!macro OW_Verb args
  nsExec::ExecToStack '"$INSTDIR\${OW_SERVICE}" ${args}'
  Pop $0
  Pop $1
  DetailPrint "onlyworlds-service ${args}: exit $0: $1"
!macroend

; $OwFoundRunning = 1 when `status` comes through the door (`state` `on` or `stopped`).
!macro OW_FindRunning
  StrCpy $OwFoundRunning 0
  !insertmacro OW_Verb "status"
  !insertmacro OW_Holds $2 $1 '"state":"on"'
  ${If} $2 = 1
    StrCpy $OwFoundRunning 1
  ${EndIf}
  !insertmacro OW_Holds $2 $1 '"state":"stopped"'
  ${If} $2 = 1
    StrCpy $OwFoundRunning 1
  ${EndIf}
!macroend

; `quit`, then `status` again until it reads not_running, for up to 10 s (each `status` itself can
; take up to 125 s on a hung service; no wait of the hooks' own is added to that).
!macro OW_QuitAndWait
  !define OW_Q_ID ${__LINE__}
  !insertmacro OW_Verb "quit"
  System::Call 'kernel32::GetTickCount() i .r3'
  ow_quit_loop_${OW_Q_ID}:
    nsExec::ExecToStack '"$INSTDIR\${OW_SERVICE}" status'
    Pop $0
    Pop $1
    !insertmacro OW_Holds $2 $1 '"state":"not_running"'
    StrCmp $2 1 ow_quit_done_${OW_Q_ID}
    System::Call 'kernel32::GetTickCount() i .r4'
    IntOp $4 $4 - $3
    IntCmp $4 ${OW_QUIT_WAIT} ow_quit_late_${OW_Q_ID} 0 ow_quit_late_${OW_Q_ID}
    Sleep 200
    Goto ow_quit_loop_${OW_Q_ID}
  ow_quit_late_${OW_Q_ID}:
    DetailPrint "OnlyWorlds's service had not ended after its wait: $1"
    Goto ow_quit_end_${OW_Q_ID}
  ow_quit_done_${OW_Q_ID}:
    DetailPrint "OnlyWorlds's service has quit."
  ow_quit_end_${OW_Q_ID}:
  !undef OW_Q_ID
!macroend

; ${out} = 1 when ${file} is not there or nothing holds it: it opens for writing, shared with no one.
!macro OW_Free out file
  !define OW_F_ID ${__LINE__}
  StrCpy ${out} 1
  IfFileExists "${file}" 0 ow_free_done_${OW_F_ID}
  ; GENERIC_WRITE, no sharing, OPEN_EXISTING: refused while a process runs from it or has it open
  System::Call 'kernel32::CreateFileW(w "${file}", i 0x40000000, i 0, p 0, i 3, i 0, p 0) p .r9'
  ${If} $9 P= -1
    StrCpy ${out} 0
  ${Else}
    System::Call 'kernel32::CloseHandle(p r9)'
  ${EndIf}
  ow_free_done_${OW_F_ID}:
  !undef OW_F_ID
!macroend

; Waits up to 5 s for both program files to be free.
!macro OW_WaitFree
  !define OW_W_ID ${__LINE__}
  Push $9
  System::Call 'kernel32::GetTickCount() i .r3'
  ow_wait_loop_${OW_W_ID}:
    !insertmacro OW_Free $5 "$INSTDIR\${OW_SERVICE}"
    !insertmacro OW_Free $6 "$INSTDIR\${OW_NODE}"
    IntOp $7 $5 & $6
    StrCmp $7 1 ow_wait_done_${OW_W_ID}
    System::Call 'kernel32::GetTickCount() i .r4'
    IntOp $4 $4 - $3
    IntCmp $4 ${OW_FREE_WAIT} ow_wait_done_${OW_W_ID} 0 ow_wait_done_${OW_W_ID}
    Sleep 100
    Goto ow_wait_loop_${OW_W_ID}
  ow_wait_done_${OW_W_ID}:
  Pop $9
  !undef OW_W_ID
!macroend

; Renames ${name} aside, when still held, to <name>.old-<n>, <n> the smallest from 1 not taken.
; ${moved} = the new name, or "" when it was free; ${ok} = 0 when the rename failed.
!macro OW_Aside name moved ok
  !define OW_A_ID ${__LINE__}
  StrCpy ${moved} ""
  StrCpy ${ok} 1
  Push $9
  !insertmacro OW_Free $8 "$INSTDIR\${name}"
  StrCmp $8 1 ow_aside_done_${OW_A_ID}
  StrCpy $8 1
  ow_aside_n_${OW_A_ID}:
    IfFileExists "$INSTDIR\${name}.old-$8" 0 ow_aside_go_${OW_A_ID}
    IntOp $8 $8 + 1
    Goto ow_aside_n_${OW_A_ID}
  ow_aside_go_${OW_A_ID}:
  ClearErrors
  Rename "$INSTDIR\${name}" "$INSTDIR\${name}.old-$8"
  ${If} ${Errors}
    StrCpy ${ok} 0
    DetailPrint "${name} is held and could not be renamed aside."
  ${Else}
    StrCpy ${moved} "${name}.old-$8"
    DetailPrint "${name} is held: renamed aside to ${name}.old-$8."
  ${EndIf}
  ow_aside_done_${OW_A_ID}:
  Pop $9
  !undef OW_A_ID
!macroend

; Renames each still-held program file aside, the service's first and node.exe second. A rename
; that fails undoes the step: a file already renamed aside in it is renamed back, tried again for
; up to 5 s (gate 1, A-S1). ${ok} = 0 then; $R3 = 1 when the rename back failed too, $R5 the name
; the service's program was left under.
!macro OW_RenameAside ok
  !define OW_R_ID ${__LINE__}
  StrCpy $R3 0
  !insertmacro OW_Aside ${OW_SERVICE} $R5 ${ok}
  StrCmp ${ok} 0 ow_ren_done_${OW_R_ID}
  !insertmacro OW_Aside ${OW_NODE} $R6 ${ok}
  StrCmp ${ok} 1 ow_ren_done_${OW_R_ID}
  StrCmp $R5 "" ow_ren_done_${OW_R_ID}
  System::Call 'kernel32::GetTickCount() i .r3'
  ow_back_loop_${OW_R_ID}:
    ClearErrors
    Rename "$INSTDIR\$R5" "$INSTDIR\${OW_SERVICE}"
    IfErrors 0 ow_back_ok_${OW_R_ID}
    System::Call 'kernel32::GetTickCount() i .r4'
    IntOp $4 $4 - $3
    IntCmp $4 ${OW_BACK_WAIT} ow_back_fail_${OW_R_ID} 0 ow_back_fail_${OW_R_ID}
    Sleep 200
    Goto ow_back_loop_${OW_R_ID}
  ow_back_fail_${OW_R_ID}:
    StrCpy $R3 1
    DetailPrint "$INSTDIR\$R5 could not be renamed back to ${OW_SERVICE}."
    Goto ow_ren_done_${OW_R_ID}
  ow_back_ok_${OW_R_ID}:
    DetailPrint "$R5 renamed back to ${OW_SERVICE}."
  ow_ren_done_${OW_R_ID}:
  !undef OW_R_ID
!macroend

; Quit, wait, rename aside (PREINSTALL steps 3 to 5). ${ok} = 0 when a rename failed (undone).
!macro OW_FreeTheFiles ok
  ${If} $OwFoundRunning = 1
    !insertmacro OW_QuitAndWait
  ${EndIf}
  !insertmacro OW_WaitFree
  !insertmacro OW_RenameAside ${ok}
!macroend

; ${out} = 1 when this installer runs elevated (its token's TokenElevation).
!macro OW_Elevated out
  StrCpy ${out} 0
  ; TOKEN_QUERY on this process's own token (the pseudo-handle -1), then TokenElevation (20)
  System::Call 'advapi32::OpenProcessToken(p -1, i 0x8, *p .r8) i .r9'
  ${If} $9 <> 0
    System::Call 'advapi32::GetTokenInformation(p r8, i 20, *i .r9, i 4, *i .r7) i .r6'
    ${If} $6 <> 0
    ${AndIf} $9 <> 0
      StrCpy ${out} 1
    ${EndIf}
    System::Call 'kernel32::CloseHandle(p r8)'
  ${EndIf}
!macroend

; Removes the folder ${dir}, following no link out of it (gate 1, A-S2). The folder itself a link
; (a junction or a symbolic link, FILE_ATTRIBUTE_REPARSE_POINT 0x400): the link alone goes, its
; target stays. Else each entry in it that is a link goes first, as a link (RMDir for a folder link,
; Delete for a file link: neither touches what it points at), then the folder with what is left.
!macro OW_RemoveDataFolder dir
  !define OW_D_ID ${__LINE__}
  System::Call 'kernel32::GetFileAttributesW(w "${dir}") i .r0'
  StrCmp $0 -1 ow_data_done_${OW_D_ID}
  IntOp $1 $0 & 0x400
  ${If} $1 <> 0
    RMDir "${dir}"
    DetailPrint "Removed the link ${dir}; what it points at is left as it is."
    Goto ow_data_done_${OW_D_ID}
  ${EndIf}
  FindFirst $2 $3 "${dir}\*"
  ow_data_loop_${OW_D_ID}:
    StrCmp $3 "" ow_data_end_${OW_D_ID}
    StrCmp $3 "." ow_data_next_${OW_D_ID}
    StrCmp $3 ".." ow_data_next_${OW_D_ID}
    System::Call 'kernel32::GetFileAttributesW(w "${dir}\$3") i .r0'
    IntOp $1 $0 & 0x400
    ${If} $1 <> 0
      IntOp $1 $0 & 0x10
      ${If} $1 <> 0
        RMDir "${dir}\$3"
      ${Else}
        Delete "${dir}\$3"
      ${EndIf}
      DetailPrint "Removed the link ${dir}\$3; what it points at is left as it is."
    ${EndIf}
  ow_data_next_${OW_D_ID}:
    FindNext $2 $3
    Goto ow_data_loop_${OW_D_ID}
  ow_data_end_${OW_D_ID}:
  FindClose $2
  RMDir /r "${dir}"
  DetailPrint "Removed ${dir}."
  ow_data_done_${OW_D_ID}:
  !undef OW_D_ID
!macroend

; ---- the program set aside for its write ---------------------------------------------------------

; An update read on Windows: the old app had left the process list and the template's app check (the
; Restart Manager, which shuts down what it lists) found nothing, yet the write of the program 0.1 s
; later was refused, and NSIS asked Abort, Retry or Ignore of a person who was not there. Measured
; (bundle/test/b12-update-lock.test.mjs): the one holder the Restart Manager does not list that still
; refuses File's write is a data mapping with no handle (File's CREATE_ALWAYS truncates: error 1224),
; and a rename goes through under it, as under every image mapping. So right before the write the
; program is renamed aside to <name>.ow-old and File writes a fresh file at its name. A rename refused
; (a handle without delete sharing) is tried again every 250 ms for up to 30 s; past that, File
; writes in place as before, and NSIS's own question, with its Retry, is the fallback. Nothing is
; replaced: an .ow-old an earlier update left is removed first, and when it cannot be, no rename.
; A rename refused while the file still opens for writing without being emptied (a handle that shares
; reading and writing but not deleting) is no hold on File's write: File writes in place at once.
; The three macros take the folder and the program's file name; $OwProgramAside is 1 from the rename
; until the new program is written or the old one is back; $OwProgramLeft holds the one sentence a
; person must see when the old program could not be put back ("" otherwise): the template shows it.
!define OW_PROGRAM_WAIT 30000
Var OwProgramAside
Var OwProgramLeft

; Right before File writes ${dir}\${name}: rename it aside to ${name}.ow-old. Registers kept.
!macro OW_ProgramAside dir name
  !define OW_PA_ID ${__LINE__}
  StrCpy $OwProgramAside 0
  Push $0
  Push $1
  Push $2
  IfFileExists "${dir}\${name}" 0 ow_pa_done_${OW_PA_ID}
  IfFileExists "${dir}\${name}.ow-old" 0 ow_pa_go_${OW_PA_ID}
  Delete "${dir}\${name}.ow-old"
  IfFileExists "${dir}\${name}.ow-old" 0 ow_pa_go_${OW_PA_ID}
  DetailPrint "${name}.ow-old, set aside by an earlier update, could not be removed, so OnlyWorlds's program is written in place."
  Goto ow_pa_done_${OW_PA_ID}
  ow_pa_go_${OW_PA_ID}:
  StrCpy $1 0
  System::Call 'kernel32::GetTickCount() i .r0'
  ow_pa_loop_${OW_PA_ID}:
    ClearErrors
    Rename "${dir}\${name}" "${dir}\${name}.ow-old"
    IfErrors 0 ow_pa_moved_${OW_PA_ID}
    ; GENERIC_WRITE, sharing read (as File opens), OPEN_EXISTING (nothing emptied, nothing made)
    System::Call 'kernel32::CreateFileW(w "${dir}\${name}", i 0x40000000, i 1, p 0, i 3, i 0x80, p 0) p .r2'
    ${If} $2 P<> -1
      System::Call 'kernel32::CloseHandle(p r2)'
      DetailPrint "OnlyWorlds's program cannot be set aside but opens for writing, so it is written in place."
      Goto ow_pa_done_${OW_PA_ID}
    ${EndIf}
    ${If} $1 = 0
      StrCpy $1 1
      DetailPrint "OnlyWorlds's program is held by another program: waiting for it to be let go."
    ${EndIf}
    System::Call 'kernel32::GetTickCount() i .r2'
    IntOp $2 $2 - $0
    IntCmp $2 ${OW_PROGRAM_WAIT} ow_pa_late_${OW_PA_ID} 0 ow_pa_late_${OW_PA_ID}
    Sleep 250
    Goto ow_pa_loop_${OW_PA_ID}
  ow_pa_moved_${OW_PA_ID}:
    StrCpy $OwProgramAside 1
    DetailPrint "OnlyWorlds's program set aside as ${name}.ow-old while the new one is written."
    Goto ow_pa_done_${OW_PA_ID}
  ow_pa_late_${OW_PA_ID}:
    DetailPrint "OnlyWorlds's program is still held after the wait, so it is written in place."
  ow_pa_done_${OW_PA_ID}:
  Pop $2
  Pop $1
  Pop $0
  !undef OW_PA_ID
!macroend

; The old program back from ${name}.ow-old, when it was set aside and the new one is not written (a
; failed or aborted install, or a write skipped): whatever stands at ${name} was put there by this
; install's File after the rename freed the name, so it goes before each try (a scanner may hold the
; partial new file a moment). Tried again for up to 5 s; if it still fails, $OwProgramLeft says where
; the program is and how to put it back, for the template to show (a line in the details too).
!macro OW_ProgramBack dir name
  !define OW_PB_ID ${__LINE__}
  StrCpy $OwProgramLeft ""
  ${If} $OwProgramAside = 1
    Push $0
    Push $1
    System::Call 'kernel32::GetTickCount() i .r0'
    ow_pb_loop_${OW_PB_ID}:
      Delete "${dir}\${name}"
      ClearErrors
      Rename "${dir}\${name}.ow-old" "${dir}\${name}"
      IfErrors 0 ow_pb_ok_${OW_PB_ID}
      System::Call 'kernel32::GetTickCount() i .r1'
      IntOp $1 $1 - $0
      IntCmp $1 ${OW_BACK_WAIT} ow_pb_fail_${OW_PB_ID} 0 ow_pb_fail_${OW_PB_ID}
      Sleep 200
      Goto ow_pb_loop_${OW_PB_ID}
    ow_pb_fail_${OW_PB_ID}:
      StrCpy $OwProgramLeft "OnlyWorlds was not installed. Its program was left as ${dir}\${name}.ow-old: rename it to ${name} to put the installed version back."
      DetailPrint "$OwProgramLeft"
      Goto ow_pb_end_${OW_PB_ID}
    ow_pb_ok_${OW_PB_ID}:
      StrCpy $OwProgramAside 0
      DetailPrint "${name}.ow-old renamed back to ${name}."
    ow_pb_end_${OW_PB_ID}:
    Pop $1
    Pop $0
  ${EndIf}
  !undef OW_PB_ID
!macroend

; Right after File: the new program written, the old one goes now; still held (a data mapping), it
; stays, and the app removes it at its next start. Not written (a write skipped): the old one back.
!macro OW_ProgramWritten dir name
  ${If} $OwProgramAside = 1
    ${If} ${FileExists} "${dir}\${name}"
      StrCpy $OwProgramAside 0
      Delete "${dir}\${name}.ow-old"
      ${If} ${FileExists} "${dir}\${name}.ow-old"
        DetailPrint "${name}.ow-old is still held by another program; OnlyWorlds removes it at its next start."
      ${EndIf}
    ${Else}
      !insertmacro OW_ProgramBack "${dir}" "${name}"
    ${EndIf}
  ${EndIf}
!macroend

; ---- the four hooks --------------------------------------------------------------------------

!macro NSIS_HOOK_PREINSTALL
  ; 1. the template's own app check first: a Cancel ends the install with nothing quit or renamed
  !insertmacro CheckIfAppIsRunning "$INSTDIR\${MAINBINARYNAME}.exe" "${PRODUCTNAME}"
  StrCpy $OwFoundRunning 0
  ${If} ${FileExists} "$INSTDIR\${OW_SERVICE}"
    ; 2. found running?  3.-5. quit, wait, rename aside
    !insertmacro OW_FindRunning
    !insertmacro OW_FreeTheFiles $R4
    ${If} $R4 = 0
      ${If} $R3 = 1
        DetailPrint "OnlyWorlds was not installed: a file of its service is held by another program, and $INSTDIR\$R5 could not be renamed back to ${OW_SERVICE}."
        Abort "OnlyWorlds was not installed. Its service's program was left as $INSTDIR\$R5: rename it to ${OW_SERVICE} to put the installed version back."
      ${EndIf}
      DetailPrint "OnlyWorlds was not installed: a file of its service is held by another program and could not be renamed aside. The installed version is left as it was."
      Abort "OnlyWorlds was not installed: a file of its service is held by another program."
    ${EndIf}
  ${EndIf}
!macroend

!macro NSIS_HOOK_POSTINSTALL
  ; 1. connect again what the same upgrade's uninstall released (nothing when there is nothing)
  !insertmacro OW_Verb "connect restore"
  !insertmacro OW_Holds $2 $1 '"stale":true'
  ${If} $2 = 1
    DetailPrint "Connections OnlyWorlds's uninstall released more than an hour ago were not restored."
  ${EndIf}
  ; 2. the service comes back only if it was there
  !insertmacro OW_Holds $2 $1 '"launch":true'
  ${If} $OwFoundRunning = 1
    StrCpy $2 1
  ${EndIf}
  ${If} $2 = 1
    !insertmacro OW_Elevated $3
    ${If} $3 = 1
      DetailPrint "This installer runs elevated, so it starts no service; OnlyWorlds starts it at its next open."
    ${Else}
      !insertmacro OW_Verb "launch"
    ${EndIf}
  ${EndIf}
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  ; 1. the app check, as before an install
  !insertmacro CheckIfAppIsRunning "$INSTDIR\${MAINBINARYNAME}.exe" "${PRODUCTNAME}"
  StrCpy $OwFoundRunning 0
  ${If} ${FileExists} "$INSTDIR\${OW_SERVICE}"
    ; 2. found running?
    !insertmacro OW_FindRunning
    ; 3. outside update mode: every AI app unconnected, remembered for an hour
    ${If} $UpdateMode <> 1
      ${If} $OwFoundRunning = 1
        !insertmacro OW_Verb "connect release --service-running"
      ${Else}
        !insertmacro OW_Verb "connect release"
      ${EndIf}
      ; what release said, each case its own line, read from its output whatever its exit (gate 2,
      ; note 2: a client in failed with kept true exits 0); the uninstall goes on in every case
      ${If} $0 == "error"
        ; nsExec could not start it at all (gate 1, A-N3)
        DetailPrint "The AI apps could not be unconnected: OnlyWorlds's release could not be started; the uninstall goes on."
      ${ElseIf} $0 != "0"
      ${AndIf} $0 != "1"
        ; it started and did not end as release ends (0, or 1 with kept false): a crash (gate 3, note 3)
        DetailPrint "OnlyWorlds's release stopped before it finished (exit $0), so the AI apps may not all be unconnected; the uninstall goes on."
      ${EndIf}
      !insertmacro OW_Holds $2 $1 '"kept":false'
      ${If} $2 = 1
        ; nothing released: nothing was unconnected, only the file was not written (gate 3, note 3)
        !insertmacro OW_Holds $3 $1 '"released":[]'
        ${If} $3 = 1
          ; and none failed: a client in failed was connected, and is named below (gate 4, N5)
          !insertmacro OW_Holds $3 $1 '"failed":[]'
          ${If} $3 = 1
            DetailPrint "No AI app was connected, and OnlyWorlds could not remember them; nothing changes for the AI apps."
          ${EndIf}
        ${Else}
          DetailPrint "The AI apps were unconnected, but OnlyWorlds could not remember them, so they will not be connected again by themselves."
        ${EndIf}
      ${EndIf}
      ; the clients in failed: each a {"client":…} object there, and nowhere else in the output
      StrCpy $3 ""
      !insertmacro OW_Holds $2 $1 '{"client":"claude-code"'
      ${If} $2 = 1
        StrCpy $3 "Claude Code"
      ${EndIf}
      !insertmacro OW_Holds $2 $1 '{"client":"codex"'
      ${If} $2 = 1
        ${If} $3 == ""
          StrCpy $3 "Codex"
        ${Else}
          StrCpy $3 "$3, Codex"
        ${EndIf}
      ${EndIf}
      !insertmacro OW_Holds $2 $1 '{"client":"claude-desktop"'
      ${If} $2 = 1
        ${If} $3 == ""
          StrCpy $3 "Claude Desktop"
        ${Else}
          StrCpy $3 "$3, Claude Desktop"
        ${EndIf}
      ${EndIf}
      ${If} $3 != ""
        DetailPrint "These AI apps could not be unconnected: $3. The uninstall goes on."
      ${EndIf}
    ${EndIf}
    ; 4. quit, wait, rename aside
    !insertmacro OW_FreeTheFiles $R4
    ${If} $R4 = 0
      ; 5. undone already; connect again what was released (only with the service's program in
      ; place: gate 1, A-S1), then stop before any delete
      ${If} ${FileExists} "$INSTDIR\${OW_SERVICE}"
      ${AndIf} $UpdateMode <> 1
        !insertmacro OW_Verb "connect restore"
      ${EndIf}
      ${If} $R3 = 1
        DetailPrint "OnlyWorlds was not uninstalled: a file of its service is held by another program, and $INSTDIR\$R5 could not be renamed back to ${OW_SERVICE}."
        Abort "OnlyWorlds was not uninstalled. Its service's program was left as $INSTDIR\$R5: rename it to ${OW_SERVICE} to put it back."
      ${EndIf}
      DetailPrint "OnlyWorlds was not uninstalled: a file of its service is held by another program and could not be renamed aside. It is left as it was."
      Abort "OnlyWorlds was not uninstalled: a file of its service is held by another program."
    ${EndIf}
  ${EndIf}
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  ; "Delete app data", outside update mode: the service's data folder, by that path and nothing
  ; above or beside it, following no link out of it
  ${If} $DeleteAppDataCheckboxState = 1
  ${AndIf} $UpdateMode <> 1
    SetShellVarContext current
    !insertmacro OW_RemoveDataFolder "$LOCALAPPDATA\OnlyWorlds\service"
  ${EndIf}
!macroend
