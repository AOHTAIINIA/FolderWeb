@echo off
rem Сборка FolderWeb.exe с нативным окном WebView2
rem Зависимости: python -m pip install -r requirements.txt pyinstaller
set "ROOT=%~dp0.."
cd /d "%ROOT%"
python "%ROOT%\build\make_icon.py"
python -m PyInstaller --noconfirm --clean --onefile --windowed --name FolderWeb ^
  --icon "%ROOT%\build\icon.ico" --version-file "%ROOT%\build\version_info.txt" ^
  --add-data "%ROOT%\app\static;static" --add-data "%ROOT%\build\icon.ico;." ^
  --collect-data webview --collect-binaries clr_loader ^
  --hidden-import webview.platforms.edgechromium --hidden-import webview.platforms.winforms --hidden-import clr ^
  --paths "%ROOT%\app" ^
  --distpath "%ROOT%\dist" --workpath "%ROOT%\build\work" --specpath "%ROOT%\build\work" ^
  "%ROOT%\app\main.py"
