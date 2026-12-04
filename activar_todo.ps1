# Activación final en 1 paso (Opción 3: GitHub Actions + respaldo local en Windows).
# Ejecuta este script en PowerShell: powershell -ExecutionPolicy Bypass -File .\activar_todo.ps1
$ErrorActionPreference = 'Continue'
Set-Location $PSScriptRoot

Write-Host "1/6 · Añadiendo permiso 'workflow' a GitHub CLI (sigue las instrucciones en pantalla)..." -ForegroundColor Cyan
gh auth refresh -h github.com -s workflow
if ($LASTEXITCODE -ne 0) { Write-Error "No se pudo añadir el permiso workflow a gh."; exit 1 }

Write-Host "`n2/6 · Define la contraseña para abrir NEXO en tu móvil (mínimo 12 caracteres; no se muestra al escribir):" -ForegroundColor Cyan
$pw = ''
while ($pw.Length -lt 12) {
  $sec = Read-Host "Contraseña (mín. 12 caracteres)" -AsSecureString
  $sec2 = Read-Host "Repite la contraseña" -AsSecureString
  $b1 = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec)
  $b2 = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec2)
  $p1 = [Runtime.InteropServices.Marshal]::PtrToStringAuto($b1)
  $p2 = [Runtime.InteropServices.Marshal]::PtrToStringAuto($b2)
  [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($b1)
  [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($b2)
  if ($p1 -ne $p2) { Write-Warning "Las contraseñas no coinciden. Inténtalo de nuevo."; continue }
  if ($p1.Length -lt 12) { Write-Warning "Debe tener al menos 12 caracteres."; continue }
  $pw = $p1
}

Write-Host "`n3/6 · Guardando contraseña en tu Windows (variable de usuario) y como secreto en GitHub..." -ForegroundColor Cyan
[Environment]::SetEnvironmentVariable('NEXO_PASSWORD', $pw, 'User')
$env:NEXO_PASSWORD = $pw
$pw | gh secret set NEXO_PASSWORD -R Pizu100/nexo-diario
$pw = ''
if ($LASTEXITCODE -ne 0) { Write-Error "Error guardando secreto NEXO_PASSWORD en GitHub."; exit 1 }

Write-Host "`n4/6 · Subiendo el workflow diario (.github/workflows/daily.yml) a GitHub..." -ForegroundColor Cyan
git add .github/workflows/daily.yml activar_todo.ps1
$staged = git diff --cached --name-only
if ($staged) {
  git commit -m "Activa workflow diario de GitHub Actions"
  git push
  if ($LASTEXITCODE -ne 0) { Write-Error "Error subiendo el workflow a GitHub."; exit 1 }
}

Write-Host "`n5/6 · Generando, cifrando y publicando la primera versión real en GitHub Pages..." -ForegroundColor Cyan
& .\daily_local.ps1
if ($LASTEXITCODE -ne 0) { Write-Error "Falló daily_local.ps1 (revisa data\daily.log)."; exit 1 }

Write-Host "`n6/6 · Registrando tarea diaria local en Windows (07:00) y lanzando prueba en GitHub Actions..." -ForegroundColor Cyan
& .\install_task.ps1
gh workflow run daily.yml -R Pizu100/nexo-diario

Write-Host "`nLISTO. En ~1 minuto abre en tu móvil:" -ForegroundColor Green
Write-Host "  https://pizu100.github.io/nexo-diario/" -ForegroundColor Yellow
Write-Host "Puedes comprobar la ejecución en la nube con: gh run list -R Pizu100/nexo-diario"
