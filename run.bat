@echo off
rem Паутина папок — запуск
cd /d "%~dp0"
where pythonw >nul 2>nul
if %errorlevel%==0 (
  start "" pythonw "%~dp0app\main.py" --auto-exit
) else (
  start "" python "%~dp0app\main.py" --auto-exit
)
