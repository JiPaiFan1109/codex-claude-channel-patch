@echo off
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0check-channel.ps1" -Repair
echo.
pause
