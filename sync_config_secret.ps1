# Sube tu config.json local al secreto NEXO_CONFIG_B64 de GitHub cada vez que cambies cantidades o reglas.
$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot
$b64 = [Convert]::ToBase64String([IO.File]::ReadAllBytes((Join-Path $PSScriptRoot 'config.json')))
$b64 | gh secret set NEXO_CONFIG_B64 -R Pizu100/nexo-diario
Write-Host "Secreto NEXO_CONFIG_B64 actualizado en Pizu100/nexo-diario."
