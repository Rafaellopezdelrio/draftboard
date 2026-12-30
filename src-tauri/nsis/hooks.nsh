; Included by Tauri's installer.nsi before MultiUser.nsh. MultiUser defines its
; page texts with /IfNDef, so these win. NSIS's own Spanish text says
; "Instación"; the strings live in English.nsh / Spanish.nsh next to this file.
!define MULTIUSER_INSTALLMODEPAGE_TEXT_TOP "$(DraftboardModeTop)"
!define MULTIUSER_INSTALLMODEPAGE_TEXT_ALLUSERS "$(DraftboardModeAllUsers)"
!define MULTIUSER_INSTALLMODEPAGE_TEXT_CURRENTUSER "$(DraftboardModeCurrentUser)"

; The app is now called Five Shift. PRODUCTNAME stays "Draftboard": Windows finds
; the installed app, its folder and its autostart entry by it, so changing it
; would leave two apps. Only what the player reads changes.
!define VISIBLENAME "Five Shift"
; Set once the app is installed: a cancelled window must not rename anything.
Var AppInstalled

; $0 = 1 when that shortcut opens the app this installer handles. Any other
; file with the same name belongs to someone else and is left alone.
; This installer is a 32-bit program: when a 64-bit one (Windows itself, by
; editing it) saved the shortcut, Windows tells us "Program Files (x86)" for the
; real "Program Files". With no program there, that one is ours too.
!macro OpensThisApp LNK
  !insertmacro IsShortcutTarget "${LNK}" "$INSTDIR\${MAINBINARYNAME}.exe"
  Pop $0
  ${If} $0 <> 1
  ${AndIf} $INSTDIR == "$PROGRAMFILES64\${PRODUCTNAME}"
  ${AndIfNot} ${FileExists} "$PROGRAMFILES32\${PRODUCTNAME}\${MAINBINARYNAME}.exe"
    !insertmacro IsShortcutTarget "${LNK}" "$PROGRAMFILES32\${PRODUCTNAME}\${MAINBINARYNAME}.exe"
    Pop $0
  ${EndIf}
!macroend
!macro DeleteOurShortcut LNK
  !insertmacro OpensThisApp "${LNK}"
  ${If} $0 = 1
    Delete "${LNK}"
  ${EndIf}
!macroend
!macro RenameShortcut DIR
  !insertmacro OpensThisApp "${DIR}\${PRODUCTNAME}.lnk"
  ${If} $0 = 1
    !insertmacro DeleteOurShortcut "${DIR}\${VISIBLENAME}.lnk"
    Rename "${DIR}\${PRODUCTNAME}.lnk" "${DIR}\${VISIBLENAME}.lnk"
  ${EndIf}
!macroend
; A manual install makes the desktop shortcut on the last page, after
; POSTINSTALL: rename it when the window closes.
!macro VISIBLE_NAME_AFTER_PAGES
  Name "${VISIBLENAME}"
  Function .onGUIEnd
    ${If} $AppInstalled = 1
      ; For all users that page uses the common desktop. If the player's own
      ; already has the icon, drop the one just made: two would show.
      ${If} $MultiUser.InstallMode == "AllUsers"
        SetShellVarContext current
        !insertmacro OpensThisApp "$DESKTOP\${VISIBLENAME}.lnk"
        SetShellVarContext all
        ${If} $0 = 1
          !insertmacro DeleteOurShortcut "$DESKTOP\${PRODUCTNAME}.lnk"
        ${EndIf}
      ${EndIf}
      !insertmacro RenameShortcut "$DESKTOP"
    ${EndIf}
  FunctionEnd
!macroend
; Without administrator rights the installer only offers "just for me". If the
; app is already there for everyone, that would leave a second copy sharing the
; same data: stop before copying. Someone who already has their own copy can
; still update it.
; Older versions could be installed with an MSI. Tauri's installer removes it
; first, but goes on if the player says no or that fails, and both would stay
; installed: stop before copying, with the MSI as it was.
!macro NSIS_HOOK_PREINSTALL
  Call FindWixInstall
  ${If} $R6 != ""
    SetOutPath $TEMP
    RMDir "$INSTDIR"
    MessageBox MB_OK|MB_ICONEXCLAMATION "$(DraftboardOldStillThere)" /SD IDOK
    Abort
  ${EndIf}
  ${If} $MultiUser.InstallMode == "CurrentUser"
    ReadRegStr $0 HKLM "${UNINSTKEY}" "UninstallString"
    ReadRegStr $1 HKCU "${UNINSTKEY}" "UninstallString"
    ${If} $0 != ""
    ${AndIf} $1 == ""
      SetOutPath $TEMP
      RMDir "$INSTDIR"
      MessageBox MB_OK|MB_ICONINFORMATION "$(DraftboardInstalledForAll)" /SD IDOK
      Abort
    ${EndIf}
  ${EndIf}
!macroend
!macro NSIS_HOOK_POSTINSTALL
  WriteRegStr SHCTX "${UNINSTKEY}" "DisplayName" "${VISIBLENAME}"
  !insertmacro RenameShortcut "$DESKTOP"
  !insertmacro RenameShortcut "$SMPROGRAMS"
  ; For all users, $DESKTOP is the common one: look at the player's own too.
  ${If} $MultiUser.InstallMode == "AllUsers"
    SetShellVarContext current
    !insertmacro RenameShortcut "$DESKTOP"
    SetShellVarContext all
  ${EndIf}
  ; Windows keeps showing the old program's icon until told (SHCNE_ASSOCCHANGED).
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
  StrCpy $AppInstalled 1
!macroend
!macro NSIS_HOOK_POSTUNINSTALL
  ${If} $UpdateMode <> 1
    ; Deleting the data leaves the context on the current user: go back to the
    ; one it was installed for, after the player's own desktop.
    ${If} $MultiUser.InstallMode == "AllUsers"
      SetShellVarContext current
      !insertmacro DeleteOurShortcut "$DESKTOP\${VISIBLENAME}.lnk"
      SetShellVarContext all
    ${EndIf}
    !insertmacro DeleteOurShortcut "$DESKTOP\${VISIBLENAME}.lnk"
    !insertmacro DeleteOurShortcut "$SMPROGRAMS\${VISIBLENAME}.lnk"
  ${EndIf}
!macroend
