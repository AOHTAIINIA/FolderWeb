@echo off
rem Сборка FolderWeb.exe (нужен: python -m pip install pyinstaller)
set "ROOT=%~dp0.."
cd /d "%ROOT%"
python "%ROOT%\build\make_icon.py"
python -m PyInstaller --noconfirm --clean --onefile --windowed --name FolderWeb ^
  --icon "%ROOT%\build\icon.ico" --version-file "%ROOT%\build\version_info.txt" ^
  --add-data "%ROOT%\app\static;static" --paths "%ROOT%\app" ^
  --distpath "%ROOT%\dist" --workpath "%ROOT%\build\work" --specpath "%ROOT%\build\work" ^
  "%ROOT%\app\main.py"
