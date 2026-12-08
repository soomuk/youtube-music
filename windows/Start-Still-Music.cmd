@echo off
setlocal DisableDelayedExpansion
pushd "%~dp0"
set "PYEXE="
set "PYARGS="

if exist ".venv\Scripts\python.exe" goto packages
py -3 -c "import sys; sys.exit(sys.version_info < (3, 11))" >nul 2>&1
if not errorlevel 1 goto use_launcher
if exist "%LOCALAPPDATA%\Programs\Python\Python312\python.exe" goto use_local_python
where python.exe >nul 2>&1
if not errorlevel 1 (
  python.exe -c "import sys; sys.exit(sys.version_info < (3, 11))" >nul 2>&1
  if not errorlevel 1 goto use_python_path
)
where winget.exe >nul 2>&1
if errorlevel 1 goto python_missing
choice /c YN /n /m "Python 3.11+ is needed. Install Python 3.12 with WinGet now? [Y/N] "
if errorlevel 2 goto python_missing
winget install --exact --id Python.Python.3.12 --source winget
if errorlevel 1 goto python_missing
py -3.12 -c "import sys" >nul 2>&1
if not errorlevel 1 goto use_specific_launcher
if exist "%LOCALAPPDATA%\Programs\Python\Python312\python.exe" goto use_local_python
echo Python was installed. Close this window and run this file again so Windows refreshes PATH.
goto failed

:use_launcher
set "PYEXE=py"
set "PYARGS=-3"
goto create_env

:use_specific_launcher
set "PYEXE=py"
set "PYARGS=-3.12"
goto create_env

:use_local_python
set "PYEXE=%LOCALAPPDATA%\Programs\Python\Python312\python.exe"
goto create_env

:use_python_path
set "PYEXE=python.exe"

:create_env
"%PYEXE%" %PYARGS% -m venv .venv
if errorlevel 1 goto failed

:packages
".venv\Scripts\python.exe" -c "import yt_dlp, imageio_ffmpeg, yt_dlp_ejs" >nul 2>&1
if not errorlevel 1 goto find_deno
choice /c YN /n /m "Install yt-dlp, EJS and FFmpeg in this folder's Python environment? [Y/N] "
if errorlevel 2 goto failed
".venv\Scripts\python.exe" -m pip install "yt-dlp[default]" imageio-ffmpeg
if errorlevel 1 goto failed

:find_deno
call :locate_deno
if defined DENOEXE goto start_server
where winget.exe >nul 2>&1
if errorlevel 1 goto no_deno
choice /c YN /n /m "Install Deno with WinGet for YouTube links? [Y/N] "
if errorlevel 2 goto no_deno
winget install --exact --id DenoLand.Deno --source winget
if errorlevel 1 goto no_deno
call :locate_deno
if not defined DENOEXE echo Close this window and run this file again if YouTube stays unavailable.
goto start_server

:locate_deno
set "DENOEXE="
for /f "delims=" %%I in ('where deno.exe 2^>nul') do if not defined DENOEXE set "DENOEXE=%%I"
if defined DENOEXE exit /b 0
if exist "%LOCALAPPDATA%\Microsoft\WinGet\Links\deno.exe" set "DENOEXE=%LOCALAPPDATA%\Microsoft\WinGet\Links\deno.exe"
if defined DENOEXE exit /b 0
if exist "%USERPROFILE%\.deno\bin\deno.exe" set "DENOEXE=%USERPROFILE%\.deno\bin\deno.exe"
if defined DENOEXE exit /b 0
for /d %%G in ("%LOCALAPPDATA%\Microsoft\WinGet\Packages\DenoLand.Deno_*") do if exist "%%~fG\deno.exe" set "DENOEXE=%%~fG\deno.exe"
exit /b 0

:no_deno
echo Deno is unavailable. The app can still convert files already on your device.

:start_server
if exist "app.py" goto start_desktop
set "LANFLAG="
choice /c YN /n /m "Allow phones and tablets on the same private network? [Y/N] "
if not errorlevel 2 set "LANFLAG=--lan"
if defined DENOEXE (
  ".venv\Scripts\python.exe" server.py %LANFLAG% --deno "%DENOEXE%"
) else (
  ".venv\Scripts\python.exe" server.py %LANFLAG%
)
if errorlevel 1 goto failed
popd
exit /b 0

:start_desktop
set "STILL_DENO=%DENOEXE%"
".venv\Scripts\python.exe" app.py
if errorlevel 1 goto failed
popd
exit /b 0

:python_missing
echo Install Python 3.11 or later from python.org or enable WinGet, then run this file again.

:failed
pause
popd
exit /b 1
