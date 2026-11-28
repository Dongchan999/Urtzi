@echo off
setlocal
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0tests\windows-smoke.ps1"
set "testStatus=%errorlevel%"
if "%testStatus%"=="0" (echo PASS) else (echo FAIL - exit code %testStatus%)
if /i not "%~1"=="--no-pause" pause
exit /b %testStatus%
