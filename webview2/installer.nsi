Unicode true
RequestExecutionLevel user
SetCompressor /SOLID lzma

!include "MUI2.nsh"
!include "x64.nsh"

!define PRODUCT "JotLite"
!define APP_ID "JotLite-WebView2"
!define UNINSTALL_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\${APP_ID}"
!define WEBVIEW2_KEY "Software\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}"

Name "${PRODUCT}"
OutFile "${SETUP_PATH}"
InstallDir "$LOCALAPPDATA\Programs\${PRODUCT}"
InstallDirRegKey HKCU "${UNINSTALL_KEY}" "InstallLocation"
VIProductVersion "${APP_VERSION}.0"
VIAddVersionKey /LANG=2052 "ProductName" "${PRODUCT}"
VIAddVersionKey /LANG=2052 "FileDescription" "${PRODUCT} 安装程序"
VIAddVersionKey /LANG=2052 "FileVersion" "${APP_VERSION}"
VIAddVersionKey /LANG=2052 "ProductVersion" "${APP_VERSION}"

!define MUI_ABORTWARNING
!define MUI_ICON "${SETUP_ICON}"
!define MUI_UNICON "${APP_ICON}"
!define MUI_FINISHPAGE_RUN "$INSTDIR\JotLite.exe"
!define MUI_FINISHPAGE_RUN_TEXT "启动 JotLite"
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "SimpChinese"

Var previousInstallDir

!macro RequireClosed
  System::Call 'kernel32::OpenMutexW(i 0x00100000, i 0, w "Local\JotLite.WebView2") p.r0'
  ${If} $0 != 0
    System::Call 'kernel32::CloseHandle(p r0)'
    MessageBox MB_OK|MB_ICONEXCLAMATION "请关闭 JotLite 后重试。" /SD IDOK
    SetErrorLevel 1
    Abort
  ${EndIf}
!macroend

Function .onInit
  ${IfNot} ${RunningX64}
    MessageBox MB_OK|MB_ICONSTOP "此版本需要 64 位 Windows。" /SD IDOK
    SetErrorLevel 1
    Abort
  ${EndIf}
  !insertmacro RequireClosed
  SetRegView 64
  ReadRegStr $previousInstallDir HKCU "${UNINSTALL_KEY}" "InstallLocation"
FunctionEnd

Function un.onInit
  !insertmacro RequireClosed
FunctionEnd

Function DetectWebView2
  SetRegView 32
  ReadRegStr $0 HKLM "${WEBVIEW2_KEY}" "pv"
  ${If} $0 == ""
  ${OrIf} $0 == "0.0.0.0"
    ReadRegStr $0 HKCU "${WEBVIEW2_KEY}" "pv"
  ${EndIf}
FunctionEnd

Section "JotLite"
  Call DetectWebView2
  ${If} $0 == ""
  ${OrIf} $0 == "0.0.0.0"
    DetailPrint "正在安装 Microsoft Edge WebView2 Runtime…"
    InitPluginsDir
    SetOutPath "$PLUGINSDIR"
    File "/oname=MicrosoftEdgeWebview2Setup.exe" "${WEBVIEW2_SETUP}"
    ExecWait '"$PLUGINSDIR\MicrosoftEdgeWebview2Setup.exe" /silent /install' $1
    Call DetectWebView2
    ${If} $0 == ""
    ${OrIf} $0 == "0.0.0.0"
      MessageBox MB_OK|MB_ICONSTOP "WebView2 Runtime 安装尚未完成。请检查网络连接后重试。错误码：$1" /SD IDOK
      SetErrorLevel 1
      Abort
    ${EndIf}
  ${EndIf}

  SetRegView 64
  ClearErrors
  SetOutPath "$INSTDIR"
  File /r "${APP_BUNDLE}\*"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  ${If} ${Errors}
    MessageBox MB_OK|MB_ICONSTOP "无法写入所选目录，请选择其他安装目录。" /SD IDOK
    SetErrorLevel 1
    Abort
  ${EndIf}

  ${If} $previousInstallDir != ""
    GetFullPathName $0 "$previousInstallDir"
    GetFullPathName $1 "$INSTDIR"
    ${If} $0 != $1
    ${AndIf} ${FileExists} "$previousInstallDir\Uninstall.exe"
      DetailPrint "正在移除旧目录中的程序文件…"
      ClearErrors
      ExecWait '"$previousInstallDir\Uninstall.exe" /S _?=$previousInstallDir' $0
      ${If} ${Errors}
      ${OrIf} $0 != 0
        MessageBox MB_OK|MB_ICONSTOP "无法清理旧目录中的程序文件。请先卸载旧版本，再重试安装。" /SD IDOK
        SetErrorLevel 1
        Abort
      ${EndIf}
      Delete "$previousInstallDir\Uninstall.exe"
      RMDir "$previousInstallDir"
    ${EndIf}
  ${EndIf}
  ClearErrors
  CreateShortcut "$SMPROGRAMS\${PRODUCT}.lnk" "$INSTDIR\JotLite.exe"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayName" "${PRODUCT}"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayVersion" "${APP_VERSION}"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayIcon" "$INSTDIR\JotLite.exe"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegDWORD HKCU "${UNINSTALL_KEY}" "NoModify" 1
  WriteRegDWORD HKCU "${UNINSTALL_KEY}" "NoRepair" 1
  ${If} ${Errors}
    MessageBox MB_OK|MB_ICONSTOP "安装文件或快捷方式写入失败，请重试。" /SD IDOK
    SetErrorLevel 1
    Abort
  ${EndIf}

  ${If} $previousInstallDir != ""
    GetFullPathName $0 "$previousInstallDir"
    GetFullPathName $1 "$INSTDIR"
    ${If} $0 == $1
      Delete "$INSTDIR\JotLite-WebView2.exe"
      Delete "$INSTDIR\JotLite-WebView2.exe.config"
    ${EndIf}
    Delete "$SMPROGRAMS\JotLite WebView2.lnk"
  ${EndIf}
SectionEnd

Section "Uninstall"
  SetRegView 64
  SetOutPath "$TEMP"
  !include "${UNINSTALL_FILES}"
  Delete "$INSTDIR\Uninstall.exe"
  RMDir "$INSTDIR"
  Delete "$SMPROGRAMS\${PRODUCT}.lnk"
  DeleteRegKey HKCU "${UNINSTALL_KEY}"
SectionEnd
