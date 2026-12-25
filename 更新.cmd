@echo off
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0check-channel.ps1" -Update & echo. & pause & exit /b
