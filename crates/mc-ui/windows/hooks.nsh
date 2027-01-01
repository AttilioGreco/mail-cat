; The server runs from the install dir (Scheduled Task), and Windows cannot replace
; or delete a running executable. `service stop` only asks the task to stop and can
; return before the process is gone (or miss a server started outside the task), so
; whatever is left is killed. taskkill fails harmlessly when nothing runs, hence the
; ignored exit code. Data, config and keyring secrets are left alone on purpose.
!macro NSIS_HOOK_PREINSTALL
  nsExec::Exec '"$INSTDIR\mail-cat-server.exe" service stop'
  nsExec::Exec 'taskkill /F /T /IM mail-cat-server.exe'
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  nsExec::Exec '"$INSTDIR\mail-cat-server.exe" service uninstall'
  nsExec::Exec 'taskkill /F /T /IM mail-cat-server.exe'
!macroend

; The name Windows shows on the notifications of the server, which has no window or
; shortcut of its own. The id is APP_ID in crates/mc-server/src/notifications.rs.
!macro NSIS_HOOK_POSTINSTALL
  WriteRegStr HKCU "Software\Classes\AppUserModelId\com.mailcat.app" "DisplayName" "Mail Cat"
  ; SHCNE_ASSOCCHANGED: Explorer keeps showing the old icon of an updated program
  ; until something tells it to read the icons again.
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  ${If} $UpdateMode <> 1
    DeleteRegKey HKCU "Software\Classes\AppUserModelId\com.mailcat.app"
  ${EndIf}
!macroend
