!macro NSIS_HOOK_POSTINSTALL
  CreateShortcut "$DESKTOP\Mivo.lnk" "$INSTDIR\mivo-desktop.exe"
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  Delete "$DESKTOP\Mivo.lnk"
!macroend
