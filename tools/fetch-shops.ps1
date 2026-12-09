# data/shops/_chains.tsv のチェーンを順に Gemini に調べさせ、data/shops/raw/<id>.json に保存する
# すでに raw にあるチェーンは飛ばす。 -Only id1,id2 で対象を絞れる。
param([string[]]$Only = @(), [int]$TimeoutSec = 900, [int]$MinQuota = 35)

$root = Split-Path -Parent $PSScriptRoot
$shopDir = Join-Path $root 'data\shops'
$rawDir = Join-Path $shopDir 'raw'
New-Item -ItemType Directory -Force $rawDir | Out-Null
$brief = Get-Content -Raw -Encoding UTF8 (Join-Path $shopDir '_brief.md')
$ask = 'C:\Users\Claude用\Desktop\ドライブ同期用\tools\ask-gemini.ps1'

foreach ($line in Get-Content -Encoding UTF8 (Join-Path $shopDir '_chains.tsv')) {
  $id, $name, $note = $line -split "`t"
  if (-not $id -or ($Only.Count -and $Only -notcontains $id)) { continue }
  $out = Join-Path $rawDir "$id.json"
  if (Test-Path $out) { continue }
  # Geminiの週の残り枠が MinQuota% を切ったら止める（動画制作用に残す）
  $u = & "$env:LOCALAPPDATA\agy\bin\agy.exe" usage 2>$null | Where-Object { $_ -match '^Gemini Models\s+Weekly' } | Select-Object -First 1
  if ($u -match '(\d+)%') { if ([int]$Matches[1] -lt $MinQuota) { "週の残り枠 $($Matches[1])% のため停止"; break } }
  $prompt = $brief -replace '\{\{CHAIN\}\}', $name; if ($note) { $prompt += "`n`n【このチェーンの注意】$note" }
  & $ask -Prompt $prompt -Out $out -TimeoutSec $TimeoutSec -Preview 0 | Select-Object -First 1
  # JSONとして読めるかと件数だけ表示
  try {
    $raw = (Get-Content -Raw -Encoding UTF8 $out) -replace '(?s)^[^{]*', '' -replace '```\s*$', ''
    $d = $raw | ConvertFrom-Json
    if ($d.error) { "  NG $id : $($d.error)" } else { "  OK $id : $(@($d.items).Count)品" }
  } catch { "  JSONではない $id" }
}
'完了'
