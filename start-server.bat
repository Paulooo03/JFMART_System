@echo off
rem Starts the server. The execution policy is bypassed for this one script run only.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\start-server.ps1"
pause
