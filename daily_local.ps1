# Ejecución diaria local en Windows (respaldo de la nube).
# Requiere la variable de usuario NEXO_PASSWORD (mín. 12 caracteres).
$ErrorActionPreference = 'Continue'
Set-Location $PSScriptRoot
$log = Join-Path $PSScriptRoot 'data\daily.log'
New-Item -ItemType Directory -Force (Split-Path $log) | Out-Null
"=== $(Get-Date -Format s) ===" | Out-File $log -Append -Encoding utf8

if (Test-Path .git) {
  git pull --rebase --autostash 2>&1 | ForEach-Object { "$_" } | Out-File $log -Append -Encoding utf8
}

npm run daily 2>&1 | ForEach-Object { "$_" } | Out-File $log -Append -Encoding utf8
if ($LASTEXITCODE -ne 0) { "FALLO npm run daily (exit $LASTEXITCODE)" | Out-File $log -Append -Encoding utf8; exit 1 }

if (Test-Path .git) {
  git add docs/index.html 2>&1 | ForEach-Object { "$_" } | Out-File $log -Append -Encoding utf8
  $changed = git diff --cached --name-only
  if ($changed) {
    git commit -m "NEXO $(Get-Date -Format yyyy-MM-dd) (local)" 2>&1 | ForEach-Object { "$_" } | Out-File $log -Append -Encoding utf8
    git push 2>&1 | ForEach-Object { "$_" } | Out-File $log -Append -Encoding utf8
    if ($LASTEXITCODE -ne 0) {
      git pull --rebase 2>&1 | ForEach-Object { "$_" } | Out-File $log -Append -Encoding utf8
      git push 2>&1 | ForEach-Object { "$_" } | Out-File $log -Append -Encoding utf8
      if ($LASTEXITCODE -ne 0) { "FALLO git push (exit $LASTEXITCODE)" | Out-File $log -Append -Encoding utf8; exit 1 }
    }
  }
}
"OK $(Get-Date -Format s)" | Out-File $log -Append -Encoding utf8
