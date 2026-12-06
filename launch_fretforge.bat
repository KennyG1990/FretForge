@echo off
setlocal
set "FF_ROOT=%~dp0"
set "FF_PY=%FF_ROOT%.venv_gpu\Scripts\python.exe"
if not exist "%FF_PY%" set "FF_PY=%FF_ROOT%.venv\Scripts\python.exe"
if exist "%FF_PY%" (
  netstat -ano | findstr ":4174 " >nul
  if errorlevel 1 (
    echo Starting FretForge Local AI 6-Stem Studio ^(htdemucs_6s + YourMT3+ GPU^) on http://127.0.0.1:4174 ...
    start "" /b "%FF_PY%" "%FF_ROOT%scripts\ai_studio_server.py" --port 4174
  )
)
cd /d "%FF_ROOT%apps\web"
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
