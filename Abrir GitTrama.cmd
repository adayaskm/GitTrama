@echo off
setlocal DisableDelayedExpansion
set "MARCO_ROOT=%~dp0"
set "MARCO_ELECTRON=%MARCO_ROOT%node_modules\electron\dist\electron.exe"
if not exist "%MARCO_ELECTRON%" goto missing_runtime
if not exist "%MARCO_ROOT%dist\main.cjs" goto missing_build
if /i "%~1"=="--check" goto checked
set "MARCO_LOG=%TEMP%\GitTrama-inicializacao.log"
start "" /wait /d "%MARCO_ROOT%." "%MARCO_ELECTRON%" "%MARCO_ROOT%." %* >"%MARCO_LOG%" 2>&1
if not errorlevel 1 exit /b 0
echo O GitTrama encerrou com erro. Consulte "%MARCO_LOG%".
pause
exit /b 1

:checked
echo GitTrama pronto em "%MARCO_ROOT%".
exit /b 0

:missing_runtime
echo O Electron nao foi encontrado em "%MARCO_ELECTRON%".
goto missing_files

:missing_build
echo O aplicativo compilado nao foi encontrado em "%MARCO_ROOT%dist\main.cjs".

:missing_files
echo Abra este arquivo a partir da pasta completa do GitTrama no Explorador.
echo Voce tambem pode extrair GitTrama-Windows-x64-0.2.0.zip e executar GitTrama.exe.
if /i "%~1"=="--check" exit /b 1
pause
exit /b 1
