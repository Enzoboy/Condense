; Rechtsklick im Explorer: auf einen Ordner und in einen leeren Bereich. Gilt nur für diesen Nutzer.
!macro CONDENSE_MENU KEY
  WriteRegStr HKCU "Software\Classes\${KEY}\shell\Condense" "" "Mit Condense packen"
  WriteRegStr HKCU "Software\Classes\${KEY}\shell\Condense" "Icon" '"$INSTDIR\condense.exe"'
  WriteRegStr HKCU "Software\Classes\${KEY}\shell\Condense\command" "" '"$INSTDIR\condense.exe" "%V"'
!macroend
!macro NSIS_HOOK_POSTINSTALL
  !insertmacro CONDENSE_MENU "Directory"
  !insertmacro CONDENSE_MENU "Directory\Background"
!macroend
!macro NSIS_HOOK_POSTUNINSTALL
  DeleteRegKey HKCU "Software\Classes\Directory\shell\Condense"
  DeleteRegKey HKCU "Software\Classes\Directory\Background\shell\Condense"
!macroend
