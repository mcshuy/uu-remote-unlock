@echo off
chcp 65001 >nul
setlocal
title UU Remote Universal Entitlement Hook

rem Optional override: set UU_PYTHON to a Python interpreter that has frida installed,
rem or put its full path in python.local.txt next to this script (ignored by git).
if defined UU_PYTHON (set "PY=%UU_PYTHON%") else (set "PY=python")
if not defined UU_PYTHON if exist "%~dp0python.local.txt" set /p "PY="<"%~dp0python.local.txt"

"%PY%" -c "import frida" >nul 2>nul
if errorlevel 1 (
    echo [setup] Installing frida into %PY% ...
    "%PY%" -m pip install -r "%~dp0requirements.txt"
    if errorlevel 1 (
        echo [error] Could not install dependencies. Install Python 3.9+ and run: pip install -r requirements.txt
        pause
        exit /b 1
    )
)

"%PY%" "%~dp0uu_unlock.py" %*
echo.
pause
