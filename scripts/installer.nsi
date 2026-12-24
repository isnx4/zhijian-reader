; 纸间 · Windows per-user installer
; Built with NSIS 3.10 (Unicode). See scripts/build-installer.ps1.
Unicode true
!include "MUI2.nsh"

!ifndef VERSION
  !define VERSION "1.3.1"
!endif
!ifndef SOURCE
  !error "SOURCE must point to the assembled portable app folder"
!endif
!ifndef OUTFILE
  !error "OUTFILE must be defined"
!endif
!ifndef ICON
  !error "ICON must be defined"
!endif

!define APP_NAME "纸间"
!define APP_EXE "Zhijian.exe"
!define APP_PUBLISHER "纸间 · Between Pages"
!define UNINSTALL_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\Zhijian"

Name "${APP_NAME} ${VERSION}"
Caption "${APP_NAME} 安装程序"
BrandingText "${APP_NAME} · 只留书页"
OutFile "${OUTFILE}"
InstallDir "$LOCALAPPDATA\Programs\Zhijian"
InstallDirRegKey HKCU "Software\Zhijian" "InstallDir"
RequestExecutionLevel user
ShowInstDetails show
ShowUninstDetails show
SetCompressor /SOLID lzma

VIProductVersion "1.3.1.0"
VIAddVersionKey /LANG=2052 "ProductName" "${APP_NAME}"
VIAddVersionKey /LANG=2052 "ProductVersion" "${VERSION}"
VIAddVersionKey /LANG=2052 "FileDescription" "${APP_NAME} — 只留书页的 Windows 阅读器"
VIAddVersionKey /LANG=2052 "FileVersion" "${VERSION}"
VIAddVersionKey /LANG=2052 "CompanyName" "${APP_PUBLISHER}"
VIAddVersionKey /LANG=2052 "LegalCopyright" "纸间 · Between Pages"

!define MUI_ICON "${ICON}"
!define MUI_UNICON "${ICON}"
!define MUI_ABORTWARNING
!define MUI_WELCOMEPAGE_TITLE "把书页，留在最安静的地方"
!define MUI_WELCOMEPAGE_TEXT "纸间是一款只留书页的 Windows 阅读器。$\r$\n$\r$\n导入 EPUB、TXT、PDF 与喜欢的字体；在「只留书页」中，标题栏、边框和按钮会一起退场，书页铺满窗口，拖一拖窗口边缘，就能把页面改成任何你想要的大小。$\r$\n$\r$\n所有书籍、进度与笔记只保存在这台电脑上。"
!define MUI_DIRECTORYPAGE_TEXT_TOP "请选择纸间的安装位置。安装只需要几秒钟，不需要管理员权限。"
!define MUI_FINISHPAGE_TITLE "纸间已经准备好了"
!define MUI_FINISHPAGE_TEXT "一个人，一本书，一段安静的时间。$\r$\n$\r$\n点击「完成」启动纸间。第一次打开时，会为你放上三本原创示例书。"
!define MUI_FINISHPAGE_RUN "$INSTDIR\${APP_EXE}"
!define MUI_FINISHPAGE_RUN_TEXT "现在启动纸间"
!define MUI_FINISHPAGE_LINK "查看使用手册（安装目录中的 demo 文件夹）"
!define MUI_FINISHPAGE_LINK_LOCATION "$INSTDIR\demo\zhijian-manual.pdf"

!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH

!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES

!insertmacro MUI_LANGUAGE "SimpChinese"
!insertmacro MUI_LANGUAGE "English"

; Installing over a running copy (for example an older portable folder) can
; fail with "无法打开要写入的文件". Ask the running instance to close
; normally first, then wait a little for WebView2 files to be released.
Function CloseRunningApp
  DetailPrint "检查并关闭正在运行的纸间…"
  ExecWait '"$SYSDIR\taskkill.exe" /IM ${APP_EXE}' $R0
  StrCmp $R0 "0" 0 close_done
  Sleep 1200
  ExecWait '"$SYSDIR\taskkill.exe" /IM ${APP_EXE} /F' $R0
  Sleep 800
close_done:
FunctionEnd

Function WaitForWebViewFiles
  IfFileExists "$INSTDIR\Microsoft.Web.WebView2.Core.dll" 0 wait_done
  StrCpy $R0 0
  wait_loop:
    ClearErrors
    FileOpen $R1 "$INSTDIR\Microsoft.Web.WebView2.Core.dll" a
    IfErrors 0 wait_ok
    IntOp $R0 $R0 + 1
    IntCmp $R0 24 wait_done 0 0
    Sleep 250
    Goto wait_loop
  wait_ok:
    FileClose $R1
  wait_done:
FunctionEnd

Function un.CloseRunningApp
  DetailPrint "检查并关闭正在运行的纸间…"
  ExecWait '"$SYSDIR\taskkill.exe" /IM ${APP_EXE}' $R0
  StrCmp $R0 "0" 0 un_close_done
  Sleep 1200
  ExecWait '"$SYSDIR\taskkill.exe" /IM ${APP_EXE} /F' $R0
  Sleep 800
