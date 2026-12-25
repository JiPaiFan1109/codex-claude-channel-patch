# 依次运行全部测试，一次只跑一组。只用固定版本和模拟的用户文件夹，不改你的设置，也不联系模型。
#   powershell -NoProfile -ExecutionPolicy Bypass -File tests\verify.ps1
[CmdletBinding()]
param(
  # 真正的 codex.exe。不写就用 Codex 桌面版自带的最新一份。
  [string]$CodexCli,
  # 再在空白的用户文件夹里完整安装、修复、替换、更新和卸载一遍。约八分钟，需要联网。
  [switch]$Install
)
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
# 测试把模拟的用户文件夹建在这里面。Windows 的用户名不能带方括号，脚本没有照顾这种用户文件夹。
if ($root -match '[\[\]]') { throw '项目文件夹的路径里有方括号，测试在这里会误报。安装和使用不受影响。把项目另外复制一份到没有方括号的位置，再跑测试。' }

function Find-Newest([string[]]$Places) {
  $Places | ForEach-Object { Get-ChildItem -Path $_ -File -ErrorAction SilentlyContinue } |
    Sort-Object LastWriteTimeUtc -Descending | Select-Object -First 1 -ExpandProperty FullName
}

if (!$CodexCli) { $CodexCli = Find-Newest "$env:LOCALAPPDATA\OpenAI\Codex\bin\*\codex.exe" }
if (!$CodexCli -or !(Test-Path -LiteralPath $CodexCli -PathType Leaf)) { throw '找不到 codex.exe。先打开一次 Codex 桌面版，或者用 -CodexCli 写明完整路径。' }
$claude = Get-Command claude.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty Source
if (!$claude) { $claude = Find-Newest "$env:LOCALAPPDATA\Claude-Data\*\claude-code\*\*\claude.exe", "$env:LOCALAPPDATA\Claude-Data\*\claude-code\*\claude.exe", "$env:APPDATA\Claude\claude-code\*\claude.exe" }
if (!$claude) { throw '找不到 Claude 命令行。先打开一次 Claude 桌面版的 Code 页。' }

& (Join-Path $root 'check-channel.ps1') -DownloadOnly
if ($LASTEXITCODE) { throw '第三方插件的固定版本没有下载好。' }

$tmp = Join-Path $root 'work\tmp'
$null = New-Item -ItemType Directory -Path $tmp -Force
$saved = $env:TEMP, $env:TMP, $env:REVIEW_TEST_CLI, $env:REVIEW_TEST_CLAUDE, $env:REVIEW_TEST_INSTALL
$failed = @()
Push-Location -LiteralPath $root
try {
  $env:TEMP = $env:TMP = $tmp
  $env:REVIEW_TEST_CLI = $CodexCli
  $env:REVIEW_TEST_CLAUDE = $claude
  $env:REVIEW_TEST_INSTALL = if ($Install) { $claude } else { '' }
  $files = @('plugin\codex-review\scripts\ask-claude.test.mjs') + @(Get-ChildItem -Path 'tests\*.test.mjs' | Sort-Object Name | ForEach-Object { "tests\$($_.Name)" })
  foreach ($file in $files) {
    Write-Host "== $file" -ForegroundColor Cyan
    & node --test --test-reporter=spec $file
    if ($LASTEXITCODE) { $failed += $file }
  }
  foreach ($action in 'validate', 'test') {
    Write-Host "== claude plugin $action" -ForegroundColor Cyan
    & $claude plugin $action '.\plugin\codex-review'
    if ($LASTEXITCODE) { $failed += "claude plugin $action" }
  }
} finally {
  $env:TEMP, $env:TMP, $env:REVIEW_TEST_CLI, $env:REVIEW_TEST_CLAUDE, $env:REVIEW_TEST_INSTALL = $saved
  Pop-Location
}
if ($failed) { Write-Host "没有通过：$($failed -join '、')" -ForegroundColor Red; exit 1 }
Write-Host '全部通过。' -ForegroundColor Green
exit 0
