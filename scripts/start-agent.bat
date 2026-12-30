@echo off
setlocal EnableExtensions

for %%I in ("%~dp0..") do set "REPO_DIR=%%~fI"
set "SERVER_DIR=%REPO_DIR%\server"
set "ENV_FILE=%REPO_DIR%\.env"
if not exist "%ENV_FILE%" (
  if exist "%REPO_DIR%\agent-local.env" set "ENV_FILE=%REPO_DIR%\agent-local.env"
)

if exist "%ENV_FILE%" (
  for /f "usebackq eol=# tokens=1,* delims==" %%A in ("%ENV_FILE%") do (
    if not "%%~A"=="" set "%%~A=%%~B"
  )
)

if "%RESUME_ACCESS_TOKEN%"=="" (
  echo [ERROR] RESUME_ACCESS_TOKEN is not set. Copy .env.example to .env and configure your token.
  exit /b 1
)

if "%LIVE_RECRUITER_SEND_ENABLED%"=="" set "LIVE_RECRUITER_SEND_ENABLED=false"
if "%STAGE2_DISPATCH_ARMED%"=="" set "STAGE2_DISPATCH_ARMED=false"
if "%MAX_APPROVED_PER_EXECUTION%"=="" set "MAX_APPROVED_PER_EXECUTION=2"
if "%N8N_BLOCK_ENV_ACCESS_IN_NODE%"=="" set "N8N_BLOCK_ENV_ACCESS_IN_NODE=false"
if "%N8N_PORT%"=="" set "N8N_PORT=5678"
if "%N8N_HOST%"=="" set "N8N_HOST=localhost"
if "%WEBHOOK_URL%"=="" set "WEBHOOK_URL=http://localhost:5678/"
if "%RESUME_SERVER_PORT%"=="" set "RESUME_SERVER_PORT=5679"

netstat -ano | findstr /R /C:"127\.0\.0\.1:%RESUME_SERVER_PORT% .*LISTENING" >nul 2>&1
if errorlevel 1 (
  echo Starting Resume and Approval Server in a separate window...
  start "Job Agent - Resume Server" /D "%SERVER_DIR%" cmd /k "@echo off & title Job Agent - Resume Server & node resume-server.js"
) else (
  echo Resume Server on port %RESUME_SERVER_PORT% is already running. Skipping launch.
)

netstat -ano | findstr /R /C:"0\.0\.0\.0:%N8N_PORT% .*LISTENING" /C:"\[::\]:%N8N_PORT% .*LISTENING" >nul 2>&1
if errorlevel 1 (
  echo Starting n8n Server in a separate window...
  start "Job Agent - n8n Server" /D "%REPO_DIR%" cmd /k "@echo off & title Job Agent - n8n Server & n8n start"
) else (
  echo n8n on port %N8N_PORT% is already running. Skipping launch.
)

echo Checking service readiness...
powershell -NoProfile -Command "$urls = @('http://127.0.0.1:%RESUME_SERVER_PORT%/health', 'http://localhost:%N8N_PORT%/healthz'); $allOk = $true; foreach ($u in $urls) { $ok = $false; for ($i = 0; $i -lt 50; $i++) { try { $r = Invoke-WebRequest -UseBasicParsing -Uri $u -TimeoutSec 2; if ($r.StatusCode -eq 200) { Write-Host ('  [UP 200] ' + $u); $ok = $true; break } } catch {} ; Start-Sleep -Seconds 2 }; if (-not $ok) { Write-Host ('  [FAILED] ' + $u); $allOk = $false } }; if (-not $allOk) { exit 1 }"
if errorlevel 1 (
  echo [ERROR] One or more health endpoints did not return HTTP 200 in time.
  exit /b 1
)

echo Services are healthy. Opening http://localhost:%N8N_PORT% ...
start "" "http://localhost:%N8N_PORT%"

endlocal
exit /b 0
