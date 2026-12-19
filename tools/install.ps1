param([string]$BridgeRoot = 'D:\WoW-AI\wow-ai')
$ErrorActionPreference = 'Stop'
$file = Join-Path $BridgeRoot 'bridge\bridge.js'
$backup = "$file.waix-backup"
$provider = Join-Path $PSScriptRoot 'context-provider.cjs'
$source = [IO.File]::ReadAllText($file)
$marker = '/* WAIX_CONTEXT_V1 */'
if ($source.Contains($marker)) { Write-Host 'Already installed'; exit 0 }
$anchor = 'const ctx = gameContext();'
$pattern = [regex]::Escape($anchor) + '(?=\r?\n  // A new session)'
if ([regex]::Matches($source,$pattern).Count -ne 1) { throw 'Unsupported bridge version: unique prompt anchor not found' }
if (Test-Path $backup) { throw 'Existing backup found; inspect or uninstall first' }
$quoted = ConvertTo-Json -InputObject $provider -Compress
$replacement = "let ctx = gameContext(); $marker" + [Environment]::NewLine + "  try { ctx = require($quoted)(ctx); } catch (e) { log('WAIX provider unavailable: ' + e.message); }"
$updated = [regex]::Replace($source,$pattern,[System.Text.RegularExpressions.MatchEvaluator]{param($m) $replacement})
Copy-Item -LiteralPath $file -Destination $backup
$temp = "$file.waix-check.js"
try {
  [IO.File]::WriteAllText($temp,$updated,[Text.UTF8Encoding]::new($false))
  & node --check $temp
  if ($LASTEXITCODE -ne 0) { throw 'Node syntax check failed' }
  Copy-Item -LiteralPath $temp -Destination $file -Force
  Write-Host "Installed. Backup: $backup"
} finally { Remove-Item -LiteralPath $temp -ErrorAction SilentlyContinue }
