@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo.
echo   流浪地球 · 宇宙场景 / Three.js
echo   ------------------------------------------
echo   本地服务: http://127.0.0.1:8199/
echo   关闭窗口即停止服务
echo.
start "" "http://127.0.0.1:8199/"
python tools\serve.py 8199
pause
