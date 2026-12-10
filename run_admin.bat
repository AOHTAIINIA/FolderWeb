@echo off
rem Запуск от имени администратора: видно открытые файлы процессов с повышенными правами
setlocal
set "FW_SCRIPT=%~dp0app\main.py"
set "FW_PY=python"
where pythonw >nul 2>nul
if %errorlevel%==0 set "FW_PY=pythonw"
powershell -NoProfile -NonInteractive -Command "Start-Process -Verb RunAs -FilePath $env:FW_PY -ArgumentList ('\"' + $env:FW_SCRIPT + '\" --auto-exit')"
