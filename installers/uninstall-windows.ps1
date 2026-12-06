schtasks /Delete /TN 'AutoClaudeAgent' /F 2>$null | Out-Null
Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -like '*autoclaude*run*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }
$base = Join-Path $env:LOCALAPPDATA 'AutoClaude'
foreach ($d in 'app', 'bin', 'extension') { $p = Join-Path $base $d; if (Test-Path $p) { Remove-Item -Recurse -Force $p } }
$userPath = [Environment]::GetEnvironmentVariable('Path', 'User')
[Environment]::SetEnvironmentVariable('Path', (($userPath -split ';' | Where-Object { $_ -and $_ -notlike '*AutoClaude*' }) -join ';'), 'User')
Write-Host 'AutoClaude agent removed. Your device ID and settings remain in %USERPROFILE%\.autoclaude\data.json'
Write-Host 'Delete that folder to remove them too, and remove the extension in chrome://extensions.'
