$ErrorActionPreference = 'Stop'
$src = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
$base = Join-Path $env:LOCALAPPDATA 'AutoClaude'
$app = Join-Path $base 'app'
$bin = Join-Path $base 'bin'

$nodeCmd = Get-Command node -ErrorAction SilentlyContinue
if (-not $nodeCmd) {
  Write-Host 'Node.js 18 or newer is required. Install it from https://nodejs.org (LTS) and run this again.'
  exit 1
}
$nodeExe = $nodeCmd.Source
$major = [int]((& $nodeExe --version).TrimStart('v').Split('.')[0])
if ($major -lt 18) { Write-Host "Node.js $major is too old; need 18+."; exit 1 }

Get-Process -Name node -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $nodeExe -and $_.MainWindowTitle -eq '' } | ForEach-Object {
  try { if ((Get-CimInstance Win32_Process -Filter "ProcessId=$($_.Id)").CommandLine -like '*autoclaude*run*') { Stop-Process -Id $_.Id -Force } } catch {}
}

New-Item -ItemType Directory -Force -Path $bin | Out-Null
if (Test-Path $app) { Remove-Item -Recurse -Force $app }
if (Test-Path (Join-Path $base 'extension')) { Remove-Item -Recurse -Force (Join-Path $base 'extension') }
Copy-Item -Recurse -Force (Join-Path $src 'agent') $app
Copy-Item -Recurse -Force (Join-Path $src 'extension') (Join-Path $base 'extension')
Copy-Item -Force (Join-Path $src 'installers\uninstall-windows.ps1') (Join-Path $base 'uninstall.ps1')
if (Test-Path (Join-Path $app 'node_modules')) { Remove-Item -Recurse -Force (Join-Path $app 'node_modules') }
if (Test-Path (Join-Path $app 'test')) { Remove-Item -Recurse -Force (Join-Path $app 'test') }

Push-Location $app
& npm.cmd install --omit=dev --no-audit --no-fund
$npmExit = $LASTEXITCODE
Pop-Location
if ($npmExit -ne 0) { Write-Host 'npm install failed. Check the messages above and run this again.'; exit 1 }

$cli = Join-Path $app 'bin\autoclaude.js'
Set-Content -Path (Join-Path $bin 'autoclaude.cmd') -Value "@echo off`r`n`"$nodeExe`" `"$cli`" %*" -Encoding ASCII
Set-Content -Path (Join-Path $bin 'autoclaude-agent.vbs') -Value "CreateObject(`"WScript.Shell`").Run `"`"`"$nodeExe`"`" `"`"$cli`"`" run`", 0, False" -Encoding ASCII

$userPath = [Environment]::GetEnvironmentVariable('Path', 'User')
if ($userPath -notlike "*$bin*") { [Environment]::SetEnvironmentVariable('Path', "$userPath;$bin", 'User') }

$vbs = Join-Path $bin 'autoclaude-agent.vbs'
$user = [Security.Principal.WindowsIdentity]::GetCurrent().Name
$action = New-ScheduledTaskAction -Execute 'wscript.exe' -Argument "`"$vbs`""
$trigger = New-ScheduledTaskTrigger -AtLogOn -User $user
$principal = New-ScheduledTaskPrincipal -UserId $user -LogonType Interactive -RunLevel Limited
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
try {
  Register-ScheduledTask -TaskName 'AutoClaudeAgent' -Action $action -Trigger $trigger -Principal $principal -Settings $settings -Force | Out-Null
} catch {
  Write-Host "Could not set AutoClaude to start at login: $($_.Exception.Message)"
}
Start-Process -FilePath 'wscript.exe' -ArgumentList "`"$vbs`""
Start-Sleep -Seconds 3

Write-Host ''
Write-Host 'AutoClaude installed. Open a NEW terminal to use the "autoclaude" command.'
Write-Host 'If Windows Firewall asks about node.exe, tick Private networks and click Allow.'
Write-Host ''
Write-Host "Chrome helper extension folder (load it in EVERY Chrome profile, see README):"
Write-Host "  $(Join-Path $base 'extension')"
Write-Host ''
& (Join-Path $bin 'autoclaude.cmd') qr
& (Join-Path $bin 'autoclaude.cmd') profiles