@echo off
setlocal EnableExtensions DisableDelayedExpansion
title NeuroOS
cd /d "%~dp0"

if not exist "start.mjs" (
  echo.
  echo   Please unzip the whole folder first.
  echo   Right-click the zip file, choose "Extract All", then start NeuroOS from the new folder.
  echo.
  pause
  exit /b 1
)

rem ---- Node.js runs the app. It is needed. ----
call :findnode
if not defined NODE (
  echo.
  echo   NeuroOS needs Node.js. It is free and takes about a minute.
  echo.
  call :install "OpenJS.NodeJS.LTS" "Node.js" "https://nodejs.org"
  call :findnode
)
if not defined NODE (
  echo.
  echo   Node.js was not found. Install it from https://nodejs.org, then start NeuroOS again.
  echo.
  pause
  exit /b 1
)

rem ---- Python reads files, searches, and makes music and pictures work. The app also opens without it. ----
call :findpython
if not defined PY if not exist "database\no-python.txt" (
  echo.
  echo   Python is needed to read your files and for search, music and pictures. It is also free.
  echo.
  call :install "Python.Python.3.13" "Python" "https://www.python.org/downloads/"
  call :findpython
)
if not defined PY if not exist "database" mkdir "database"
if not defined PY echo Delete this file to be asked about Python again.> "database\no-python.txt"

"%NODE%" "start.mjs" %*
if errorlevel 1 (
  echo.
  echo   NeuroOS stopped because of the problem shown above.
  pause
)
exit /b


:findnode
set "NODE="
for %%P in ("%ProgramFiles%\nodejs\node.exe" "%LOCALAPPDATA%\Programs\nodejs\node.exe") do if exist "%%~P" set "NODE=%%~P"
if not defined NODE for /f "delims=" %%P in ('where node.exe 2^>nul') do if not defined NODE set "NODE=%%P"
if not defined NODE goto :eof
"%NODE%" -e "process.exit(Number(process.versions.node.split('.')[0])>=18?0:1)" >nul 2>nul
if errorlevel 1 set "NODE="
goto :eof

:findpython
set "PY="
for /d %%D in ("%LOCALAPPDATA%\Programs\Python\Python3*" "%ProgramFiles%\Python3*") do if exist "%%~D\python.exe" set "PY=%%~D\python.exe"
if defined PY goto :eof
py -3 -c "import sys;sys.exit(sys.version_info<(3,9))" >nul 2>nul
if not errorlevel 1 set "PY=py"
if defined PY goto :eof
python -c "import sys;sys.exit(sys.version_info<(3,9))" >nul 2>nul
if not errorlevel 1 set "PY=python"
goto :eof

:install
where winget >nul 2>nul
if errorlevel 1 (
  echo   Opening the download page. Install %~2, then start NeuroOS again.
  start "" "%~3"
  pause
  goto :eof
)
choice /c YN /m "  Install %~2 now from Microsoft's app installer"
if errorlevel 2 goto :eof
winget install --id %~1 -e --source winget --accept-source-agreements --accept-package-agreements
goto :eof
