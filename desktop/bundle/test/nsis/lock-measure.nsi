; The update lock, measured (b12-update-lock.test.mjs): what each way of opening the app's program
; for writing does against a holder, from inside an NSIS installer as the update's installer opens
; it. Silent, no window, no install: it opens /TARGET= and writes one line per open into /LOG=.
;   fileopen_a          FileOpen in append mode (GENERIC_READ|GENERIC_WRITE, sharing read; it creates
;                       a file that is not there, so it is asked only when the file is there)
;   createfile_as_file  CreateFileW as the File instruction opens its output (GENERIC_WRITE, sharing
;                       read), but OPEN_EXISTING: nothing truncated, nothing created
;   createfile_no_share CreateFileW, GENERIC_WRITE, shared with no one (the hooks' OW_Free)
;   samesize_*          with /SAMESIZE: CreateFileW as File opens, then the end of the file set where
;                       it is (SetEndOfFile, then FileEndOfFileInfo)
;   rename              with /RENAME: MoveFileExW to <target>.ow-old, no replace
;   createfile_truncate with /TRUNCATE: CreateFileW as File opens, TRUNCATE_EXISTING (empties it)
;   aside_ms, aside     with /ASIDE and the hooks compiled in: OW_ProgramAside, timed, and its state;
;   aside_after, ow_old after File, OW_ProgramWritten (or with /BACK, OW_ProgramBack)
;   file                with /FILE: the File instruction's own write (SetOverwrite try: skipped with
;                       the error flag when its open is refused, never a question)
; makensis /DOUTFILE=<exe> /DPAYLOAD=<a small file> [/DHOOKS=<hooks.nsh>] lock-measure.nsi
Unicode true
SilentInstall silent
RequestExecutionLevel user
OutFile "${OUTFILE}"
!include LogicLib.nsh
!include FileFunc.nsh
!ifdef HOOKS
  !include "${HOOKS}"
!endif

Var Target
Var LogH

