@echo off
setlocal
cd /d "%~dp0"

if not exist ".env" if exist ".env.example" (
  copy ".env.example" ".env" >nul
  if errorlevel 1 goto :failed
  echo Created .env from .env.example. You can configure LLM/TTS in Web UI Settings.
)

if not defined APP_PORT if exist ".env" (
  for /f "usebackq tokens=1,* delims==" %%A in (".env") do (
    if "%%A"=="APP_PORT" if not "%%~B"=="" set "APP_PORT=%%~B"
  )
)
if not defined APP_PORT set "APP_PORT=8080"

echo Starting English Annotated Reading System...
docker compose up -d
if errorlevel 1 goto :failed

echo Waiting for http://localhost:%APP_PORT%/api/health ...
powershell.exe -NoProfile -Command ^
  "for ($i=0; $i -lt 30; $i++) { try { $r = Invoke-RestMethod -Uri http://127.0.0.1:$env:APP_PORT/api/health -TimeoutSec 2 -ErrorAction Stop; if ($r.status -eq 'ok' -and $r.database -eq 'connected') { exit 0 } } catch {}; Start-Sleep -Seconds 2 }; exit 1"
if errorlevel 1 (
  echo The application or database did not become ready.
  docker compose ps -a
  docker compose logs --tail=20 app
  goto :failed
)

rem An already-running container does not repeat its FastAPI startup event.
powershell.exe -NoProfile -Command "try { Invoke-RestMethod -Method Post -Uri http://127.0.0.1:$env:APP_PORT/api/catalog/startup -TimeoutSec 5 -ErrorAction Stop | Out-Null } catch { Write-Warning 'Could not start book check. Use the library sync button.' }"
echo Ready at http://localhost:%APP_PORT%
if /i "%~1"=="--no-open" exit /b 0
start "" "http://localhost:%APP_PORT%"
pause
exit /b 0

:failed
echo Startup failed. Check the messages above.
if /i not "%~1"=="--no-open" pause
exit /b 1
