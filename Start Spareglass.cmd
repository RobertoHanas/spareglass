@echo off
rem Double-click on Windows. Starts Spareglass in a minimised window, then
rem prints the links to open on your phones and TV. It keeps running until you
rem close that window or sign out; "npm run install-agent" starts it at login.
setlocal
cd /d "%~dp0"
if not exist "data" mkdir "data"
start "Spareglass" /min cmd /c "node server.js >> data\spareglass.log 2>&1"
timeout /t 2 /nobreak >nul
node server.js --urls
echo.
echo Logs: data\spareglass.log
pause
