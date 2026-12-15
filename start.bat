@echo off
setlocal enabledelayedexpansion
cd /d "%~dp0"

if not exist ".env" (
  if exist ".env.example" (
    copy ".env.example" ".env" >nul
    echo Created .env from .env.example (you can configure LLM/TTS directly in the Web UI Settings).
  )
)

set "APP_PORT=8080"
if exist ".env" (
  for /f "usebackq tokens=1,* delims==" %%A in (".env") do (
    if "%%A"=="APP_PORT" if not "%%B"=="" set "APP_PORT=%%B"
  )
)

echo Starting English Annotated Reading System...
docker compose up -d

echo Waiting for http://localhost:%APP_PORT%/api/health ...
powershell -NoProfile -Command "for ($i=0; $i -lt 30; $i++) { try { $r = Invoke-WebRequest -UseBasicParsing 'http://127.0.0.1:%APP_PORT%/api/health' -TimeoutSec 2; if ($r.StatusCode -eq 200) { exit 0 } } catch {}; Start-Sleep -Seconds 2 }"

start "" "http://localhost:%APP_PORT%"
echo Ready at http://localhost:%APP_PORT%
pause
