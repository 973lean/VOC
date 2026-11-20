# Keeps the installed extension up to date with GitHub, on this Windows PC.
#
# It registers a scheduled task that runs "git pull" in this folder every few hours (and at log-in). When the pull
# brings a new version, the extension notices within a minute and reloads itself (see checkForUpdate in
# extension/background.js), as long as Chrome loads the extension from this folder's "extension" subfolder.
#
#   Turn on:   powershell -ExecutionPolicy Bypass -File tools\auto-update.ps1
#   Every 1h:  powershell -ExecutionPolicy Bypass -File tools\auto-update.ps1 -Hours 1
#   Turn off:  powershell -ExecutionPolicy Bypass -File tools\auto-update.ps1 -Remove
param([int]$Hours = 3, [switch]$Remove)

$name = "Comments to CSV auto-update"
if ($Remove) {
  Unregister-ScheduledTask -TaskName $name -Confirm:$false -ErrorAction SilentlyContinue
  Write-Host "Auto-update turned off."
  exit
}

$repo = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$git = (Get-Command git -ErrorAction Stop).Source
# conhost --headless runs git without flashing a console window. --ff-only never merges: if the folder has local
# changes that clash, the pull is skipped rather than mixing them.
$action = New-ScheduledTaskAction -Execute "conhost.exe" -Argument "--headless `"$git`" -C `"$repo`" pull --ff-only --quiet"
$triggers = @(
  (New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME),
  (New-ScheduledTaskTrigger -Once -At (Get-Date) -RepetitionInterval (New-TimeSpan -Hours $Hours))
)
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Minutes 5)
Register-ScheduledTask -TaskName $name -Action $action -Trigger $triggers -Settings $settings -Description "git pull for $repo" -Force | Out-Null
Write-Host "Auto-update is on: $repo is pulled from GitHub every $Hours hours and at log-in."
Write-Host "Load the extension from: $repo\extension"
