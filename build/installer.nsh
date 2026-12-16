; Страница с выбором ярлыков для установщика Axion (электрон-билдер подключает этот файл сам).
; Ярлыки по умолчанию отключены в electron-builder.json5 (createDesktopShortcut / createStartMenuShortcut: false),
; их создаёт этот скрипт по галочкам. Выбор запоминается: при тихом автообновлении ярлыки возвращаются как были.

!macro customPageAfterChangeDir
  Var /GLOBAL axShortDesktop
  Var /GLOBAL axShortStart
  Var /GLOBAL axChkDesktop
  Var /GLOBAL axChkStart

  Function axShortcutsCreate
    !insertmacro MUI_HEADER_TEXT "Ярлыки" "Где создать ярлыки Axion?"
    nsDialogs::Create 1018
    Pop $0
    ${If} $0 == error
      Abort
    ${EndIf}

    ReadRegDWORD $1 HKCU "Software\${PRODUCT_NAME}" "ShortcutDesktop"
    ${If} ${Errors}
      StrCpy $1 1
    ${EndIf}
    ReadRegDWORD $2 HKCU "Software\${PRODUCT_NAME}" "ShortcutStart"
    ${If} ${Errors}
      StrCpy $2 1
    ${EndIf}

    ${NSD_CreateCheckBox} 0 10u 100% 12u "Ярлык на рабочем столе"
    Pop $axChkDesktop
    ${If} $1 == 1
      ${NSD_Check} $axChkDesktop
    ${EndIf}

    ${NSD_CreateCheckBox} 0 28u 100% 12u "Ярлык в меню «Пуск»"
    Pop $axChkStart
    ${If} $2 == 1
      ${NSD_Check} $axChkStart
    ${EndIf}

    nsDialogs::Show
  FunctionEnd

  Function axShortcutsLeave
    ${NSD_GetState} $axChkDesktop $axShortDesktop
    ${NSD_GetState} $axChkStart $axShortStart
    WriteRegDWORD HKCU "Software\${PRODUCT_NAME}" "ShortcutDesktop" $axShortDesktop
    WriteRegDWORD HKCU "Software\${PRODUCT_NAME}" "ShortcutStart" $axShortStart
  FunctionEnd

  Page custom axShortcutsCreate axShortcutsLeave
!macroend

!macro customInstall
  ; тихая установка (автообновление): страницы не было, берём сохранённый выбор, по умолчанию оба ярлыка
  ${If} ${Silent}
    ReadRegDWORD $axShortDesktop HKCU "Software\${PRODUCT_NAME}" "ShortcutDesktop"
    ${If} ${Errors}
      StrCpy $axShortDesktop 1
    ${EndIf}
    ReadRegDWORD $axShortStart HKCU "Software\${PRODUCT_NAME}" "ShortcutStart"
    ${If} ${Errors}
      StrCpy $axShortStart 1
    ${EndIf}
  ${EndIf}

  ${If} $axShortDesktop == 1
    CreateShortCut "$DESKTOP\${PRODUCT_NAME}.lnk" "$INSTDIR\${APP_EXECUTABLE_FILENAME}" "" "$INSTDIR\${APP_EXECUTABLE_FILENAME}" 0
  ${EndIf}
  ${If} $axShortStart == 1
    CreateShortCut "$SMPROGRAMS\${PRODUCT_NAME}.lnk" "$INSTDIR\${APP_EXECUTABLE_FILENAME}" "" "$INSTDIR\${APP_EXECUTABLE_FILENAME}" 0
  ${EndIf}
!macroend

!macro customUnInstall
  Delete "$DESKTOP\${PRODUCT_NAME}.lnk"
  Delete "$SMPROGRAMS\${PRODUCT_NAME}.lnk"
!macroend