un_close_done:
FunctionEnd

Function un.WaitForWebViewFiles
  IfFileExists "$INSTDIR\Microsoft.Web.WebView2.Core.dll" 0 un_wait_done
  StrCpy $R0 0
  un_wait_loop:
    ClearErrors
    FileOpen $R1 "$INSTDIR\Microsoft.Web.WebView2.Core.dll" a
    IfErrors 0 un_wait_ok
    IntOp $R0 $R0 + 1
    IntCmp $R0 24 un_wait_done 0 0
    Sleep 250
    Goto un_wait_loop
  un_wait_ok:
    FileClose $R1
  un_wait_done:
FunctionEnd

; If a locked/read-only file or folder still prevents writing after the
; auto-close attempt, explain the likely cause instead of letting NSIS throw a
; bare "无法打开要写入的文件" dialog with only Abort/Retry/Ignore.
Function CheckTargetWritable
  CreateDirectory "$INSTDIR"
  ClearErrors
  FileOpen $R1 "$INSTDIR\.zhijian-write-test.tmp" w
  IfErrors check_fail
  FileClose $R1
  Delete "$INSTDIR\.zhijian-write-test.tmp"
  IfFileExists "$INSTDIR\Microsoft.Web.WebView2.Core.dll" 0 check_ok
  ClearErrors
  FileOpen $R1 "$INSTDIR\Microsoft.Web.WebView2.Core.dll" a
  IfErrors check_fail
  FileClose $R1
  Goto check_ok
  check_fail:
    IfSilent check_abort
    MessageBox MB_OKCANCEL|MB_ICONEXCLAMATION "无法写入安装目录中的文件：$\r$\n$INSTDIR\Microsoft.Web.WebView2.Core.dll$\r$\n$\r$\n请先完全退出正在运行的「纸间」（包括旧便携文件夹里的程序），$\r$\n或点击「取消」返回上一步、换一个全新的安装文件夹（例如 D:\Apps\Zhijian），$\r$\n然后再点「重试」。$\r$\n$\r$\n如果仍不行，请重启电脑后重试，或直接解压便携版 ZIP 使用。" IDOK check_ok
  check_abort:
    Abort
  check_ok:
FunctionEnd

Section "纸间" SecMain
  SectionIn RO
  Call CloseRunningApp
  Call WaitForWebViewFiles
  Call CheckTargetWritable
  SetOutPath "$INSTDIR"
  File /r /x data "${SOURCE}\*.*"
  WriteUninstaller "$INSTDIR\uninstall.exe"

  WriteRegStr HKCU "Software\Zhijian" "InstallDir" "$INSTDIR"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayName" "${APP_NAME}"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "Publisher" "${APP_PUBLISHER}"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayIcon" "$INSTDIR\icon.ico"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "UninstallString" '"$INSTDIR\uninstall.exe"'
  WriteRegStr HKCU "${UNINSTALL_KEY}" "QuietUninstallString" '"$INSTDIR\uninstall.exe" /S'
  WriteRegDWORD HKCU "${UNINSTALL_KEY}" "NoModify" 1
  WriteRegDWORD HKCU "${UNINSTALL_KEY}" "NoRepair" 1
  WriteRegDWORD HKCU "${UNINSTALL_KEY}" "EstimatedSize" 25000

  CreateShortcut "$SMPROGRAMS\纸间.lnk" "$INSTDIR\${APP_EXE}" "" "$INSTDIR\icon.ico" 0
  CreateShortcut "$SMPROGRAMS\纸间使用手册.lnk" "$INSTDIR\demo\zhijian-manual.pdf"
  CreateShortcut "$SMPROGRAMS\卸载纸间.lnk" "$INSTDIR\uninstall.exe"
  CreateShortcut "$DESKTOP\纸间.lnk" "$INSTDIR\${APP_EXE}" "" "$INSTDIR\icon.ico" 0
SectionEnd

Section "Uninstall"
  Call un.CloseRunningApp
  Call un.WaitForWebViewFiles
  Delete "$DESKTOP\纸间.lnk"
  Delete "$SMPROGRAMS\纸间.lnk"
  Delete "$SMPROGRAMS\纸间使用手册.lnk"
  Delete "$SMPROGRAMS\卸载纸间.lnk"
  RMDir /r "$SMPROGRAMS\纸间"
  RMDir /r "$INSTDIR"
  DeleteRegKey HKCU "${UNINSTALL_KEY}"
  DeleteRegKey HKCU "Software\Zhijian"

  IfSilent no_data_prompt
  MessageBox MB_YESNO|MB_ICONQUESTION "是否同时删除你的书架、阅读进度、书签与摘录？$\r$\n$\r$\n选择「否」会保留这些数据，重新安装后仍然可以使用。$\r$\n数据位置：$APPDATA\ZhijianReader" IDNO no_data_prompt
  RMDir /r "$APPDATA\ZhijianReader"
no_data_prompt:
SectionEnd