Section
  ${GetParameters} $R0
  ${GetOptions} $R0 "/TARGET=" $Target
  ${GetOptions} $R0 "/LOG=" $R1
  FileOpen $LogH $R1 w

  ${If} ${FileExists} $Target
    ClearErrors
    FileOpen $0 $Target a
    ${If} ${Errors}
      FileWrite $LogH "fileopen_a=refused$\r$\n"
    ${Else}
      FileClose $0
      FileWrite $LogH "fileopen_a=opened$\r$\n"
    ${EndIf}
  ${Else}
    FileWrite $LogH "fileopen_a=absent$\r$\n"
  ${EndIf}

  System::Call 'kernel32::CreateFileW(w "$Target", i 0x40000000, i 1, p 0, i 3, i 0x80, p 0) p .r1 ?e'
  Pop $2
  ${If} $1 P= -1
    FileWrite $LogH "createfile_as_file=refused $2$\r$\n"
  ${Else}
    System::Call 'kernel32::CloseHandle(p r1)'
    FileWrite $LogH "createfile_as_file=opened$\r$\n"
  ${EndIf}

  System::Call 'kernel32::CreateFileW(w "$Target", i 0x40000000, i 0, p 0, i 3, i 0x80, p 0) p .r1 ?e'
  Pop $2
  ${If} $1 P= -1
    FileWrite $LogH "createfile_no_share=refused $2$\r$\n"
  ${Else}
    System::Call 'kernel32::CloseHandle(p r1)'
    FileWrite $LogH "createfile_no_share=opened$\r$\n"
  ${EndIf}

  ; with /SAMESIZE: CreateFileW as File opens (OPEN_EXISTING), then the end of the file set where it
  ; already is, by SetFilePointerEx and SetEndOfFile, and again by SetFileInformationByHandle
  ; (FileEndOfFileInfo, 6) with the size GetFileSizeEx read: nothing moves, but the set may be refused
  ClearErrors
  ${GetOptions} $R0 "/SAMESIZE" $R1
  ${IfNot} ${Errors}
    System::Call 'kernel32::CreateFileW(w "$Target", i 0x40000000, i 1, p 0, i 3, i 0x80, p 0) p .r1 ?e'
    Pop $2
    ${If} $1 P= -1
      FileWrite $LogH "samesize_open=refused $2$\r$\n"
    ${Else}
      FileWrite $LogH "samesize_open=opened$\r$\n"
      System::Call 'kernel32::GetFileSizeEx(p r1, *l .r3) i .r4'
      FileWrite $LogH "samesize_size=$3$\r$\n"
      System::Call 'kernel32::SetFilePointerEx(p r1, l 0, p 0, i 2) i .r4 ?e'
      Pop $5
      ${If} $4 = 0
        FileWrite $LogH "samesize_seteof=pointer-refused $5$\r$\n"
      ${Else}
        System::Call 'kernel32::SetEndOfFile(p r1) i .r4 ?e'
        Pop $5
        ${If} $4 = 0
          FileWrite $LogH "samesize_seteof=refused $5$\r$\n"
        ${Else}
          FileWrite $LogH "samesize_seteof=set$\r$\n"
        ${EndIf}
      ${EndIf}
      System::Call 'kernel32::SetFileInformationByHandle(p r1, i 6, *l r3, i 8) i .r4 ?e'
      Pop $5
      ${If} $4 = 0
        FileWrite $LogH "samesize_eofinfo=refused $5$\r$\n"
      ${Else}
        FileWrite $LogH "samesize_eofinfo=set$\r$\n"
      ${EndIf}
      System::Call 'kernel32::CloseHandle(p r1)'
    ${EndIf}
  ${EndIf}

  ; with /RENAME: MoveFileExW to <target>.ow-old, no replace (then /FILE writes at the original name)
  ClearErrors
  ${GetOptions} $R0 "/RENAME" $R1
  ${IfNot} ${Errors}
    System::Call 'kernel32::MoveFileExW(w "$Target", w "$Target.ow-old", i 0) i .r4 ?e'
    Pop $5
    ${If} $4 = 0
      FileWrite $LogH "rename=refused $5$\r$\n"
    ${Else}
      FileWrite $LogH "rename=renamed$\r$\n"
    ${EndIf}
  ${EndIf}

  ; with /TRUNCATE: CreateFileW as File opens, TRUNCATE_EXISTING (File's CREATE_ALWAYS on a file that is
  ; there, without making one that is not): the file is emptied when it opens, so asked only on a copy
  ClearErrors
  ${GetOptions} $R0 "/TRUNCATE" $R1
  ${IfNot} ${Errors}
    System::Call 'kernel32::CreateFileW(w "$Target", i 0x40000000, i 1, p 0, i 5, i 0x80, p 0) p .r1 ?e'
    Pop $2
    ${If} $1 P= -1
      FileWrite $LogH "createfile_truncate=refused $2$\r$\n"
    ${Else}
      System::Call 'kernel32::CloseHandle(p r1)'
      FileWrite $LogH "createfile_truncate=opened$\r$\n"
    ${EndIf}
  ${EndIf}

  ; with /ASIDE and the hooks compiled in: OW_ProgramAside right before File (as the template does),
  ; timed; then after File, OW_ProgramWritten, or with /BACK, OW_ProgramBack (a failed install)
  StrCpy $R2 0
  !ifdef HOOKS
    ClearErrors
    ${GetOptions} $R0 "/ASIDE" $R1
    ${IfNot} ${Errors}
      StrCpy $R2 1
      ${GetParent} $Target $R3
      ${GetFileName} $Target $R4
      System::Call 'kernel32::GetTickCount() i .r5'
      !insertmacro OW_ProgramAside "$R3" "$R4"
      System::Call 'kernel32::GetTickCount() i .r6'
      IntOp $6 $6 - $5
      FileWrite $LogH "aside_ms=$6$\r$\n"
      FileWrite $LogH "aside=$OwProgramAside$\r$\n"
      ; with /ABORT: the install fails right after the rename (.onInstFailed below puts it back)
      ClearErrors
      ${GetOptions} $R0 "/ABORT" $R1
      ${IfNot} ${Errors}
        Abort
      ${EndIf}
    ${EndIf}
    ; with /BACKHELD: the program taken as set aside (a partial new one may stand at its name), then put back
    ClearErrors
    ${GetOptions} $R0 "/BACKHELD" $R1
    ${IfNot} ${Errors}
      ${GetParent} $Target $R3
      ${GetFileName} $Target $R4
      StrCpy $OwProgramAside 1
      System::Call 'kernel32::GetTickCount() i .r5'
      !insertmacro OW_ProgramBack "$R3" "$R4"
      System::Call 'kernel32::GetTickCount() i .r6'
      IntOp $6 $6 - $5
      FileWrite $LogH "back_ms=$6$\r$\n"
      FileWrite $LogH "aside_after=$OwProgramAside$\r$\n"
      FileWrite $LogH "left=$OwProgramLeft$\r$\n"
    ${EndIf}
  !endif

  ClearErrors
  ${GetOptions} $R0 "/FILE" $R1
  ${IfNot} ${Errors}
    SetOverwrite try
    ClearErrors
    File "/oname=$Target" "${PAYLOAD}"
    ${If} ${Errors}
      FileWrite $LogH "file=refused$\r$\n"
    ${Else}
      FileWrite $LogH "file=written$\r$\n"
    ${EndIf}
  ${EndIf}

  !ifdef HOOKS
    ${If} $R2 = 1
      ClearErrors
      ${GetOptions} $R0 "/BACK" $R1
      ${If} ${Errors}
        !insertmacro OW_ProgramWritten "$R3" "$R4"
      ${Else}
        !insertmacro OW_ProgramBack "$R3" "$R4"
      ${EndIf}
      FileWrite $LogH "aside_after=$OwProgramAside$\r$\n"
      ${If} ${FileExists} "$Target.ow-old"
        FileWrite $LogH "ow_old=there$\r$\n"
      ${Else}
        FileWrite $LogH "ow_old=absent$\r$\n"
      ${EndIf}
    ${EndIf}
  !endif

  FileClose $LogH
SectionEnd

!ifdef HOOKS
; as the template: a failed install puts the program back (here also logged)
Function .onInstFailed
  FileWrite $LogH "oninstfailed=called$\r$\n"
  !insertmacro OW_ProgramBack "$R3" "$R4"
  FileWrite $LogH "aside_after=$OwProgramAside$\r$\n"
  FileWrite $LogH "left=$OwProgramLeft$\r$\n"
  FileClose $LogH
FunctionEnd
!endif
