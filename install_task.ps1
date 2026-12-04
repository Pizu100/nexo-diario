# Registra la tarea diaria (07:00) en el Programador de tareas de Windows. Ejecutar una vez.
$script = Join-Path $PSScriptRoot 'daily_local.ps1'
$action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument "-NoProfile -ExecutionPolicy Bypass -File `"$script`""
$trigger = New-ScheduledTaskTrigger -Daily -At 7:00am
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
Register-ScheduledTask -TaskName 'NEXO diario' -Action $action -Trigger $trigger -Settings $settings -Force | Out-Null
Write-Host "Tarea 'NEXO diario' creada (07:00; si el PC estaba apagado, se ejecuta al encenderlo)."
