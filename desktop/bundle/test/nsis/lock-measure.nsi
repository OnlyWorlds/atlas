; The update lock, measured (b12-update-lock.test.mjs): what each way of opening the app's program
; for writing does against a holder, from inside an NSIS installer as the update's installer opens
; it. Silent, no window, no install: it opens /TARGET= and writes one line per open into /LOG=.
;   fileopen_a          FileOpen in append mode (GENERIC_READ|GENERIC_WRITE, sharing read; it creates
;                       a file that is not there, so it is asked only when the file is there)
;   createfile_as_file  CreateFileW as the File instruction opens its output (GENERIC_WRITE, sharing
;                       read), but OPEN_EXISTING: nothing truncated, nothing created
;   createfile_no_share CreateFileW, GENERIC_WRITE, shared with no one (the hooks' OW_Free)
;   wait_ms             with /WAIT and the hooks compiled in: how long OW_WaitProgram waited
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

  !ifdef HOOKS
    ClearErrors
    ${GetOptions} $R0 "/WAIT" $R1
    ${IfNot} ${Errors}
      System::Call 'kernel32::GetTickCount() i .r5'
      !insertmacro OW_WaitProgram "$Target"
      System::Call 'kernel32::GetTickCount() i .r6'
      IntOp $6 $6 - $5
      FileWrite $LogH "wait_ms=$6$\r$\n"
      ${If} ${FileExists} $Target
        FileWrite $LogH "after_wait=there$\r$\n"
      ${Else}
        FileWrite $LogH "after_wait=absent$\r$\n"
      ${EndIf}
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

  FileClose $LogH
SectionEnd
