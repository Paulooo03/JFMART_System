@echo off
rem One-time setup. The execution policy is bypassed for this one script run only.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\setup.ps1"
pause
