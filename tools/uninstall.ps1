param([string]$BridgeRoot = 'D:\WoW-AI\wow-ai')
$ErrorActionPreference = 'Stop'
$file = Join-Path $BridgeRoot 'bridge\bridge.js'
$source = [IO.File]::ReadAllText($file)
$pattern = 'let ctx = gameContext\(\); /\* WAIX_CONTEXT_V1 \*/\r?\n  try \{ ctx = require\([^\r\n]+\)\(ctx\); \} catch \(e\) \{ log\(''WAIX provider unavailable: '' \+ e.message\); \}'
if ([regex]::Matches($source,$pattern).Count -ne 1) { throw 'Integration not found or changed; no files modified' }
$updated = [regex]::Replace($source,$pattern,'const ctx = gameContext();')
[IO.File]::WriteAllText($file,$updated,[Text.UTF8Encoding]::new($false))
$backup = "$file.waix-backup"
if (Test-Path $backup) { Remove-Item -LiteralPath $backup }
Write-Host 'WAIX integration removed'
