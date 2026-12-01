@echo off
setlocal
cd /d "%~dp0"
set PY=
where py >nul 2>nul && set PY=py
if not defined PY where python >nul 2>nul && set PY=python
if not defined PY (
  echo Python was not found. Install it from python.org, tick "Add Python to PATH", then try again.
  pause
  exit /b 1
)
start "TuitionOS local server" /D "%~dp0" %PY% -m http.server 8000 --bind 127.0.0.1
timeout /t 2 /nobreak >nul
start "" http://127.0.0.1:8000/
echo TuitionOS is opening in your browser.
echo Keep the TuitionOS local server window open while you use the app.
echo Close that server window to stop the app.
endlocal
