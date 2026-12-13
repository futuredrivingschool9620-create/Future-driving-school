!macro customHeader
  !ifndef BUILD_UNINSTALLER
    ; Preserve this installation's private server settings before the old uninstaller runs.
    Section "-Preserve server settings"
      ReadRegStr $0 SHELL_CONTEXT "${INSTALL_REGISTRY_KEY}" "InstallLocation"
      ${If} $0 != ""
      ${AndIf} ${FileExists} "$0\resources\server\.env"
        InitPluginsDir
        ClearErrors
        CopyFiles /SILENT "$0\resources\server\.env" "$PLUGINSDIR\"
        IfErrors 0 +2
        Abort "Could not preserve the existing server settings. Update cancelled."
      ${EndIf}
      ${If} $0 != ""
      ${AndIf} ${FileExists} "$0\resources\server\uploads\*.*"
        InitPluginsDir
        ClearErrors
        CopyFiles /SILENT "$0\resources\server\uploads" "$PLUGINSDIR"
        IfErrors 0 +2
        Abort "Could not preserve the reference PDFs. Update cancelled."
      ${EndIf}
    SectionEnd
  !endif
!macroend

!macro customInstall
  ${If} ${FileExists} "$PLUGINSDIR\.env"
    CreateDirectory "$INSTDIR\resources\server"
    ClearErrors
    CopyFiles /SILENT "$PLUGINSDIR\.env" "$INSTDIR\resources\server\"
    IfErrors 0 +2
    Abort "Could not restore the server settings."
  ${EndIf}
  ${If} ${FileExists} "$PLUGINSDIR\uploads\*.*"
    CreateDirectory "$INSTDIR\resources\server"
    ClearErrors
    CopyFiles /SILENT "$PLUGINSDIR\uploads" "$INSTDIR\resources\server"
    IfErrors 0 +2
    Abort "Could not restore the reference PDFs."
  ${EndIf}
!macroend
