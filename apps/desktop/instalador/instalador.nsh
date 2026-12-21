; QAtlas: regla de firewall del navegador de pruebas y borrado opcional de los datos (ADR 051, D6 y D7).
; Lo incluye electron-builder (nsis.include) a través del archivo que arma scripts/construir-instalador.mjs,
; que define QATLAS_CHROME_RELATIVO: la ruta del chrome.exe verificado, relativa a la carpeta de instalación.
;
; - Regla: de entrada, bloquear, todos los perfiles y protocolos, solo para ese chrome.exe. Se crea en
;   customInit, que corre elevado y antes de copiar ningún archivo: si netsh falla, la instalación se cancela
;   sin dejar nada (falla cerrado). netsh se llama por ruta absoluta.
; - Desinstalar saca la regla, salvo en una actualización (el instalador nuevo ya creó la suya).
; - Los datos (%LOCALAPPDATA%\QAtlas de la cuenta que desinstala) se borran solo si la persona marca la
;   casilla, que viene sin marcar. En una desinstalación silenciosa (/S) nunca se borran.

!ifndef QATLAS_CHROME_RELATIVO
  !error "Falta QATLAS_CHROME_RELATIVO: el instalador se arma solo con scripts/construir-instalador.mjs"
!endif

!include MUI2.nsh
!include nsDialogs.nsh
!include LogicLib.nsh

!define QATLAS_REGLA "QAtlas - navegador de pruebas (entrada bloqueada)"

!macro qatlasSacarRegla
  nsExec::ExecToLog '"$SYSDIR\netsh.exe" advfirewall firewall delete rule name="${QATLAS_REGLA}"'
  Pop $0
!macroend

!macro customInit
  !insertmacro qatlasSacarRegla
  nsExec::ExecToLog '"$SYSDIR\netsh.exe" advfirewall firewall add rule name="${QATLAS_REGLA}" dir=in action=block program="$INSTDIR\${QATLAS_CHROME_RELATIVO}" enable=yes profile=any protocol=any'
  Pop $0
  ${If} $0 != 0
    MessageBox MB_ICONSTOP "No se pudo crear la regla del firewall de Windows que bloquea las conexiones entrantes al navegador de pruebas. La instalación se cancela y no se copió nada." /SD IDOK
    SetErrorLevel 2
    Quit
  ${EndIf}
!macroend

!ifdef BUILD_UNINSTALLER
  Var QatlasCasilla
  Var QatlasBorrarDatos

  Function un.qatlasPaginaDatos
    !insertmacro MUI_HEADER_TEXT "Datos de QAtlas" "Elegí si también se borran tus datos."
    nsDialogs::Create 1018
    Pop $0
    ${NSD_CreateLabel} 0 0 100% 40u "QAtlas guarda tus proyectos, evidencias y reportes cifrados en tu carpeta de datos. Si no marcás la casilla, quedan en el equipo y una instalación nueva los vuelve a abrir."
    Pop $0
    ${NSD_CreateCheckbox} 0 48u 100% 12u "Borrar también los datos de QAtlas de este usuario"
    Pop $QatlasCasilla
    ${NSD_CreateLabel} 0 68u 100% 40u "Atención: no se puede deshacer. Se borra la carpeta de datos de la cuenta con la que se desinstala. Los datos de otros usuarios del equipo no se tocan."
    Pop $0
    nsDialogs::Show
  FunctionEnd

  Function un.qatlasSalirDatos
    ${NSD_GetState} $QatlasCasilla $QatlasBorrarDatos
  FunctionEnd
!endif

!macro customUnWelcomePage
  !insertmacro MUI_UNPAGE_WELCOME
  UninstPage custom un.qatlasPaginaDatos un.qatlasSalirDatos
!macroend

!macro customUnInstall
  ${IfNot} ${isUpdated}
    !insertmacro qatlasSacarRegla
    ${If} $QatlasBorrarDatos == ${BST_CHECKED}
      SetShellVarContext current
      ${If} $LOCALAPPDATA != ""
      ${AndIf} ${FileExists} "$LOCALAPPDATA\QAtlas\*.*"
        RMDir /r "$LOCALAPPDATA\QAtlas"
      ${EndIf}
      SetShellVarContext all
    ${EndIf}
  ${EndIf}
!macroend
