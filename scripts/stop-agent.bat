@echo off
setlocal EnableExtensions

echo Stopping Automated Job Application Agent services...

powershell -NoProfile -Command "$targets = @(@{Port=5679; Pattern='resume-server\.js'; Label='Resume Server'}, @{Port=5678; Pattern='n8n'; Label='n8n Server'}); foreach ($t in $targets) { $pids = @(Get-NetTCPConnection -LocalPort $t.Port -State Listen -ErrorAction SilentlyContinue | Select-Object -ExpandProperty OwningProcess -Unique); if (-not $pids -or $pids.Count -eq 0) { Write-Host ('[INFO] ' + $t.Label + ' (port ' + $t.Port + ') is not running.'); continue }; foreach ($p in $pids) { $proc = Get-CimInstance Win32_Process -Filter ('ProcessId=' + $p) -ErrorAction SilentlyContinue; if ($proc -and $proc.CommandLine -match $t.Pattern) { $ppid = $proc.ParentProcessId; Stop-Process -Id $p -Force -ErrorAction SilentlyContinue; Write-Host ('[STOPPED] ' + $t.Label + ' (PID ' + $p + ')'); if ($ppid) { $parent = Get-CimInstance Win32_Process -Filter ('ProcessId=' + $ppid) -ErrorAction SilentlyContinue; if ($parent -and $parent.Name -eq 'cmd.exe' -and ($parent.CommandLine -match $t.Pattern -or $parent.CommandLine -match 'n8n\.cmd')) { Stop-Process -Id $ppid -Force -ErrorAction SilentlyContinue; Write-Host ('[CLOSED] Terminal window for ' + $t.Label + ' (PID ' + $ppid + ')') } } } else { Write-Host ('[SKIPPED] Port ' + $t.Port + ' owned by PID ' + $p + ' (identity check failed for ' + $t.Label + ').') } } }"

endlocal
exit /b 0
