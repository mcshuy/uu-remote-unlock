@echo off
chcp 65001 >nul
setlocal
set "HERE=%~dp0"
rem Alternative route for a rooted emulator/device running frida-server on its port 27042.
rem The physical-tablet release uses start_tablet.bat and the Gadget-instrumented APK.
set "HOST=127.0.0.1:27042"
if not "%~1"=="" set "HOST=%~1"
if not defined LOCALAPPDATA set "LOCALAPPDATA=%TEMP%"
set "LOG=%LOCALAPPDATA%\uu_unlock_android.jsonl"
if defined UU_PYTHON (set "PY=%UU_PYTHON%") else (set "PY=python")
"%PY%" -c "import frida" >nul 2>nul
if errorlevel 1 (
  echo [setup] Installing frida into %PY% ...
  "%PY%" -m pip install -r "%HERE%requirements.txt"
  if errorlevel 1 (
    echo [error] Could not install frida. Install Python 3.9+ or set UU_PYTHON to its python.exe.
    pause
    exit /b 1
  )
)
if "%~2"=="" (
  "%PY%" -X utf8 "%HERE%uu_unlock_android.py" --host "%HOST%" --log "%LOG%"
) else (
  "%PY%" -X utf8 "%HERE%uu_unlock_android.py" --host "%HOST%" --log "%LOG%" --pid %2
)
set "RC=%ERRORLEVEL%"
if not "%RC%"=="0" (
  echo.
  echo [exit %RC%] Check that frida-server is running and adb forward tcp:27042 tcp:27042 is active.
  echo             Usage: start_android.bat [HOST:PORT] [PID]
  pause
)
exit /b %RC%
