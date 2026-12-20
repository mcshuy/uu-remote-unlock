@echo off
chcp 65001 >nul
setlocal
set "HERE=%~dp0"
rem Physical tablet route: Android Gadget APK is already running and logged in.
rem Optional first argument: adb serial. Otherwise use ANDROID_SERIAL or adb's default device.
set "TARGET=%~1"
if not defined TARGET set "TARGET=%ANDROID_SERIAL%"
set "SEL="
if defined TARGET set "SEL=-s %TARGET%"
set "ADB=adb"
where adb >nul 2>nul
if not errorlevel 1 goto adb_ready
if exist "%ANDROID_HOME%\platform-tools\adb.exe" set "ADB=%ANDROID_HOME%\platform-tools\adb.exe"
if exist "%ANDROID_SDK_ROOT%\platform-tools\adb.exe" set "ADB=%ANDROID_SDK_ROOT%\platform-tools\adb.exe"
if exist "%LOCALAPPDATA%\Android\Sdk\platform-tools\adb.exe" set "ADB=%LOCALAPPDATA%\Android\Sdk\platform-tools\adb.exe"
if exist "C:\Android\Sdk\platform-tools\adb.exe" set "ADB=C:\Android\Sdk\platform-tools\adb.exe"
:adb_ready
if not defined LOCALAPPDATA set "LOCALAPPDATA=%TEMP%"
set "LOG=%LOCALAPPDATA%\uu_unlock_android_tablet.jsonl"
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
set "APPPID="
for /f "usebackq delims=" %%i in (`"%ADB%" %SEL% shell pidof com.netease.uuremote`) do set "APPPID=%%i"
if not defined APPPID (
  echo.
  echo [error] Cannot find the running UU Remote main process.
  echo         Open the Gadget-instrumented APK on the tablet and wait for it to finish loading.
  echo         If several devices are connected, pass the serial: start_tablet.bat YOUR_SERIAL
  echo         Also check: adb devices
  pause
  exit /b 2
)
"%ADB%" %SEL% forward tcp:27043 tcp:27042
if errorlevel 1 (
  echo [error] adb forward failed. Check USB debugging authorization and the selected device.
  pause
  exit /b 2
)
"%PY%" -X utf8 "%HERE%uu_unlock_android.py" --host 127.0.0.1:27043 --pid %APPPID% --log "%LOG%"
set "RC=%ERRORLEVEL%"
if not "%RC%"=="0" (
  echo.
  echo [exit %RC%] Inspect "%LOG%" and check Gadget startup with: adb logcat -d ^| findstr Frida
  pause
)
exit /b %RC%
