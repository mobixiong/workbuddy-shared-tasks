@echo off
setlocal EnableExtensions
REM One-click launcher for Windows: shares local WorkBuddy tasks across accounts.
set "HERE=%~dp0"
set "SCRIPT=%HERE%shared_tasks.mjs"

set "NODE_EXE="
where node >nul 2>nul
if %errorlevel%==0 (
  set "NODE_EXE=node"
) else (
  for /f "delims=" %%i in ('dir /b /ad "%USERPROFILE%\.workbuddy-ai\binaries\node\versions\*" 2^>nul ^| sort /r') do (
    if exist "%USERPROFILE%\.workbuddy-ai\binaries\node\versions\%%i\node.exe" (
      if not defined NODE_EXE set "NODE_EXE=%USERPROFILE%\.workbuddy-ai\binaries\node\versions\%%i\node.exe"
    )
  )
  for /f "delims=" %%i in ('dir /b /ad "%USERPROFILE%\.workbuddy\binaries\node\versions\*" 2^>nul ^| sort /r') do (
    if exist "%USERPROFILE%\.workbuddy\binaries\node\versions\%%i\node.exe" (
      if not defined NODE_EXE set "NODE_EXE=%USERPROFILE%\.workbuddy\binaries\node\versions\%%i\node.exe"
    )
  )
)

if not defined NODE_EXE (
  echo [ERROR] Node.js ^>= 22.5 not found. Please install Node.js 22+ or pass node path to shared_tasks.mjs.
  pause
  exit /b 1
)

if "%~1"=="" (
  "%NODE_EXE%" --disable-warning=ExperimentalWarning "%SCRIPT%" apply
) else (
  "%NODE_EXE%" --disable-warning=ExperimentalWarning "%SCRIPT%" %*
)
echo.
pause
