@echo off
setlocal
cd /d "%~dp0apps\web"
if not exist "node_modules\vite\bin\vite.js" (
  echo Installing FretForge web dependencies...
  call npm install --no-audit --no-fund
  if errorlevel 1 exit /b 1
)
if not exist "dist\index.html" (
  echo Building FretForge production bundle...
  call npm run build
  if errorlevel 1 exit /b 1
)
echo Starting FretForge offline preview server on http://127.0.0.1:4173 ...
start "" /b cmd /c "timeout /t 1 /nobreak >nul && start http://127.0.0.1:4173"
node node_modules\vite\bin\vite.js preview --host 127.0.0.1 --port 4173 --strictPort
