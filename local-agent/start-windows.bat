@echo off
setlocal
echo Starting Nice Local Developer Agent (Windows)...
where node >nul 2>nul
if errorlevel 1 (
  echo ERROR: Node.js 18+ is required. Install from https://nodejs.org
  pause
  exit /b 1
)
node "%~dp0server.mjs"
pause
