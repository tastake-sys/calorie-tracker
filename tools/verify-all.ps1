# raw/ にある Gemini のデータを、出典の公式PDFと自動で照らし合わせ、合格分をアプリに取り込む。
# - 出典がPDF: ダウンロード → 文字を取り出す → 一致したメニューだけ取り込む（verified=true）
# - 出典がPDFでない: そのまま取り込み、未照合の印（verified=false）
# 最後に js/shops.js を作り直す。結果は1チェーン1行だけ表示する。
$ErrorActionPreference = 'Continue'
$root = Split-Path -Parent $PSScriptRoot
$shop = Join-Path $root 'data\shops'
$rawDir = Join-Path $shop 'raw'
$pdfDir = Join-Path $shop 'pdf'
New-Item -ItemType Directory -Force $pdfDir | Out-Null
$env:PYTHONIOENCODING = 'utf-8'
[Console]::OutputEncoding = [Text.Encoding]::UTF8

foreach ($f in Get-ChildItem $rawDir -Filter *.json) {
  $id = $f.BaseName
  $done = Join-Path $shop "$id.json"
  if ((Test-Path $done) -and ((Get-Content -Raw -Encoding UTF8 $done) -match '"verified":\s*true')) { continue }  # 照合済みは飛ばす
  $raw = (Get-Content -Raw -Encoding UTF8 $f.FullName) -replace '^\s*```(json)?', '' -replace '```\s*$', ''
  try { $d = $raw | ConvertFrom-Json } catch { "$id`tJSONではない"; continue }
  if ($d.error) { "$id`tGeminiが失敗: $($d.error)"; continue }
  $src = [string]$d.source
  $host_ = try { ([uri]$src).Host } catch { '?' }
  $pdf = Join-Path $pdfDir "$id.pdf"
  $isPdf = $false
  if ($src -match '^https?://') {
    try {
      $r = Invoke-WebRequest -Uri $src -OutFile $pdf -PassThru -TimeoutSec 60 -UseBasicParsing
      $isPdf = ([IO.File]::ReadAllBytes($pdf)[0..3] -join ',') -eq '37,80,68,70'  # %PDF
    } catch { $isPdf = $false }
  }
  $txt = Join-Path $pdfDir "$id.txt"
  if ($isPdf -or (Test-Path $txt)) {
    # ダウンロードに失敗しても、前に取り出した文字があればそれで照合する
    if ($isPdf) { python -I (Join-Path $PSScriptRoot 'pdf-text.py') $pdf $txt *> $null }
    $res = python -I (Join-Path $PSScriptRoot 'verify-shop.py') $f.FullName $txt --write (Join-Path $shop "$id.json")
    "$id`t$host_`t$($res | Select-Object -Last 1)"
  } else {
    if (Test-Path $pdf) { Remove-Item $pdf }
    $d | Add-Member -NotePropertyName verified -NotePropertyValue $false -Force
    $d | ConvertTo-Json -Depth 5 | Set-Content -Encoding UTF8 (Join-Path $shop "$id.json")
    "$id`t$host_`tPDFではない → 未照合として取り込み（$(@($d.items).Count)品）"
  }
}
''
node (Join-Path $PSScriptRoot 'build-shops.mjs') | Select-Object -First 1
