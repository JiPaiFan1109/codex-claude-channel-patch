# 检查 Claude 与 Codex 之间的协作通道。加 -Repair 就安装或修复，可以重复运行。
# 只检查时不改任何设置，只在两边规则都正常时把规则文件备份一份。安装和修复前会先备份要改的设置文件。
# 平时双击同一文件夹里的“检查通道.cmd”“安装或修复.cmd”或“更新.cmd”即可。
[CmdletBinding()]
param(
  [switch]$Repair,
  # 和 -Repair 一起用：把你原来装的别的版本或来源的插件，换成本项目核对过的固定版。
  # 检查结果里写着可以这样换的才会换，插件的数据文件夹会留下。
  [switch]$Replace,
  # 先把这个文件夹更新到 GitHub 上发布的最新一版，再安装或修复。
  [switch]$Update,
  # 和 -Update 一起用：只更新到用户同意的这一版，例如 -To 1.2.0。
  [string]$To,
  # 只把两个第三方插件的固定版本下载到 pinned 文件夹，不改任何设置。
  [switch]$DownloadOnly
)
$ErrorActionPreference = 'Stop'
try { [Console]::OutputEncoding = [Text.Encoding]::UTF8 } catch { }

# Codex adds its own node, git and codex to the PATH of everything it runs. Claude and the user's own
# windows never see those, so they do not count as being on this computer.
$env:Path = @($env:Path -split ';' | Where-Object { $_ -notmatch '\\AppData\\Local\\OpenAI\\Codex\\bin\\|\\codex-runtimes\\|\\WindowsApps\\OpenAI\.Codex_' }) -join ';'

# Where this folder really is. It can have another name as well, through a link or a mapped drive, and
# Codex writes down the real one.
$Here = try { & node.exe -e 'try{console.log(require(''fs'').realpathSync.native(process.argv[1]))}catch{}' $PSScriptRoot } catch { }
if (!$Here -or !(Test-Path -LiteralPath $Here -PathType Container)) { $Here = $PSScriptRoot }

# The two third-party plugins are downloaded here at these exact commits. They are not part of
# this project. A digest covers every path and byte below Folder, see Get-TreeDigest.
$Pinned = Join-Path $Here 'pinned'
$BridgeSource = Join-Path $Pinned 'multi-agent-bridge-2.1.1'
$BridgePlugin = Join-Path $BridgeSource 'plugins\multi-agent-bridge'
$OfficialSource = Join-Path $Pinned 'codex-plugin-cc-1.0.6'
$Upstream = @(
  @{ Folder = $BridgeSource; Repo = 'KeeVeeG/multi-agent-bridge'; Tag = 'v2.1.1'; Commit = '555cd1e9d34d179094a047224bbf3b9eaea5a671'
    From = 'compatibility\native'; Plugin = 'plugins\multi-agent-bridge'; Digest = 'f1c8e04311cae6a169770b9da4871052b574e6182c776e35d5f51510a68f84e4' }
  @{ Folder = $OfficialSource; Repo = 'openai/codex-plugin-cc'; Tag = 'v1.0.6'; Commit = 'db52e28f4d9ded852ab3942cea316258ae4ef346'
    From = 'plugins\codex'; Plugin = 'plugins\codex'; Digest = 'cb3a05de135aa4be0c8b6f244bb86cb2266fe2b321f15d1332a53143f9f02cba' }
)
$Repository = 'https://github.com/JiPaiFan1109/codex-claude-channel-patch.git'
$Manifest = 'plugin/codex-review/.claude-plugin/plugin.json' # Names the version. An update looks for it here, so it never moves.
$OpenerSource = Join-Path $Here 'plugin'
$Adapter = Join-Path $Here 'section\apply-companion.mjs'
$Sidebar = Join-Path $Here 'section\check-codex.mjs'
$Shim = Join-Path $Here 'shim\codex-shim.cs'
$RuleTemplate = Join-Path $Here 'rules\collaboration.md'
$Section = 'Claude 与 Codex 协作'
# What this project writes into a rule file stands between these two marks. Everything outside them
# is the user's. Inside it may be changed as well, and what was changed is kept.
$RuleMark = '(?m)^[ \t]*<!-- codex-claude-channel:(start|end)\b[^\r\n]*-->'
$RuleBlock = '(?ms)^[ \t]*<!-- codex-claude-channel:start\b[^\r\n]*-->.*?^[ \t]*<!-- codex-claude-channel:end\b[^\r\n]*-->'
$Stamp = Get-Date -Format 'yyyyMMdd-HHmmss'

# Only the default folders: the Claude and Codex desktop apps use these.
$ClaudeHome = Join-Path $env:USERPROFILE '.claude'
$CodexHome = Join-Path $env:USERPROFILE '.codex'
$ShareRoot = Join-Path $env:USERPROFILE '.local\share'
$ClaudeSettings = Join-Path $ClaudeHome 'settings.json'
$ClaudeRules = Join-Path $ClaudeHome 'CLAUDE.md'
$Installed = Join-Path $ClaudeHome 'plugins\installed_plugins.json'
$Known = Join-Path $ClaudeHome 'plugins\known_marketplaces.json'
$LocalPlugins = Join-Path $ClaudeHome 'codex-claude-channel'
$CodexConfig = Join-Path $CodexHome 'config.toml'
$CodexRules = Join-Path $CodexHome 'AGENTS.md'
$CodexOverride = Join-Path $CodexHome 'AGENTS.override.md'
$CodexBridge = Join-Path $CodexHome 'plugins\cache\keeveeg\multi-agent-bridge\2.1.1'
$BridgeData = Join-Path $ShareRoot 'multi-agent-bridge'
# The bridge under the names it had before. Two versions must not run at the same time.
$OldBridge = '^(bridge-claude-codex|codex-claude-desktop-bridge)@'
$OldData = 'codex-claude-desktop-bridge', 'claude-codex-bridge' | ForEach-Object { Join-Path $ShareRoot $_ }
# A project Claude does not trust yet is reviewed from this folder of its own.
$Desk = Join-Path $ShareRoot 'codex-review\desk'
# The rules can hold private notes, so their copies stay in the user's own profile.
$RuleCopy = Join-Path $ShareRoot 'codex-review\rules'
$OneWayOnly = '审核不受影响，但 Claude 里 /codex: 开头的命令现在用不了。'

# The three plugins in Claude. From is what gets registered, Folder the plugin's place in it when
# that is a folder, and Stock what its files must equal. The adapter checks the official one itself.
$Bridge = 'multi-agent-bridge@keeveeg'
$Official = 'codex@openai-codex'
$Opener = 'codex-review@codex-claude-channel'
$ClaudePlugins = @{
  'claude-bridge' = @{ Name = 'Claude 里的桥接插件'; Key = $Bridge; Version = '2.1.1'; Needed = 'scripts\mcp.mjs'
    From = $BridgeSource; Folder = 'plugins\multi-agent-bridge'; Stock = $BridgePlugin }
  'claude-official' = @{ Name = 'Claude 里的 Codex 官方插件'; Key = $Official; Version = '1.0.6'; Needed = 'scripts\codex-companion.mjs'
    From = 'openai/codex-plugin-cc#v1.0.6'; Folder = ''; Stock = '' }
  'opener' = @{ Name = '说“审核”自动开 Claude 对话'; Key = $Opener; Version = '1.1.0'; Needed = 'scripts\ask-claude.mjs'
    From = $LocalPlugins; Folder = 'codex-review'; Stock = (Join-Path $OpenerSource 'codex-review') }
}

#region Files

# Whether a file or folder is there and of any use. Windows does not let this account look into some folders of
# another one. Test-Path ends everything with an error then, and this says no.
function Test-There([string]$Path, [string]$Kind = 'Any') {
  return ($Kind -ne 'Container' -and [IO.File]::Exists($Path)) -or ($Kind -ne 'Leaf' -and [IO.Directory]::Exists($Path))
}

function Read-Text([string]$Path) {
  if (Test-Path -LiteralPath $Path -PathType Leaf) { return [IO.File]::ReadAllText($Path) }
  return ''
}

function ConvertFrom-JsonText([string]$Text) {
  if ($PSVersionTable.PSVersion.Major -ge 6) { return ConvertFrom-Json $Text -AsHashtable }
  # ConvertFrom-Json in Windows PowerShell refuses valid files whose keys differ only in case.
  Add-Type -AssemblyName System.Web.Extensions
  $reader = [Web.Script.Serialization.JavaScriptSerializer]::new()
  $reader.MaxJsonLength = [int]::MaxValue
  return $reader.DeserializeObject($Text)
}

# Callers test the file with Test-Damaged first: a damaged file must not look like a missing one.
function Read-Json([string]$Path) {
  $text = Read-Text $Path
  if ([string]::IsNullOrWhiteSpace($text)) { return @{} }
  try { return ConvertFrom-JsonText $text } catch { return @{} }
}

function Test-Damaged([string]$Path) {
  $text = Read-Text $Path
  # Claude can start with empty settings, but not with an empty list of sources.
  if ([string]::IsNullOrWhiteSpace($text)) { return $Path -eq $Known -and (Test-Path -LiteralPath $Path -PathType Leaf) }
  try { return (ConvertFrom-JsonText $text) -isnot [Collections.IDictionary] } catch { return $true }
}

function Get-Value($Object, [string[]]$Names) {
  foreach ($name in $Names) {
    if ($Object -isnot [Collections.IDictionary] -or $Object.Keys -cnotcontains $name) { return $null }
    $Object = $Object[$name]
  }
  return $Object
}

function Get-Keys($Object) { if ($Object -is [Collections.IDictionary]) { $Object.Keys | ForEach-Object { $_ } } }

function Test-SamePath([string]$Left, [string]$Right) {
  $a, $b = $Left, $Right | ForEach-Object { $_.Replace('/', '\').Replace('\\?\', '').TrimEnd('\') }
  return $a -and $a -eq $b
}

# Relative path -> hash of every file, without the markers Claude keeps beside a plugin.
function Get-TreeHash([string]$Root) {
  $map = @{}
  if (!(Test-There $Root 'Container')) { return $map }
  $base = (Get-Item -LiteralPath $Root).FullName.TrimEnd('\')
  $sha = [Security.Cryptography.SHA256]::Create() # Get-FileHash takes seconds for as many files.
  foreach ($file in [IO.Directory]::EnumerateFiles($base, '*', 'AllDirectories')) {
    $relative = $file.Substring($base.Length + 1)
    if ($relative -notmatch '(^|\\)\.(in_use(\\|$)|orphaned_at$)') { $map[$relative] = [BitConverter]::ToString($sha.ComputeHash([IO.File]::ReadAllBytes($file))) }
  }
  return $map
}

function Test-SameTree([string]$Left, [string]$Right) {
  $a = Get-TreeHash $Left; $b = Get-TreeHash $Right
  if (!$a.Count -or $a.Count -ne $b.Count) { return $false }
  foreach ($key in $a.Keys) { if ($b[$key] -ne $a[$key]) { return $false } }
  return $true
}

# One value for a whole folder. Every path and every byte counts, and so does a file too many.
function Get-TreeDigest([string]$Root) {
  $map = Get-TreeHash $Root
  [string[]]$names = @($map.Keys)
  if (!$names) { return '' }
  [Array]::Sort($names, [StringComparer]::Ordinal)
  $text = ($names | ForEach-Object { "$_ $($map[$_])" }) -join "`n"
  $bytes = [Security.Cryptography.SHA256]::Create().ComputeHash([Text.Encoding]::UTF8.GetBytes($text))
  return [BitConverter]::ToString($bytes).Replace('-', '').ToLowerInvariant()
}

function Backup-Beside([string]$Path) {
  # These files can hold keys, so their copies stay in the same private folder.
  if (Test-Path -LiteralPath $Path -PathType Leaf) { Copy-Item -LiteralPath $Path -Destination "$Path.bak-channel-$Stamp" -Force }
}

#endregion
#region Rules

# The part of a rule file this project wrote, from its first mark to its last. Empty when there is
# none, $null when the marks do not fit together.
function Get-RuleBlock([string]$Text) {
  $found = [regex]::Matches($Text, $RuleBlock)
  if ($found.Count -gt 1 -or [regex]::Matches($Text, $RuleMark).Count -ne 2 * $found.Count) { return $null }
  if (!$found.Count) { return '' }
  return $found[0].Value.Replace("`r`n", "`n").Trim()
}

# Whether a review can still be sent with it: the command stands on a line of its own, as in the
# template. What else the user wrote there is not judged.
function Test-SendCommand([string]$Block) {
  $command = [regex]::Match((Read-Text $RuleTemplate), '(?m)^''@ \| node .+? --folder ').Value
  return $command -and $Block.Contains("`n$command")
}

function Set-RuleBlock([string]$Text, [string]$Block) {
  $newline = if ($Text.Contains("`r`n")) { "`r`n" } else { "`n" }
  $new = $Block.Replace("`n", $newline)
  $found = [regex]::Match($Text, $RuleBlock)
  if ($found.Success) { return $Text.Remove($found.Index, $found.Length).Insert($found.Index, $new) }
  if ([string]::IsNullOrWhiteSpace($Text)) { return $new + $newline }
  # With an empty line before it. What was there stays as it was, to the last space.
  return $Text + $(if ($Text[-1] -eq "`n") { $newline } else { $newline + $newline }) + $new + $newline
}

# The rules name this folder. After it is moved they would lead to the old place.
function Update-RulePlace([string]$Text) {
  $old = [regex]::Match($Text, '`([A-Za-z]:\\[^`]*)\\check-channel\.ps1`').Groups[1].Value
  if ($old -and !(Test-SamePath $old $Here)) { return $Text.Replace("$old\", "$Here\") }
  return $Text
}

# Why a rule file cannot be read as text: 'busy', 'encoding', or nothing at all.
function Get-ReadFault([string]$Path) {
  if (!(Test-Path -LiteralPath $Path -PathType Leaf)) { return '' }
  try { $bytes = [IO.File]::ReadAllBytes($Path) } catch { return 'busy' }
  try { $null = [Text.UTF8Encoding]::new($false, $true).GetString($bytes) } catch { return 'encoding' }
  return ''
}

# Puts the block into one rule file; everything else in it stays as it was. Test-Rules decides whether it may.
function Restore-Rule([string]$Path, [string]$Block) {
  $null = New-Item -ItemType Directory -Path (Split-Path $Path -Parent) -Force
  $source = $Path
  if ([string]::IsNullOrWhiteSpace((Read-Text $Path))) { $source = Join-Path $RuleCopy (Split-Path $Path -Leaf) }
  $current = if (Test-Path -LiteralPath $source) { [Text.Encoding]::UTF8.GetString([IO.File]::ReadAllBytes($source)) } else { '' }
  if ($current -and $source -ne $Path) { Write-Host "  $Path 没有内容，先从备份恢复整份规则：$source" -ForegroundColor Cyan }
  $text = $current.TrimStart([char]0xFEFF)
  $new = Set-RuleBlock $text $Block
  $encoding = [Text.UTF8Encoding]::new($text.Length -lt $current.Length)
  $written = "$Path.new-$Stamp"
  try {
    if ((Get-Item -LiteralPath $Path -Force -ErrorAction SilentlyContinue).LinkType) {
      # The same file has another name elsewhere. A new file in its place would part the two.
      Backup-Beside $Path
      [IO.File]::WriteAllText($Path, $new, $encoding)
    } else {
      [IO.File]::WriteAllText($written, $new, $encoding)
      $stream = [IO.File]::OpenWrite($written)
      try { $stream.Flush($true) } finally { $stream.Dispose() } # On the disk before it takes the place of the old one.
      if (Test-Path -LiteralPath $Path) { [IO.File]::Replace($written, $Path, "$Path.bak-channel-$Stamp") }
      else { [IO.File]::Move($written, $Path) }
    }
  } catch { throw "$Path 写不进去（$($_.Exception.GetBaseException().Message.TrimEnd('。', '.'))）。请去掉它的只读，或者关掉正在用它的程序" }
  finally { Remove-Item -LiteralPath $written -Force -ErrorAction SilentlyContinue }
}

# The latest complete rules, and the ones before them, for a later repair.
function Save-RuleCopy {
  $null = New-Item -ItemType Directory -Path (Join-Path $RuleCopy 'previous') -Force
  foreach ($path in $ClaudeRules, $CodexRules) {
    $copy = Join-Path $RuleCopy (Split-Path $path -Leaf)
    if ((Read-Text $copy) -ceq (Read-Text $path)) { continue }
    if (Test-Path -LiteralPath $copy) { Copy-Item -LiteralPath $copy -Destination (Join-Path $RuleCopy 'previous') -Force }
    Copy-Item -LiteralPath $path -Destination $copy -Force
  }
}

#endregion
#region Programs

function Get-Program([string]$Name, [switch]$Bundled) {
  # The codex.exe this project adds only starts the one of the desktop app, so it is passed over here.
  $command = if (!$Bundled) {
    Get-Command "$Name.exe" -CommandType Application -All -ErrorAction SilentlyContinue | Where-Object { $_.Source -ne "$env:USERPROFILE\.local\bin\codex.exe" } | Select-Object -First 1
  }
  if ($command) { return $command.Source }
  $places = @{
    claude = "$env:LOCALAPPDATA\Claude-Data\*\claude-code\*\*\claude.exe", "$env:LOCALAPPDATA\Claude-Data\*\claude-code\*\claude.exe", "$env:APPDATA\Claude\claude-code\*\claude.exe"
    codex = @("$env:LOCALAPPDATA\OpenAI\Codex\bin\*\codex.exe")
  }
  return $places[$Name] | Where-Object { $_ } | ForEach-Object { Get-ChildItem -Path $_ -File -ErrorAction SilentlyContinue } |
    Sort-Object LastWriteTimeUtc -Descending | Select-Object -First 1 -ExpandProperty FullName
}

function Invoke-Program([string]$Path, [string[]]$Arguments, [int]$Seconds = 120) {
  $start = [Diagnostics.ProcessStartInfo]::new()
  $start.FileName = $Path
  $start.Arguments = (@($Arguments | ForEach-Object { '"' + $_ + '"' }) -join ' ')
  $start.UseShellExecute = $false; $start.CreateNoWindow = $true
  $start.RedirectStandardOutput = $true; $start.RedirectStandardError = $true; $start.RedirectStandardInput = $true
  $start.StandardOutputEncoding = [Text.Encoding]::UTF8; $start.StandardErrorEncoding = [Text.Encoding]::UTF8
  # The programs must change the same folders this script checks. Codex finds its default
  # folder without asking USERPROFILE, so it is always told. Claude would look elsewhere
  # for its other files when its default folder is named, so that one stays unset. Both are passed
  # on from here: .NET cannot take in an environment with https_proxy and HTTPS_PROXY, as Git Bash has it.
  $env:CODEX_HOME = $CodexHome; $env:CLAUDE_CONFIG_DIR = $null
  # Claude also goes by the settings of the project it is started in, so that is always this folder.
  $start.WorkingDirectory = $Here
  $process = [Diagnostics.Process]::Start($start)
  try {
    $process.StandardInput.Close()
    $texts = [Threading.Tasks.Task[]]@($process.StandardOutput.ReadToEndAsync(), $process.StandardError.ReadToEndAsync())
    if (!$process.WaitForExit($Seconds * 1000)) {
      try { $null = & taskkill.exe /PID $process.Id /T /F 2>&1 } catch { } # It can be gone by now.
      return [pscustomobject]@{ Code = -1; Text = "超过 $Seconds 秒没有完成" }
    }
    # A program it left behind can hold these open for ever.
    $null = [Threading.Tasks.Task]::WaitAll($texts, 3000)
    $text = @($texts | Where-Object IsCompleted | ForEach-Object Result) -join "`n"
    return [pscustomobject]@{ Code = $process.ExitCode; Text = $text.Trim() }
  } finally { $process.Dispose() }
}

# GitHub is often out of reach for a moment. What a try that was cut off left behind goes first.
function Invoke-Online([string]$Path, [string[]]$Arguments, [int]$Seconds, [string]$Rest = '') {
  foreach ($wait in 3, 8, 0) {
    $result = Invoke-Program $Path $Arguments $Seconds
    if ($result.Code -eq 0 -or !$wait) { return $result }
    if ($Rest -and (Test-Path -LiteralPath $Rest)) { Remove-Item -LiteralPath $Rest -Recurse -Force -ErrorAction SilentlyContinue }
    Start-Sleep -Seconds $wait
  }
}

#endregion
#region Check

# An Id ending in '-kept' is the user's own choice and works. One ending in '-user' does not work,
# and only the user can settle it. A repair changes neither, unless -Replace was given and
# CanReplace says that nothing else hangs on it. Patch is set for the official plugin only.
function New-Result([string]$Id, [string]$Name, [string]$State, [string]$Detail, [string]$Advice = '', [bool]$CanReplace = $false, [string]$Patch = '') {
  [pscustomobject]@{ Id = $Id; Name = $Name; State = $State; Detail = $Detail; Advice = $Advice; CanReplace = $CanReplace; Patch = $Patch }
}

# Whether this project registered a folder as a plugin source, wherever its own folder was at the time.
# The end of a path is no proof, for the user can have a folder of that name. It counts when nothing is
# there any more, or when it lies in another copy of this project.
function Test-OwnFolder([string]$Place, [string]$Own, [string]$End) {
  if (Test-SamePath $Place $Own) { return $true }
  $path = $Place.Replace('/', '\').Replace('\\?\', '').TrimEnd('\')
  if ($path -notlike "*$End") { return $false }
  try { return !(Test-Path -LiteralPath $path) -or (Test-Path -LiteralPath "$path\..\..\check-channel.ps1" -PathType Leaf) } catch { return $false }
}

function Test-OwnSource([string]$Id, $Origin) {
  $kind = Get-Value $Origin 'source'
  $path = [string](Get-Value $Origin 'path')
  switch ($Id) {
    'claude-bridge' { return $kind -eq 'directory' -and (Test-OwnFolder $path $BridgeSource '\pinned\multi-agent-bridge-2.1.1') }
    'claude-official' { return $kind -eq 'github' -and (Get-Value $Origin 'repo') -eq 'openai/codex-plugin-cc' -and (Get-Value $Origin 'ref') -eq 'v1.0.6' }
    'opener' { return $kind -eq 'directory' -and (Test-OwnFolder $path $LocalPlugins '\.claude\codex-claude-channel') }
  }
}

# What else hangs on the source of one plugin in Claude. Taking that source away, or putting another
# in its place, would take these along, with their data.
function Get-Shared([string]$Key) {
  $plugins = Get-Value (Read-Json $Installed) 'plugins'
  $names = @(Get-Keys $plugins) + @(Get-Keys (Get-Value (Read-Json $ClaudeSettings) 'enabledPlugins'))
  $names | Where-Object { $_ -like "*@$(($Key -split '@')[1])" -and $_ -cne $Key } | Select-Object -Unique
  if (Get-Value $plugins $Key | Where-Object { $_ -and (Get-Value $_ 'scope') -ne 'user' }) { "$Key（装在项目里的那份）" }
}

# Where a plugin was installed for one project only, and how to get it out of there. Claude keeps the
# record for good, also when the folder of that project was deleted.
function Get-ProjectNote([string]$Key) {
  $record = Get-Value (Read-Json $Installed) 'plugins', $Key | Where-Object { $_ -and (Get-Value $_ 'scope') -ne 'user' } | Select-Object -First 1
  if (!$record) { return '' }
  $place = [string](Get-Value $record 'projectPath')
  if (!$place) { return "$Key 装在某个项目里，那一份要在那个项目里卸。" }
  if (Test-There $place) { return "$Key 装在项目 $place 里，那一份要在那里卸。" }
  return "$Key 装在项目 $place 里，现在找不到这个文件夹。已经删掉的话，让 Claude 在原来的位置建一个同名的空文件夹，在里面卸掉它，再把空文件夹删掉。"
}

function Get-ReplaceAdvice([string[]]$Shared, [bool]$IsKnown = $true, [string]$Key = '') {
  if ($Shared) { return "同一个来源还有 $($Shared -join '、')，所以这里不会替你换。不再用的话，先卸掉，再来一次。" + (@($Shared + $Key | Where-Object { $_ } | ForEach-Object { Get-ProjectNote $_ }) -join '') }
  if (!$IsKnown) { return 'Claude 还没有读过登记的来源，这里换不了。把 Claude 完全退出再打开，再检查一次。' }
  return '想换成核对过的固定版，运行 check-channel.ps1 -Repair -Replace。'
}

# The state the adapter finds the official plugin in, or nothing when it could not tell: it
# compares with the copy in pinned, which is not there before the first download.
function Get-PatchState([string]$Node) {
  $check = Invoke-Program $Node @($Adapter, 'check') 12
  if (($check.Code -eq 0 -and $check.Text -ceq 'enabled') -or ($check.Code -eq 2 -and $check.Text -cin 'stock', 'previous', 'incomplete', 'different')) { return $check.Text }
  return ''
}

# Whether a source is registered and what Claude fetched from it is still on this computer. Without
# that Claude loads none of its plugins, also when their own files are all there.
function Test-Source([string]$Market) {
  $entry = Get-Value (Read-Json $Known) $Market
  $copy = [string](Get-Value $entry 'installLocation')
  return (Get-Value $entry 'source') -and (!$copy -or (Test-There $copy))
}

# Whether Claude loads a plugin for every project: it needs a record, a source that is still there
# and the files. A switch in the settings alone, copied from another computer for one, does nothing.
function Test-Loads([string]$Key) {
  $record = @(Get-Value (Read-Json $Installed) 'plugins', $Key) | Where-Object { (Get-Value $_ 'scope') -eq 'user' } | Select-Object -First 1
  $origin = Get-Value (Read-Json $Known) @(($Key -split '@')[1], 'source')
  $places = @([string](Get-Value $record 'installPath')) + @(if ((Get-Value $origin 'source') -eq 'directory') { [string](Get-Value $origin 'path') })
  # Counted, for a path that is missing is an empty text, and that alone would pass for nothing found.
  return (Test-Source ($Key -split '@')[1]) -and !@($places | Where-Object { !$_ -or !(Test-There $_ 'Container') }).Count
}

# Whether a plugin only shares the name of the extension. It has to bring no hooks either, in its
# files or from the list of its source: of two plugins with one name Claude runs the hooks of one.
# What cannot be looked into is taken for the same.
function Test-Stranger([string]$Key) {
  $records = @(Get-Value (Read-Json $Installed) 'plugins', $Key | Where-Object { $_ })
  return $records.Count -and !@($records | Where-Object {
      $place = [string](Get-Value $_ 'installPath')
      !$place -or !(Test-There $place 'Container') -or (Get-Value $_ 'entryDeclarations', 'hooks') -or
      (Test-Path -LiteralPath "$place\scripts\ask-claude.mjs") -or (Test-Path -LiteralPath "$place\hooks") -or (Get-Value (Read-Json "$place\.claude-plugin\plugin.json") 'hooks')
    }).Count
}

# One plugin in Claude. Only a missing one and this project's own copy are ever installed or
# repaired, and only while nothing else hangs on the same source. Unread is what Claude itself has
# against one that looks fine: a fault like any other, so whose it is still decides.
function Test-ClaudePlugin([string]$Id, [string]$Node, [string]$Unread = '') {
  $item = $ClaudePlugins[$Id]
  $short, $market = $item.Key -split '@'
  $settings = Read-Json $ClaudeSettings
  $plugins = Get-Value (Read-Json $Installed) 'plugins'
  $switches = Get-Value $settings 'enabledPlugins'
  $records = @(Get-Value $plugins $item.Key | Where-Object { $_ })
  $record = $records | Where-Object { (Get-Value $_ 'scope') -eq 'user' } | Select-Object -First 1
  $isOn = Get-Value $switches $item.Key
  $version = [string](Get-Value $record 'version')
  $path = [string](Get-Value $record 'installPath')
  # A review needs the bridge and the extension. Without the official plugin only the other direction is missing.
  $stuck = '异常'; $loss = ''
  if ($Id -eq 'claude-official') { $stuck = '注意'; $loss = $OneWayOnly }

  # The same plugin from elsewhere: switched on for every project, or installed in one of them.
  $others = @(Get-Keys $plugins) + @(Get-Keys $switches) | Where-Object { ($_ -like "$short@*" -and $_ -cne $item.Key) -or ($Id -eq 'claude-bridge' -and $_ -match $OldBridge) } | Select-Object -Unique
  if ($Id -eq 'opener') { $others = @($others | Where-Object { !(Test-Stranger $_) }) }
  $twins = @($others | Where-Object { (Get-Value $switches $_) -eq $true })
  $nears = @($others | Where-Object { @(Get-Value $plugins $_ | Where-Object { $_ -and (Get-Value $_ 'scope') -ne 'user' }).Count })
  $old = $twins + $nears | Where-Object { $_ -match $OldBridge } | Select-Object -First 1
  if ($old) { return New-Result "$Id-user" $item.Name '异常' "装着旧版 $old，两版不能同时用，没有改动" (('告诉 Claude：“卸掉插件 {0}，留下它的数据”，再安装一次。' -f $old) + (Get-ProjectNote $old)) }
  $twin = $twins | Where-Object { Test-Loads $_ } | Select-Object -First 1
  if ($twins -and !$twin) { return New-Result "$Id-user" $item.Name $stuck "设置里开着 $($twins[0])，但它没有装好，没有改动" ($loss + '告诉 Claude：“把插件 {0} 的开关从设置里去掉”，再安装一次。想继续用它，就先把它装好。' -f $twins[0]) }
  $near = $nears | Select-Object -First 1
  if ($Id -eq 'opener' -and ($twin -or $near)) {
    $other = if ($twin) { $twin } else { $near }
    return New-Result 'opener-user' $item.Name '异常' "已经有同名的扩展 $other，两个不能一起用" (('它本来就会自动开对话的话，不用装这个项目。想换成这份，告诉 Claude：“卸掉插件 {0}”，再安装一次。' -f $other) + (Get-ProjectNote $other))
  }
  # Claude still lists the extension then, but runs none of it.
  if ($Id -eq 'opener' -and (Get-Value $settings 'disableAllHooks') -eq $true) {
    return New-Result 'opener-user' $item.Name '异常' 'Claude 的设置里关掉了全部钩子（disableAllHooks），扩展不会运行，没有改动' '要用的话，告诉 Claude：“把 settings.json 里的 disableAllHooks 去掉”，再来一次。别的钩子也会跟着恢复。'
  }
  if ($twin -and $record -and $isOn -eq $true) { return New-Result "$Id-kept" $item.Name '注意' "和 $twin 同时开着，没有改动" '两份可能互相影响，让 Claude 关掉其中一份。' }
  if ($twin) {
    $places = @(Get-Value $plugins $twin | Where-Object { (Get-Value $_ 'scope') -eq 'user' } | ForEach-Object { "$(Get-Value $_ 'installPath')\$($item.Needed)" })
    $isOther = $Id -eq 'claude-official' -and !($places | Where-Object { Test-There $_ })
    return New-Result "$Id-kept" $item.Name '注意' "已经装着 $twin，没有另装一份" $(if ($isOther) { '它只是名字相同，不是 OpenAI 的官方插件。' + $loss + '想装官方的，先卸掉它，再安装一次。' } else { '这个来源没有核对过，一般也能用。' })
  }
  if ($isOn -eq $false) { return New-Result "$Id-user" $item.Name $stuck '装过，但被关掉了，没有改动' ($loss + '要用的话，告诉 Claude：“打开插件 {0}”。' -f $item.Key) }
  if (!$record -and ($records.Count -or $near)) {
    $other = if ($records.Count) { '只装在某个项目里，没有改动' } else { "只在某个项目里装着 $near，没有另装一份" }
    return New-Result "$Id-user" $item.Name $stuck $other ($loss + '想让所有项目都能用，先卸掉它，再安装一次。' + (Get-ProjectNote $(if ($records.Count) { $item.Key } else { $near })))
  }

  # The settings name the source, and the other file is what Claude has made of it.
  $declared = Get-Value $settings 'extraKnownMarketplaces', $market, 'source'
  $origin = Get-Value (Read-Json $Known) $market, 'source'
  $origins = @($origin, $declared | Where-Object { $_ })
  $shared = @(Get-Shared $item.Key)
  $isSame = $version -ceq $item.Version -and (!$item.Stock -or (Test-SameTree $item.Stock $path))
  # Without any source only the contents could tell, and here those of the official plugin do not.
  $isOwn = if ($origins) { !($origins | Where-Object { !(Test-OwnSource $Id $_) }) } else { !$record -or ($item.Stock -and $isSame) }
  # Claude runs a plugin registered from a folder out of that folder, not out of its cache.
  if ($isOwn -and $origin -and $item.Folder) { $path = "$(Get-Value $origin 'path')\$($item.Folder)" }
  $isThere = !$Unread -and $record -and (Test-Source $market) -and $isOn -eq $true -and $path -and (Test-There "$path\$($item.Needed)" 'Leaf')
  # Installing the official plugin again replaces its files, so also one that does not load is looked into.
  $isInside = $Id -eq 'claude-official' -and $record -and $isSame -and $path -and (Test-There $path 'Container')
  $patch = if ($isInside -and $Node) { Get-PatchState $Node } else { '' }

  if (!$isOwn -or $patch -ceq 'different' -or ($Id -eq 'claude-official' -and $record -and !$isSame)) {
    # Claude can neither add over nor remove another source that only its settings name.
    $isKnown = $Id -ne 'claude-official' -or $origin -or !$declared -or (Test-OwnSource $Id $declared)
    $advice = Get-ReplaceAdvice $shared $isKnown $item.Key
    $canReplace = !$shared -and $isKnown
    if (!$isThere -or $patch -ceq 'incomplete') {
      $state = if (!$origins) { '装过，但来源的登记不见了，没有改动' }
        elseif ($isOwn -and $isSame) { '没有装好，里面又有改过的内容，没有改动' }
        else { '登记过别的来源或版本，但插件没有装好，没有改动' }
      return New-Result "$Id-user" $item.Name $stuck $state ($loss + $advice) $canReplace
    }
    if ($patch -ceq 'different') { return New-Result "$Id-kept" $item.Name '注意' "内容和核对过的 $version 不一样，没有改动" "是你自己改的就留着。$advice" $canReplace }
    if ($isSame -and (Get-Value $origin 'source') -ne 'directory') { return New-Result $Id $item.Name '正常' "$version，用的是你原来登记的来源" '' $false $patch }
    return New-Result "$Id-kept" $item.Name '注意' "用的是你原来装的 $version，没有改动" "这个来源或版本没有核对过，一般也能用。$advice" $canReplace
  }
  $fault = if (!$record) { '没有安装' }
    elseif (!$origin) { '来源的登记不见了' }
    elseif ($item.Folder -and ($origins | Where-Object { !(Test-SamePath (Get-Value $_ 'path') $item.From) })) { '登记的来源不是这个工具文件夹，文件夹可能被移动或改名过' }
    elseif ($Unread) { "Claude 读不了它，文件可能少了或者坏了（$Unread）" }
    elseif (!$isThere) { '没有启用，或者插件文件不见了' }
    elseif ($patch -ceq 'incomplete') { '少了一些文件' }
    elseif ($item.Stock -and !(Test-SameTree $item.Stock $path)) {
      if ($Id -eq 'opener' -and $version -cne $item.Version) { "装着的是 $version，这个文件夹里是 $($item.Version)" } else { '内容和这个工具文件夹里的不一样，可能被改过，或者工具更新过' }
    }
  if (!$fault) { return New-Result $Id $item.Name '正常' "固定版 $($item.Version)" '' $false $patch }
  # The bridge is registered from the same folder once more, which takes nothing away from the others.
  # The extension comes with a new folder, and the official plugin with a new copy of its source.
  if ($shared -and !($Unread -and $Id -eq 'claude-bridge')) { return New-Result "$Id-user" $item.Name $stuck "$fault，没有改动" ($loss + (Get-ReplaceAdvice $shared $true $item.Key)) }
  # Before the first download nobody can tell what is in it. A repair downloads first and then looks again.
  if ($isInside -and !$patch -and (Test-Upstream ($Upstream | Where-Object { $_.Folder -eq $OfficialSource }))) {
    return New-Result "$Id-user" $item.Name $stuck "$fault，又看不出里面有没有改过的内容，没有改动" ($loss + (Get-ReplaceAdvice)) $true
  }
  return New-Result $Id $item.Name '异常' $fault
}

# What Claude itself makes of its plugins, or $null when it does not say. The one in the desktop app
# is asked first: another one on this computer can be older and know fewer settings.
function Get-ClaudeList {
  $claude = @((Get-Program 'claude' -Bundled), (Get-Program 'claude') | Where-Object { $_ })[0]
  if (!$claude) { return $null }
  $seen = try { Invoke-Program $claude @('plugin', 'list', '--json') 60 } catch { return $null } # Not fully downloaded yet, for one.
  $list = [regex]::Match($seen.Text, '(?s)(?<=^|\n)\[\s*(\]|\{.*\}\s*\])')
  if ($seen.Code -ne 0 -or !$list.Success) { return $null }
  try { return , @(ConvertFrom-JsonText $list.Value) } catch { return $null }
}

# Claude can refuse what this script reads without trouble: over one wrong value it leaves out all of
# its settings. So its own list has the last word on a plugin that looks fine.
function Confirm-Loaded($Result, $List, [string]$Node) {
  $isKept = $Result.Id -like '*-kept'
  if (($Result.State -ne '正常' -and !$isKept) -or $null -eq $List) { return $Result }
  $key = $ClaudePlugins[($Result.Id -replace '-kept$')].Key
  $on = @($List | Where-Object { (Get-Value $_ 'scope') -eq 'user' -and (Get-Value $_ 'enabled') -eq $true })
  if ($isKept) {
    # Left alone: the user's own, or another one that the line names. What Claude has against it is still said.
    $bad = $on | Where-Object { (Get-Value $_ 'errors') -and ((Get-Value $_ 'id') -ceq $key -or $Result.Detail.Contains([string](Get-Value $_ 'id'))) } | Select-Object -First 1
    if ($bad) {
      $Result.Detail += "，但 Claude 说 $(Get-Value $bad 'id') 有错（$(@(Get-Value $bad 'errors')[0])），可能用不了"
      $Result.Advice = $Result.Advice.Replace('，一般也能用', '')
    }
    return $Result
  }
  $seen = $on | Where-Object { (Get-Value $_ 'id') -ceq $key } | Select-Object -First 1
  if ($seen -and !(Get-Value $seen 'errors')) { return $Result }
  if ($seen) { return Test-ClaudePlugin $Result.Id $Node ([string]@(Get-Value $seen 'errors')[0]) }
  $stuck = '异常'; $loss = ''
  if ($Result.Id -eq 'claude-official') { $stuck = '注意'; $loss = $OneWayOnly }
  return New-Result "$($Result.Id)-user" $Result.Name $stuck 'Claude 没有加载它，没有改动' ($loss + '多半是设置文件里有 Claude 不认的写法，它会因此忽略整个文件。让 Claude 检查 .claude 里的 settings.json，还有 plugins 文件夹里的 installed_plugins.json 和 known_marketplaces.json，修好再检查一次。')
}

# One plugin the way it is right now, in the eyes of Claude too.
function Test-Loaded([string]$Id, [string]$Node) {
  $now = Test-ClaudePlugin $Id $Node
  if ($now.State -eq '正常') { Confirm-Loaded $now (Get-ClaudeList) $Node } else { $now }
}

function Test-Upstream($Item, [string]$Folder = $Item.Folder) { (Get-TreeDigest $Folder) -ceq $Item.Digest }

# Plugins that somebody added to a downloaded folder. They run from there, so it cannot be downloaded again.
function Get-Added($Item) {
  $names = @(Get-ChildItem -LiteralPath (Join-Path $Item.Folder 'plugins') -Directory -Force -ErrorAction SilentlyContinue | ForEach-Object Name)
  foreach ($catalog in '.claude-plugin\marketplace.json', '.agents\plugins\marketplace.json') {
    $names += @(Get-Value (Read-Json (Join-Path $Item.Folder $catalog)) 'plugins' | ForEach-Object { [string](Get-Value $_ 'name') })
  }
  $names | Where-Object { $_ -and $_ -ne (Split-Path $Item.Plugin -Leaf) } | Select-Object -Unique
}

# The plugins and plugin sources in config.toml, read by Codex itself. $null when that fails.
function Get-CodexSettings([string]$Node) {
  $cli = Get-Program 'codex'
  if (!$Node -or !$cli) { return $null }
  $seen = Invoke-Program $Node @($Sidebar, $cli, '--settings') 30
  if ($seen.Code -ne 0) { return $null }
  try { return ConvertFrom-JsonText ($seen.Text -split "`n")[0] } catch { return $null }
}

# Whether Codex has the files of a bridge plugin, in whatever version.
function Test-CodexFiles([string]$Key) {
  $short, $market = $Key -split '@'
  $versions = Get-ChildItem -LiteralPath (Join-Path $CodexHome "plugins\cache\$market\$short") -Directory -ErrorAction SilentlyContinue
  return @($versions | Where-Object { Test-Path -LiteralPath (Join-Path $_.FullName 'scripts\mcp.mjs') -PathType Leaf }).Count -gt 0
}

function Test-CodexBridge($Settings) {
  $name = 'Codex 里的桥接插件'
  if (Get-Value $Settings 'isOff') { return New-Result 'codex-bridge-user' $name '异常' 'Codex 的插件功能整个关掉了，没有改动' '要用的话，告诉 Codex：“把 config.toml 里 [features] 下面的 plugins = false 去掉”，再来一次。别的插件也会跟着恢复。' }
  $plugins = Get-Value $Settings 'plugins'
  $isOn = Get-Value $plugins $Bridge
  $old = Get-Keys $plugins | Where-Object { $_ -match $OldBridge -and $plugins[$_] } | Select-Object -First 1
  if ($old) { return New-Result 'codex-bridge-user' $name '异常' "装着旧版 $old，两版不能同时用，没有改动" ('告诉 Codex：“卸掉插件 {0}”，再安装一次。它的数据会留下。' -f $old) }
  $twins = @(Get-Keys $plugins | Where-Object { $_ -like 'multi-agent-bridge@*' -and $_ -cne $Bridge -and $plugins[$_] })
  $twin = $twins | Where-Object { Test-CodexFiles $_ } | Select-Object -First 1
  if ($twins -and !$twin) { return New-Result 'codex-bridge-user' $name '异常' "设置里开着 $($twins[0])，但它没有装好，没有改动" ('告诉 Codex：“卸掉插件 {0}”，再安装一次。想继续用它，就先把它装好。' -f $twins[0]) }
  if ($twin -and $isOn) { return New-Result 'codex-bridge-kept' $name '注意' "和 $twin 同时开着，没有改动" '两份可能互相影响，在 Codex 的插件页面关掉其中一份。' }
  if ($twin) { return New-Result 'codex-bridge-kept' $name '注意' "已经装着 $twin，没有另装一份" '这个来源没有核对过，一般也能用。' }
  if ($isOn -eq $false) { return New-Result 'codex-bridge-user' $name '异常' '装过，但被关掉了，没有改动' '要用的话，在 Codex 的插件页面打开它，或者告诉 Codex：“把 config.toml 里关掉桥接插件的那几行去掉”，再来一次。' }

  $source = Get-Value $Settings 'marketplaces', 'keeveeg'
  $place = [string](Get-Value $source 'source')
  $shared = @(Get-CodexShared $Settings)
  $isSame = Test-SameTree $BridgePlugin $CodexBridge
  $isOwn = if ($source) { (Get-Value $source 'type') -eq 'local' -and (Test-OwnFolder $place $BridgeSource '\pinned\multi-agent-bridge-2.1.1') } else { !$isOn -or $isSame }
  if (!$isOwn) {
    $advice = Get-ReplaceAdvice $shared
    if (!$isOn -or !(Test-CodexFiles $Bridge)) { return New-Result 'codex-bridge-user' $name '异常' '登记过别的来源，但插件没有装好，没有改动' $advice (!$shared) }
    # Codex goes on running a plugin whose source is gone.
    if (!$source) { return New-Result 'codex-bridge-kept' $name '注意' '用的是你原来装的，来源的登记已经没有了，没有改动' "没有核对过，一般也能用。$advice" (!$shared) }
    return New-Result 'codex-bridge-kept' $name '注意' '用的是你原来登记的来源，没有改动' "Codex 重启时可能会自动换成没有核对过的新版本，一般也能用。$advice" (!$shared)
  }
  $fault = if (!$isOn) { '没有安装' }
    elseif (!$source) { '来源的登记不见了' }
    elseif (!(Test-SamePath $place $BridgeSource)) { '登记的来源不是这个工具文件夹，文件夹可能被移动或改名过' }
    elseif (!$isSame) { '插件文件不见了，或者内容和固定的版本不一样' }
  if (!$fault) { return New-Result 'codex-bridge' $name '正常' '固定版 2.1.1' }
  if ($shared) { return New-Result 'codex-bridge-user' $name '异常' "$fault，没有改动" (Get-ReplaceAdvice $shared) }
  return New-Result 'codex-bridge' $name '异常' $fault
}

function Get-CodexShared($Settings) {
  Get-Keys (Get-Value $Settings 'plugins') | Where-Object { $_ -like '*@keeveeg' -and $_ -cne $Bridge }
}

# Where the original files are when an update of an unpacked ZIP was cut off, for old and new ones are mixed
# here then. Once this folder says that it is another version, somebody has put it right by hand.
function Get-Unfinished {
  $was, $name = (Read-Text (Join-Path $Pinned 'update-unfinished.txt')) -split "`n"
  if ($name -and "$(Get-Value (Read-Json (Join-Path $Here $Manifest)) 'version')" -ceq $was -and (Test-Path -LiteralPath (Join-Path $Pinned $name))) { return Join-Path $Pinned $name }
}

# Whether GitHub has a newer version than this folder. Not knowing it is no fault: everything here works
# without. But a script that cannot run is one, for the extension comes from here too.
function Test-Version([string]$Node) {
  $name = '这个文件夹里的协作通道补丁'
  $mine = $ClaudePlugins['opener'].Version
  $origin = Get-Unfinished
  if ($origin) { return New-Result 'version-user' $name '异常' "$mine，但是上次更新没有换完，里面新旧混在一起，没有改动。原来的文件都在 $origin" '再更新一次就会换完：双击“更新.cmd”，或者对 Claude 或 Codex 说：“更新协作通道补丁。”' }
  $seen = if ($Node) { Invoke-Program $Node @((Join-Path $OpenerSource 'codex-review\scripts\update.mjs')) 30 }
  if ($seen.Code -eq 4) { return New-Result 'version' $name '注意' $seen.Text '双击“更新.cmd”，或者对 Claude 或 Codex 说：“更新协作通道补丁。”' }
  if ($seen.Code -eq 0 -and $seen.Text) { return New-Result 'version' $name '正常' $seen.Text }
  if ($seen -and $seen.Code -ne -1) {
    $lines = @($seen.Text -split '\r?\n')
    $why = @(@($lines -cmatch '^\w*Error\b|没有做成') + $lines)[0]
    return New-Result 'version-user' $name '异常' "$mine，但是里面的脚本运行不了，文件可能不完整，没有改动" "请重新下载整个项目，再来一次。它说的是：$why"
  }
  return New-Result 'version' $name '正常' "$mine。没有查 GitHub 上有没有更新的"
}

# Whether the extension runs in an open conversation and finds its section in Claude's sidebar.
function Test-ClaudeSection([string]$Node) {
  $name = 'Claude 侧栏的「协作复核」分区'
  $isOpen = @(Get-ChildItem -Path (Join-Path $ClaudeHome 'sessions\*.json') -File -ErrorAction SilentlyContinue | Where-Object {
      $session = Read-Json $_.FullName
      (Get-Value $session 'entrypoint') -eq 'claude-desktop' -and (Get-Process -Id (Get-Value $session 'pid') -ErrorAction SilentlyContinue).ProcessName -eq 'claude'
    }).Count -gt 0
  if (!$isOpen) { return New-Result 'claude-section' $name '注意' '现在没有打开的 Claude 对话，没有检查' '审核时会自动打开 Claude。想确认的话，在 Claude 的 Code 页打开一个对话，再检查一次。' }
  $answer = Invoke-Program $Node @((Join-Path $LocalPlugins 'codex-review\scripts\ask-claude.mjs'), '--check-section') 35
  if ($answer.Code -eq 0) { return New-Result 'claude-section' $name '正常' $answer.Text }
  if ($answer.Code -eq 3) { return New-Result 'claude-registry' $name '注意' $answer.Text '请检查用户目录下 .local\share\codex-review\registry.json 的可读性和格式。请勿直接清空，修复时不会替你重建登记。' }
  if ($answer.Code -eq 2 -and $answer.Text) {
    $advice = if ($answer.Text -match '隐藏') { '请在 Claude 的 Code 页显示该分区。折叠分区不影响使用。' }
      elseif ($answer.Text -match '重名') { '请保留一个名为“协作复核”的手动分区，其他同名分区可以改名。' }
      elseif ($answer.Text -match '没有找到同名分区') { '在 Claude 的 Code 页对它说：“在侧栏建一个名叫 协作复核 的分区”。' }
      elseif ($answer.Text -match '没有已加载') { '请在 Claude 的 Code 页打开一个对话，再检查一次。' }
      else { '请在 Claude 的 Code 页核对当前账号和分区状态。' }
    return New-Result 'claude-section' $name '注意' $answer.Text $advice
  }
  return New-Result 'claude-section' $name '注意' '没有确认新版扩展和 Claude 分区都可用' '请在 Code 页检查“协作复核”分区是否唯一且可见。若刚更新了插件，正常退出并重新打开 Claude 后再试。'
}

# The adapter changes only the exact upstream 1.0.6. Everything else is left alone.
function Test-Adapter($Plugin) {
  $name = 'Claude 交给 Codex 的任务自动归类'
  if ($Plugin.State -ne '正常') { return New-Result 'adapter-kept' $name '注意' '官方插件不是没改过的 1.0.6，这次没有打补丁，以前打过的可能还在' '不影响审核。只是这些任务可能不会自动进分区，换 Codex 账号后要把 Claude 也重开一次。' }
  switch ($Plugin.Patch) {
    'enabled' { return New-Result 'adapter' $name '正常' '官方插件 1.0.6 已打好补丁' }
    'stock' { return New-Result 'adapter' $name '异常' '官方插件还没有打补丁，或者补丁被还原了' }
    'previous' { return New-Result 'adapter' $name '异常' '补丁是旧的，或者只打了一部分' }
  }
  return New-Result 'adapter-unknown' $name '注意' '没有查成，不知道官方插件打没打补丁' '安装或修复一次，再重新检查。'
}

function Test-CodexSection([string]$Node) {
  $name = 'Codex 侧栏的「协作复核」分区'
  $cli = Get-Program 'codex'
  if (!$cli) { return New-Result 'section-cli' $name '注意' '找不到 Codex 命令行，没有检查' '打开一次 Codex 桌面版，再重新检查。' }
  $seen = Invoke-Program $Node @($Sidebar, $cli) 20
  switch ($seen.Code) {
    0 { return New-Result 'section' $name '正常' $seen.Text }
    3 { return New-Result 'section-outside' $name '注意' $seen.Text '手动移出的可以忽略。需要整理时，在侧栏把这些任务移入“协作复核”。不用重新提交审核。' }
    4 { return New-Result 'section' $name '异常' '还没有这个分区' }
  }
  return New-Result 'section-unknown' $name '注意' $(if ($seen.Text) { $seen.Text } else { '没有读到分区信息' }) '请确认 Codex 侧栏里恰好有一个名为“协作复核”的分区。不会自动改名或移走现有聊天。'
}

# The user has to accept this folder in Claude once. A trusted parent counts, as it does for Claude.
function Test-Desk {
  $name = 'Claude 的“审核台”文件夹'
  $projects = Get-Value (Read-Json (Join-Path $env:USERPROFILE '.claude.json')) 'projects'
  if ($projects -is [Collections.IDictionary]) {
    foreach ($path in $projects.Keys) {
      if ((Get-Value $projects[$path] 'hasTrustDialogAccepted') -ne $true) { continue }
      if ("$Desk\".StartsWith($path.Replace('/', '\').TrimEnd('\') + '\', [StringComparison]::OrdinalIgnoreCase)) { return New-Result 'desk' $name '正常' '已信任' }
    }
  }
  return New-Result 'desk' $name '注意' '还没有被 Claude 信任，审核新项目时会停在提示上' ('在 Claude 的 Code 页新开一个对话，文件夹选 {0}，弹出提示时点“信任”。' -f $Desk)
}

# What an app sees that is opened from the desktop. This script can have more, from whoever runs it.
function Get-WindowsVariable([string]$Name) { 'User', 'Machine' | ForEach-Object { [Environment]::GetEnvironmentVariable($Name, $_) } | Where-Object { $_ } | Select-Object -First 1 }

# What older versions of the bridge left behind. It refuses to work while their records lie beside
# its own. But someone may have kept that folder in use on purpose, by a variable or a link: such a
# folder is never moved, and the bridge's own code says whether it can work that way.
function Test-OldData([string]$Node) {
  $name = '旧版残留'
  $found = @($OldData | Where-Object { Test-Path -LiteralPath $_ })
  $variables = 'MULTI_AGENT_BRIDGE_STATE_DIR', 'CLAUDE_CODEX_BRIDGE_STATE_DIR', 'CODEX_CLAUDE_BRIDGE_STATE_DIR'
  # One set after this window was opened counts too: the apps will see it.
  foreach ($one in $variables) { if (![Environment]::GetEnvironmentVariable($one)) { [Environment]::SetEnvironmentVariable($one, (Get-WindowsVariable $one)) } }
  # Claude hands on what its settings name, to this script as well. Codex does not see that: it goes by Windows, or by the usual place.
  $own = Get-Value (Read-Json $ClaudeSettings) 'env'
  $apart = @($variables | Where-Object {
      $one, $other = (Get-Value $own $_), [string](Get-WindowsVariable $_) | ForEach-Object { if ($_) { $_ } else { $BridgeData } }
      $null -ne (Get-Value $own $_) -and !(Test-SamePath $one $other)
    })
  if ($apart) { return New-Result 'old-user' $name '异常' "Claude 的 settings.json 里用 $($apart -join '、') 指定了桥接插件的数据位置，Codex 用的不是那里，两边对不上，没有改动" '两边都用默认位置的话，告诉 Claude：“把 settings.json 的 env 里这个变量去掉”。想用指定的位置，就把同样的变量也设成 Windows 的用户环境变量。再来一次。' }
  foreach ($one in $variables) { if ((Get-Value $own $one) -and ![Environment]::GetEnvironmentVariable($one)) { [Environment]::SetEnvironmentVariable($one, (Get-Value $own $one)) } }
  $set = @($variables | Where-Object { [Environment]::GetEnvironmentVariable($_) })
  if (!$found -and !$set) { return New-Result 'old' $name '正常' '没有' }
  $isChosen = $set -or ($found + $BridgeData | Where-Object { (Get-Item -LiteralPath $_ -Force -ErrorAction SilentlyContinue).LinkType })
  if (!$isChosen) { return New-Result 'old' $name '异常' '有旧版桥接插件的数据目录，新版会拒绝收发' }
  # The bridge refuses a variable of its old names too, also when no old folder is there.
  $what = if ($found) { '旧版桥接插件的数据目录还在，你用环境变量或链接指定了位置' } else { "你用环境变量 $($set -join '、') 指定了桥接插件的数据位置" }
  if (!$Node -or !(Test-Upstream $Upstream[0])) { return New-Result 'old-kept' $name '注意' "$what，没有改动" '新版能不能用它，安装时会再看一次。' }
  $ask = 'import{pathToFileURL as u}from''node:url'';(await import(u(process.argv[1]))).defaultStateDir()'
  if ((Invoke-Program $Node @('--input-type=module', '-e', $ask, (Join-Path $BridgePlugin 'lib\state-directory.mjs')) 12).Code -eq 0) { return New-Result 'old' $name '正常' $(if ($found) { '旧版的数据目录还在用，是你自己指定的' } else { '没有。数据放在哪里是你自己指定的' }) }
  return New-Result 'old-user' $name '异常' "$what，新版这样会拒绝收发，没有改动" '告诉 Claude：“照 multi-agent-bridge 的升级说明，处理旧的数据目录”，再安装一次。'
}

function Test-Rules {
  $name = '两边的协作规则'
  $files = @{ Side = 'Claude'; Path = $ClaudeRules }, @{ Side = 'Codex'; Path = $CodexRules }
  if (![string]::IsNullOrWhiteSpace((Read-Text $CodexOverride))) {
    return New-Result 'rules-user' $name '异常' "有 $CodexOverride 时，Codex 只读它，不读 AGENTS.md，规则写进去也不起作用，没有改动" '告诉 Codex：“把 AGENTS.override.md 的内容并进 AGENTS.md，原文件改个名字留着”，再安装一次。'
  }
  $busy = @($files | Where-Object { (Get-ReadFault $_.Path) -eq 'busy' } | ForEach-Object { $_.Path })
  if ($busy) { return New-Result 'rules-user' $name '异常' "$($busy -join ' 和 ') 现在读不出来，没有改动" '可能有别的程序正在用它，或者没有读取它的权限。关掉那个程序，再来一次。' }
  $unreadable = @($files | Where-Object { (Get-ReadFault $_.Path) -eq 'encoding' } | ForEach-Object { $_.Path })
  if ($unreadable) { return New-Result 'rules-user' $name '异常' "$($unreadable -join ' 和 ') 不是 UTF-8 编码，没有改动" '告诉 Claude：“把这个文件转成 UTF-8，内容不变”，再安装一次。' }
  foreach ($file in $files) { $file.Text = Read-Text $file.Path; $file.Block = Get-RuleBlock $file.Text }
  $torn = @($files | Where-Object { $null -eq $_.Block } | ForEach-Object { $_.Path })
  if ($torn) { return New-Result 'rules-user' $name '异常' "$($torn -join ' 和 ') 里，这个工具写的开头和结尾标记对不上，没有改动" '告诉 Claude：“把协作通道补丁写的那一节连同 codex-claude-channel 标记删掉，别的内容不动”，再安装一次。' }
  # A section of that name outside the marks was written by the user, or by another tool.
  # Markdown has a few ways to write a heading: moved in a little, closed with #, underlined, in bold.
  $title = '[*_`]*' + [regex]::Escape($Section) + '[*_`]*[ \t]*'
  $heading = "(?m)^ {0,3}(?:#{1,6}[ \t]+$title#*[ \t]*|$title\r?\n {0,3}(?:=+|-+)[ \t]*)\r?$"
  $theirs = @($files | Where-Object { [regex]::Replace($_.Text, $RuleBlock, '') -match $heading } | ForEach-Object { $_.Path })
  if ($theirs) { return New-Result 'rules-user' $name '异常' ('{0} 里已经有另一套“{1}”，没有改动' -f ($theirs -join ' 和 '), $Section) '它不是这个工具写的。想用这个工具的规则，先把原来那一节改个标题或者删掉，再安装一次。' }
  $mute = @($files | Where-Object { $_.Block -and !(Test-SendCommand $_.Block) } | ForEach-Object { $_.Path })
  if ($mute) { return New-Result 'rules-user' $name '异常' ('{0} 里的送审命令不见了或者被改过，说“审核”不起作用，没有改动' -f ($mute -join ' 和 ')) '想恢复的话，告诉 Claude：“把协作通道补丁写的那一节连同标记删掉，别的内容不动”，再安装一次。' }
  $absent = @($files | Where-Object { !$_.Block } | ForEach-Object { $_.Side })
  if ($absent) { return New-Result 'rules' $name '异常' "$($absent -join ' 和 ') 这边没有协作规则" }
  if ($files | Where-Object { (Update-RulePlace $_.Block) -cne $_.Block }) { return New-Result 'rules' $name '异常' '里面写的工具位置不是这个文件夹，文件夹可能被移动或改名过' }
  if ($files[0].Block -cne $files[1].Block) { return New-Result 'rules-kept' $name '注意' '两边内容不一样，不会自动覆盖' '告诉 Claude 或 Codex 以哪一边为准，让它同步。' }
  if ($files[0].Block -ine (Get-RuleBlock (Read-Text $RuleTemplate).Replace('{{TOOL}}', $Here))) { return New-Result 'rules' $name '正常' '都在，两边相同。和自带的写法不一样，是你改过，或者这个工具更新过，只核对了送审命令还在' }
  return New-Result 'rules' $name '正常' '都在，内容相同'
}

function Test-Channel {
  $node = Get-Program 'node'
  $version = if ($node) { (Invoke-Program $node @('--version') 20).Text } else { '' }
  $isFit = $version -match '^v(\d+)\.' -and [int]$Matches[1] -ge 20
  # GitHub is asked once, also when this runs again after a repair.
  if (!$script:Newest) { $script:Newest = Test-Version $(if ($isFit) { $node }) }
  $script:Newest

  if ($isFit) { New-Result 'node' 'Node 运行环境' '正常' $version }
  else { New-Result 'node' 'Node 运行环境' '异常' $(if ($version) { "版本太旧：$version" } else { '找不到 node' }) '安装 Node.js 20 或更高的长期支持版（https://nodejs.org），再重启 Claude 和 Codex。Codex 自带的那一份不算，Claude 用不到它。' }

  $odd = @($Upstream | Where-Object { !(Test-Upstream $_) })
  $added = @($odd | ForEach-Object { Get-Added $_ })
  if ($added) { New-Result 'pinned-user' '第三方插件的固定版本' '异常' "pinned 文件夹里另外加了别的插件（$($added -join '、')），重新下载会让它们用不了，没有改动" '告诉 Claude：“把 pinned 里我自己加的插件移到别的文件夹，从那里重新登记，原来那里的两份 marketplace.json 里也去掉它”，再安装一次。用不着的可以直接删掉，清单里同样要去掉。' }
  elseif ($odd) { New-Result 'pinned' '第三方插件的固定版本' '异常' "还没有下载，或者内容和核对过的不一样：$(@($odd | ForEach-Object Repo) -join '、')" }
  else { New-Result 'pinned' '第三方插件的固定版本' '正常' '都在 pinned 文件夹里' }

  $codex = Get-CodexSettings $node
  if ($codex) { Test-CodexBridge $codex }
  elseif (!(Get-Program 'codex')) { New-Result 'codex-files' 'Codex 的设置' '异常' '找不到 Codex 命令行，读不了' '安装 Codex 桌面版，登录并打开一次，再重新检查。' }
  elseif (!$node) { New-Result 'codex-files' 'Codex 的设置' '异常' '没有 Node，读不了' '先装好 Node.js，再检查一次。' }
  else { New-Result 'codex-files' 'Codex 的设置' '异常' 'Codex 读不出来，可能是设置文件坏了' '先重新检查一次。还是这样，就让 Codex 或 Claude 检查 .codex\config.toml，再看看 codex 命令是不是太旧。修复工具不会动它们。' }

  $damaged = @($ClaudeSettings, $Installed, $Known | Where-Object { Test-Damaged $_ } | ForEach-Object { Split-Path $_ -Leaf })
  if ($damaged) {
    New-Result 'claude-files' 'Claude 的设置文件' '异常' "$($damaged -join '、') 的内容坏了，读不出来" '告诉 Claude：“修好 .claude 文件夹里坏掉的设置文件”，再重新检查。修复工具不会动它。'
  } else {
    $list = Get-ClaudeList
    Confirm-Loaded (Test-ClaudePlugin 'claude-bridge') $list
    $plugin = Confirm-Loaded (Test-ClaudePlugin 'claude-official' $node) $list $node
    $plugin

    # The official plugin starts Codex by this name. What an old npm package left behind has it too, and
    # one from before app-server answers with its general help, without an error.
    $command = (Get-Command codex -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1).Source
    $runs = $command -and $(try { $seen = Invoke-Program $command @('app-server', '--help') 20; $seen.Code -eq 0 -and $seen.Text -match 'app-server' } catch { $false })
    if ($runs) { New-Result 'codex-command' 'codex 命令' '正常' $command }
    elseif ($command) { New-Result 'codex-command-user' 'codex 命令' '注意' "$command 运行不了，或者版本太旧，没有改动" ($OneWayOnly + '用 npm 装过 Codex 的，先运行 npm uninstall -g @openai/codex，再安装一次。') }
    else { New-Result 'codex-command' 'codex 命令' '异常' '找不到，Claude 里 /codex: 开头的命令用不了' }

    $opener = Confirm-Loaded (Test-ClaudePlugin 'opener') $list
    $opener
    if ($node -and $opener.State -eq '正常') { Test-ClaudeSection $node }
    Test-Desk
    # A plugin that is missing, switched off or broken has a line of its own that says so.
    if ($node -and $plugin.State -ne '异常' -and $plugin.Id -ne 'claude-official-user') { Test-Adapter $plugin }
    if ($node) { Test-CodexSection $node }

    $settings = Read-Json $ClaudeSettings
    $options = Get-Value $settings 'pluginConfigs'
    $isRefused = Get-Keys $options | Where-Object { $_ -like 'multi-agent-bridge@*' -and (Get-Value $options $_, 'options', 'receivePeerMessages') -eq $false }
    if ($isRefused -or (Get-Value $settings 'crossSessionInbound') -in 'hold', 'refuse') {
      New-Result 'inbound' 'Claude 接收开关' '注意' '被关掉了，打开着的 Claude 对话可能收不到 Codex 的消息' '不是有意关闭的话，让 Claude 帮你打开。'
    } else { New-Result 'inbound' 'Claude 接收开关' '正常' '开着' }
  }

  Test-Rules

  Test-OldData $node
}

function Show-Result($Results) {
  Write-Host ''
  foreach ($item in $Results) {
    $color = switch ($item.State) { '正常' { 'Green' } '注意' { 'Yellow' } default { 'Red' } }
    Write-Host ('  [{0}] ' -f $item.State) -ForegroundColor $color -NoNewline
    Write-Host ('{0}：{1}' -f $item.Name, $item.Detail)
    if ($item.Advice) { Write-Host ('         ' + $item.Advice) -ForegroundColor DarkGray }
  }
}

#endregion
#region Repair

# What has to be settled first. Until then nothing is changed.
function Get-Blocker($Results, [bool]$MayReplace) {
  foreach ($item in $Results) {
    if ($item.State -ne '异常' -or $item.Id -notmatch '^(node|claude-files|codex-files)$|-user$') { continue }
    if (!$MayReplace -or !$item.CanReplace) { "$($item.Name)：$($item.Detail)。$($item.Advice)" }
  }
  if (!(Get-Program 'git')) { 'Git：从 https://git-scm.com 安装。Codex 自带的那一份不算' }
  $claude = Get-Program 'claude'
  $seen = if ($claude) { try { Invoke-Program $claude @('plugin', 'marketplace', 'list') 60 } catch { } } # Not fully downloaded yet, for one.
  if (!$seen) { 'Claude 桌面版：安装并登录，打开一次 Code 页，等它准备好' + $(if ($claude) { "。都做过了还这样，就是 $claude 坏了，要重新装好。它是另外装的命令行版时，也可以卸掉" }) }
  # What it says itself can quote a line of the settings, so that is not shown.
  elseif ($seen.Code -ne 0) { 'Claude 读不出自己的设置，可能是设置文件坏了。让 Claude 检查 .claude 里的 settings.json，还有 plugins 文件夹里的 installed_plugins.json 和 known_marketplaces.json' }
}

# What was only just written can still be held by a virus scanner, which lets go after a moment.
function Move-Written([string]$From, [string]$To) {
  for ($try = 1; ; $try++) {
    try {
      # A file takes the place of another in one go, or that one stays as it is. One that is read-only would always stay.
      # Not every disk can do that, and some programs let others write to the file they have open, but not replace it.
      if (Test-Path -LiteralPath $To -PathType Leaf) {
        [IO.File]::SetAttributes($To, 'Normal')
        try { [IO.File]::Replace($From, $To, [NullString]::Value) } catch { [IO.File]::Copy($From, $To, $true) }
      }
      else { Move-Item -LiteralPath $From -Destination $To }
      return
    } catch { if ($try -ge 5) { throw } }
    Start-Sleep -Seconds 1
  }
}

# Downloads one third-party plugin at its pinned commit. The folder appears only when it is complete.
function Save-Upstream($Item) {
  $git = Get-Program 'git'
  $clone = "$($Item.Folder).git-$Stamp"
  $new = "$($Item.Folder).new-$Stamp"
  try {
    $plugin = Join-Path $new $Item.Plugin
    $null = New-Item -ItemType Directory -Path (Split-Path $plugin -Parent) -Force
    # The same bytes on every computer, whatever its own line-ending setting.
    $result = Invoke-Online $git @('-c', 'init.defaultRefFormat=files', '-c', 'core.autocrlf=false', '-c', 'core.eol=lf', '-c', 'core.longpaths=true', '-c', 'advice.detachedHead=false',
      'clone', '--quiet', '--depth', '1', '--branch', $Item.Tag, "https://github.com/$($Item.Repo).git", $clone) 300 $clone
    if ($result.Code -ne 0) { throw "下载 $($Item.Repo)：$(@($result.Text -split "`n" | Where-Object { $_.Trim() }) | Select-Object -Last 1)。网络恢复后再来一次" }
    # A clone of a tag names its commit here, in the format asked for above. Git itself refuses to
    # say so in a folder whose owner it doubts.
    if ((Read-Text (Join-Path $clone '.git\HEAD')).Trim() -cne $Item.Commit) { throw "$($Item.Repo) 的 $($Item.Tag) 不是核对过的提交，没有使用" }
    Move-Written (Join-Path $clone $Item.From) $plugin
    Copy-Item -LiteralPath (Join-Path $clone 'LICENSE') -Destination $new
    if ($Item.Folder -eq $BridgeSource) { Write-BridgeCatalog $new }
    if (!(Test-Upstream $Item $new)) { throw "$($Item.Repo) 下载的内容和核对过的不一样，没有使用" }
    $old = "$($Item.Folder).bak-channel-$Stamp"
    if (Test-Path -LiteralPath $Item.Folder) { Move-Written $Item.Folder $old }
    # Claude runs the bridge from here, so the old one comes back when the new one cannot take its place.
    try { Move-Written $new $Item.Folder } catch { if (Test-Path -LiteralPath $old) { Move-Written $old $Item.Folder }; throw }
  } finally { foreach ($folder in $clone, $new) { if (Test-Path -LiteralPath $folder) { Remove-Item -LiteralPath $folder -Recurse -Force -ErrorAction SilentlyContinue } } }
}

function Save-AllUpstream {
  $odd = @($Upstream | Where-Object { !(Test-Upstream $_) })
  $added = @($odd | ForEach-Object { Get-Added $_ })
  if ($added) { throw "pinned 文件夹里另外加了别的插件（$($added -join '、')），重新下载会让它们用不了，没有动。先把它们移到别的文件夹" }
  foreach ($item in $odd) {
    Write-Host "  下载 $($item.Repo) $($item.Tag)…" -ForegroundColor Cyan
    Save-Upstream $item
  }
}

# The released version to update to: the one the user said yes to, or else the newest. Only a tag like
# v1.2.0 is a release. What else lies on the main branch may not be ready.
function Get-Release([string]$Git, [string]$Wanted) {
  $seen = Invoke-Online $Git @('ls-remote', '--tags', '--refs', $Repository, 'v*') 60
  if ($seen.Code -ne 0) { throw "从 GitHub 查版本没有查成。网络不通的话，过一会儿再来一次。Git 说的是：$($seen.Text)" }
  $all = @([regex]::Matches($seen.Text, '(?m)^[0-9a-f]{40,64}\trefs/tags/v(\d{1,4}\.\d{1,4}\.\d{1,4})\r?$') | ForEach-Object { $_.Groups[1].Value })
  if (!$all) { throw 'GitHub 上还没有发布过版本' }
  if (!$Wanted) { return $all | Sort-Object { [version]$_ } | Select-Object -Last 1 }
  if ($Wanted -notin $all) { throw "GitHub 上没有发布过 $Wanted" }
  return $Wanted
}

# Brings this folder to a released version, and says whether that changed anything in it. Git can tell
# what the user changed in a clone, and that is never overwritten. In an unpacked ZIP nobody can, so the
# old files are kept. When a file cannot be written, the ones before it go back.
function Update-Folder([string]$Wanted) {
  $git = Get-Program 'git'
  if (!$git) { throw '找不到 Git，请从 https://git-scm.com 安装。Codex 自带的那一份不算' }
  $env:GIT_TERMINAL_PROMPT = '0'; $env:GCM_INTERACTIVE = 'never' # What is fetched here is public, so nobody has to log in.
  # Many VPN programs set only the proxy of Windows, and Git does not look there.
  if (!$env:HTTPS_PROXY -and !$env:ALL_PROXY) {
    $proxy = [Net.WebRequest]::GetSystemWebProxy().GetProxy('https://github.com')
    if ($proxy -and $proxy.Host -ne 'github.com') { $env:HTTPS_PROXY = $proxy.AbsoluteUri.TrimEnd('/') }
  }
  $version = Get-Release $git $Wanted
  $before = Get-Value (Read-Json (Join-Path $Here $Manifest)) 'version'
  if (Test-Path -LiteralPath (Join-Path $Here '.git')) { $isNew = Update-Clone $git $version }
  else { $isNew = [version]$version -gt [version]$before; if ($isNew) { Update-Unpacked $git $version $before } }
  $after = Get-Value (Read-Json (Join-Path $Here $Manifest)) 'version'
  Write-Host $(if ($isNew) { "从 $before 更新到了 $after，接着安装。" }
    elseif ($after -ceq $version) { "这个文件夹里已经是 $version，没有换文件。接着看装得对不对。" }
    else { "这个文件夹里是 $after，不用换成 $version。接着看装得对不对。" }) -ForegroundColor Green
  return $isNew
}

function Update-Clone([string]$Git, [string]$Version) {
  # Git doubts a folder that another account of Windows made, so it is told that this one is meant. Its own
  # settings and hooks count then too. Whoever could write those could write this script as well.
  $place = $Here.Replace('\', '/')
  $own = '-c', "safe.directory=$place", '-c', 'core.quotepath=false', '-c', 'core.safecrlf=false'
  # The names of files come with a zero behind each. What Git has to remark besides comes after the last one.
  $list = { param([string[]]$What)
    $seen = Invoke-Program $Git ($own + @('diff', '-z', '--name-only', '--no-renames') + $What) 60
    if ($seen.Code -ne 0) { throw "Git 读不了这个文件夹：$($seen.Text)" }
    $seen.Text.Substring(0, $seen.Text.LastIndexOf([char]0) + 1) -split [char]0 | Where-Object { $_ }
  }
  # What lies in the folder and what was set aside for the next commit can differ from each other.
  $change = { @(& $list '--diff-filter=a', 'HEAD') + @(& $list '--cached', '--diff-filter=a', 'HEAD') | Select-Object -Unique }

  # A clone can hold the last commit alone, and nobody can tell from that which is ahead. So all its history
  # comes along. Git locks such a clone for that, and the lock stays behind when it is cut off.
  $all = @(if (Test-Path -LiteralPath (Join-Path $Here '.git\shallow')) { '--depth=2147483647' })
  $got = Invoke-Online $Git ($own + @('fetch', '--quiet', '--no-tags') + $all + @($Repository, "refs/tags/v$Version")) 300 (Join-Path $Here '.git\shallow.lock')
  if ($got.Code -ne 0) { throw "从 GitHub 取 $Version 没有取成。网络不通的话，过一会儿再来一次。Git 说的是：$($got.Text)" }
  $commit = [regex]::Match((Invoke-Program $Git ($own + @('rev-parse', '--verify', '--quiet', 'FETCH_HEAD^{commit}')) 60).Text, '^[0-9a-f]{40,64}').Value
  $written = (Invoke-Program $Git ($own + @('show', "${commit}:$Manifest")) 60).Text
  if (!$commit -or [regex]::Match($written, '"version":\s*"([^"]*)"').Groups[1].Value -cne $Version) { throw "GitHub 上标着 $Version 的那一版，里面写的不是这个版本号，没有使用" }
  # Which of the two is ahead. Git calls this folder up to date as well when it has commits of the user's on top.
  $isIn = { param($One, $Other)
    $seen = Invoke-Program $Git ($own + @('merge-base', '--is-ancestor', $One, $Other)) 60
    if ($seen.Code -notin 0, 1) { throw "Git 读不了这个文件夹：$($seen.Text)" }
    $seen.Code -eq 0
  }
  if (& $isIn $commit 'HEAD') {
    if (!(& $isIn 'HEAD' $commit)) { Write-Host "  这个文件夹里除了 $Version，后面还有别的提交，都没有动。接着装的是文件夹里现有的内容。" -ForegroundColor Yellow }
    return $false
  }
  if (!(& $isIn 'HEAD' $commit)) { throw "这个文件夹和 GitHub 上的 $Version 接不上，多半是里面有你自己的提交，所以没有动" }

  $changed = @(& $change)
  if ($changed) {
    $quoted = @($place) + $changed | ForEach-Object { "'$($_.Replace("'", "''"))'" }
    throw "这个文件夹里有文件被改过，更新会盖掉它们，所以没有动：$($changed -join '、')。不要这些改动的话，运行 git -c safe.directory=$($quoted[0]) -C $($quoted[0]) checkout HEAD -- $($quoted[1..$changed.Count] -join ' ') 还原，再来一次"
  }
  # Files of the user's that the new version has as well. Git would overwrite the ones it was told to ignore.
  $added = @(& $list '--diff-filter=A', 'HEAD', $commit)
  $theirs = @($added | Where-Object { Test-Path -LiteralPath (Join-Path $Here $_) })
  if ($theirs) { throw "新版里也有同名的文件，更新会盖掉你的，所以没有动：$($theirs -join '、')。把它们改个名字或者移到别处，再来一次" }

  $merged = Invoke-Program $Git ($own + @('merge', '--quiet', '--ff-only', '--no-overwrite-ignore', $commit)) 120
  if ($merged.Code -eq 0) { return $true }
  # Git stops at a file that is in use and leaves the ones before it changed.
  $half = @(& $change)
  if ($half) { $null = Invoke-Program $Git ($own + @('checkout', 'HEAD', '--') + $half) 60 }
  foreach ($name in $added) { Remove-Item -LiteralPath (Join-Path $Here $name) -Force -ErrorAction SilentlyContinue }
  # It can have noted the new files already. The next update would take that for files the user deleted.
  if ($added) { $null = Invoke-Program $Git ($own + @('reset', '--quiet', 'HEAD', '--') + $added) 60 }
  Assert-PutBack (@(& $change) + @($added | Where-Object { Test-Path -LiteralPath (Join-Path $Here $_) })) $merged.Text
}

function Update-Unpacked([string]$Git, [string]$Version, [string]$Before) {
  $new = Join-Path $Pinned "update-$Stamp-$PID"; $old = Join-Path $Pinned "before-update-$Stamp-$PID"
  # Cut off the last time, this folder is a mixture already, and what the user had is in the copy from then.
  $mark = Join-Path $Pinned 'update-unfinished.txt'; $first = Get-Unfinished; $origin = if ($first) { $first } else { $old }
  $isKept = $isCut = $false
  try {
    $long = '-c', 'core.longpaths=true'
    $got = Invoke-Online $Git ($long + @('clone', '--quiet', '--no-checkout', $Repository, $new)) 300 $new
    if ($got.Code -eq 0) { $got = Invoke-Program $Git ($long + @('-c', "safe.directory=$($new.Replace('\', '/'))", '-C', $new, 'reset', '--quiet', '--hard', "refs/tags/v$Version")) 60 }
    if ($got.Code -ne 0) { throw "从 GitHub 取 $Version 没有取成。网络不通的话，过一会儿再来一次。Git 说的是：$($got.Text)" }
    if ((Get-Value (Read-Json (Join-Path $new $Manifest)) 'version') -cne $Version) { throw "GitHub 上标着 $Version 的那一版，里面写的不是这个版本号，没有使用" }
    $null = New-Item -ItemType Directory -Path $old -Force
    Get-ChildItem -LiteralPath $Here -Force | Where-Object Name -notin 'pinned', 'work' | Copy-Item -Destination $old -Recurse -Force
    # The file with the version comes last. So this folder counts as the old version until it is complete, and
    # until just before that it is the old script that updates it again: the new one may ask for a file that is not there yet.
    $names = @([IO.Directory]::EnumerateFiles($new, '*', 'AllDirectories') | ForEach-Object { $_.Substring($new.Length + 1).Replace('\', '/') } | Where-Object { !$_.StartsWith('.git/') } | Sort-Object { $_ -eq $Manifest }, { $_ -eq 'check-channel.ps1' }, { $_ })
    $done = @()
    if (!$first) { [IO.File]::WriteAllText($mark, "$Before`n$(Split-Path $old -Leaf)") }
    $isKept = $isCut = $true # Ctrl+C can come at any moment from here on. It runs the finally below, but no catch.
    try {
      foreach ($name in $names) {
        $null = New-Item -ItemType Directory -Path (Split-Path (Join-Path $Here $name) -Parent) -Force
        Move-Written (Join-Path $new $name) (Join-Path $Here $name)
        $done += $name
      }
    } catch {
      $why = "${name}：$($_.Exception.GetBaseException().Message)"
      # The one it stopped at is most often as it was. It can be gone as well, or written half-way. One that nobody may read is as it was.
      try { if (!(Test-Path -LiteralPath (Join-Path $Here $name)) -or (Read-Text (Join-Path $Here $name)) -cne (Read-Text (Join-Path $old $name))) { $done += $name } } catch { }
      $left = @(foreach ($name in $done) {
          $now = Join-Path $Here $name; $was = Join-Path $old $name
          try { if (Test-Path -LiteralPath $was) { Copy-Item -LiteralPath $was -Destination $now -Force } elseif (Test-Path -LiteralPath $now) { Remove-Item -LiteralPath $now -Force } } catch { $name }
        })
      $isKept = [bool]$left; $isCut = $false
      if (!$left -and !$first) { Remove-Item -LiteralPath $mark -Force -ErrorAction SilentlyContinue }
      Assert-PutBack $left $why "，原来的都在 $origin" ([bool]$first)
    }
    $isCut = $false
    Remove-Item -LiteralPath $mark -Force -ErrorAction SilentlyContinue
    # Without the records of Git the folder is complete too, and is updated like this once more.
    try { Move-Written (Join-Path $new '.git') (Join-Path $Here '.git') } catch { }
  } finally {
    foreach ($folder in @($new) + @(if (!$isKept) { $old })) { if (Test-Path -LiteralPath $folder) { Remove-Item -LiteralPath $folder -Recurse -Force -ErrorAction SilentlyContinue } }
    if ($isCut) { Write-Host "  还没有换完，文件夹里新旧混在一起。原来的文件都在 $origin。再更新一次就会换完" -ForegroundColor Yellow }
  }
  # What one that was cut off had downloaded is of no use any more.
  Get-ChildItem -LiteralPath $Pinned -Directory | Where-Object Name -match '^update-\d{8}-\d{6}-\d+$' | ForEach-Object { Remove-Item -LiteralPath $_.FullName -Recurse -Force -ErrorAction SilentlyContinue }
  Write-Host ("  原来的文件留在 $origin" + $(if ($first) { "。上次没有换完，这次更新之前的样子留在 $old" })) -ForegroundColor Cyan
}

# Ends an update that stopped half-way, and says what is left of it.
function Assert-PutBack([string[]]$Left, [string]$Why, [string]$Where = '', [bool]$WasMixed = $false) {
  $why = "换文件的时候停下了：$($Why.TrimEnd('。', '.'))。"
  if (!$Left -and !$WasMixed) { throw $why + '已经换过的都换回去了。有程序正在用这个文件夹里的文件，就先关掉它，再来一次' }
  $script:IsHalf = $true
  throw $why + $(if ($Left) { "这几个文件没能换回去：$($Left -join '、')" } else { '这次换过的都换回去了，但是上次没有换完，文件夹里还是新旧混在一起' }) + "$Where。先关掉正在用这个文件夹里文件的程序，再来一次"
}

# Upstream's own Codex catalogue follows its main branch, so Codex would fetch new code by
# itself. These two name only the copy beside them. The digest covers them, so not a byte may vary.
function Write-BridgeCatalog([string]$Root) {
  $catalogs = @{
    '.claude-plugin' = '{"name":"keeveeg","owner":{"name":"KeeVeeG"},"plugins":[{"name":"multi-agent-bridge","source":"./plugins/multi-agent-bridge"}]}'
    '.agents\plugins' = '{"name":"keeveeg","plugins":[{"name":"multi-agent-bridge","source":{"source":"local","path":"./plugins/multi-agent-bridge"},"policy":{"installation":"AVAILABLE","authentication":"ON_INSTALL"},"category":"Productivity"}]}'
  }
  foreach ($place in $catalogs.Keys) {
    $folder = New-Item -ItemType Directory -Path (Join-Path $Root $place) -Force
    [IO.File]::WriteAllText((Join-Path $folder.FullName 'marketplace.json'), $catalogs[$place])
  }
}

# Appends a folder to the user's PATH and leaves the variables already written there unexpanded.
# Returns $true when the stored PATH changed.
function Add-UserPath([string]$Folder, [string]$KeyName = 'Environment') {
  if (!($env:Path -split ';' | Where-Object { Test-SamePath $_ $Folder })) { $env:Path = "$env:Path;$Folder" }
  # The registry belongs to the real user, also when this runs with another profile folder.
  if ($env:USERPROFILE -ne [Environment]::GetFolderPath('UserProfile')) { return $false }
  $key = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey($KeyName, $true)
  try {
    $old = [string]$key.GetValue('Path', '', 'DoNotExpandEnvironmentNames')
    if ($old -split ';' | Where-Object { Test-SamePath ([Environment]::ExpandEnvironmentVariables($_)) $Folder }) { return $false }
    # It stays the kind of value it was, so nothing already in it changes its meaning.
    $kind = 'ExpandString'
    if ($old) {
      $kind = $key.GetValueKind('Path')
      $null = New-Item -ItemType Directory -Path (Join-Path $ShareRoot 'codex-review') -Force
      [IO.File]::WriteAllText((Join-Path $ShareRoot "codex-review\user-path.bak-channel-$Stamp.txt"), $old)
    }
    $key.SetValue('Path', $(if (!$old -or $old.EndsWith(';')) { "$old$Folder" } else { "$old;$Folder" }), $kind)
    return $true
  } finally { $key.Dispose() }
}

# A small codex.exe that always starts the version bundled with the Codex desktop app.
function Install-CodexCommand {
  $bin = Join-Path $env:USERPROFILE '.local\bin'
  $target = Join-Path $bin 'codex.exe'
  if (!(Test-Path -LiteralPath $target)) {
    $compiler = Join-Path $env:SystemRoot 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
    if (!(Test-Path -LiteralPath $compiler)) { throw '补 codex 命令：系统里没有 .NET Framework 编译器。可以先运行 npm install -g @openai/codex' }
    $null = New-Item -ItemType Directory -Path $bin -Force
    $new = Join-Path $bin "codex-$Stamp.exe"
    $built = Invoke-Program $compiler @('-nologo', "-out:$new", $Shim) 60
    if ($built.Code -ne 0 -or !(Test-Path -LiteralPath $new)) { throw "补 codex 命令：$($built.Text)" }
    Move-Written $new $target
  }
  # Removing a variable that was never there still tells running programs to read the list again.
  if (Add-UserPath $bin) { [Environment]::SetEnvironmentVariable("codex-claude-channel-$([guid]::NewGuid())", $null, 'User') }
}

# Runs one plugin command and ends the repair when it fails.
function Invoke-Plugin([string]$Program, [string]$What, [string[]]$Arguments, [switch]$Online) {
  $all = @('plugin') + $Arguments
  $result = if ($Online) { Invoke-Online $Program $all 120 } else { Invoke-Program $Program $all }
  if ($result.Code -eq 0) { return }
  $reason = (@($result.Text -split "`n" | Where-Object { $_.Trim() }) | Select-Object -Last 2) -join ' '
  $reason = $reason -replace '(?i)([\w-]*(?:token|key|secret|password)[\w-]*["'']?\s*[=:]\s*)\S+', '$1…' -replace '://[^/\s@]+@', '://…@'
  if ($reason -match 'os error (5|32)|拒绝访问|Access is denied') { $reason = '文件正在使用，或者不让写。请完全退出 Codex（文件菜单里的“退出 ChatGPT”），再来一次。还是这样，就看看 .codex\config.toml 是不是只读' }
  elseif ($Online) { $reason = "从 GitHub 下载没有成功，多半是网络断了一下，再来一次试试。它说的是：$reason" }
  throw "$What：$($reason.Substring(0, [Math]::Min(300, $reason.Length)))"
}

# A folder takes the place of any earlier source by itself, and the plugin keeps its options and data.
function Install-FromFolder([string]$Program, [string]$Id) {
  $item = $ClaudePlugins[$Id]
  Invoke-Plugin $Program "$($item.Name)（登记来源）" @('marketplace', 'add', $item.From)
  Invoke-Plugin $Program "$($item.Name)（安装）" @('install', $item.Key, '--scope', 'user')
  $record = @(Get-Value (Read-Json $Installed) 'plugins', $item.Key) | Where-Object { (Get-Value $_ 'scope') -eq 'user' } | Select-Object -First 1
  if ((Get-Value $record 'version') -cne $item.Version) { Invoke-Plugin $Program "$($item.Name)（更新）" @('update', $item.Key, '--scope', 'user') }
}

# From GitHub at a tag, not from the folder: the adapter changes the cached copy, and Claude does
# not read the cache of a plugin registered from a folder. Another source has to be removed first.
# That would delete the plugin's data as well, so the plugin goes before it and leaves its data.
function Install-Official([string]$Program) {
  $item = $ClaudePlugins['claude-official']
  $pin = $Upstream | Where-Object { $_.Folder -eq $OfficialSource }
  # Claude goes by the tag alone. Without a network, or with a tag that was moved, nothing is taken away.
  $tag = Invoke-Online (Get-Program 'git') @('ls-remote', "https://github.com/$($pin.Repo).git", "refs/tags/$($pin.Tag)*") 60
  if ($tag.Code -ne 0) { throw "$($item.Name)：连不上 GitHub。网络恢复后再来一次" }
  if ($tag.Text -notmatch "(?m)^$($pin.Commit)\s+refs/tags/$([regex]::Escape($pin.Tag))(\^\{\})?\s*$") { throw "$($item.Name)：$($pin.Repo) 的 $($pin.Tag) 已经不是核对过的提交，没有使用" }
  if (Get-Value (Read-Json $Installed) 'plugins', $Official) { Invoke-Plugin $Program "$($item.Name)（卸下原来的）" @('uninstall', $Official, '--scope', 'user', '--keep-data') }
  $declared = Get-Value (Read-Json $ClaudeSettings) 'extraKnownMarketplaces', 'openai-codex', 'source'
  if ($declared -and !(Test-OwnSource 'claude-official' $declared)) { Invoke-Plugin $Program "$($item.Name)（移走原来的来源）" @('marketplace', 'remove', 'openai-codex', '--scope', 'user') }
  Invoke-Plugin $Program "$($item.Name)（登记来源）" @('marketplace', 'add', $item.From) -Online
  Invoke-Plugin $Program "$($item.Name)（安装）" @('install', $Official, '--scope', 'user')
}

# Asked right before a plugin is changed, with the result of a new look at it: the download can have
# shown what is in it, and nothing else has to have stood still. Says whether there is still work.
# The user's yes covers a plugin the way it was shown, and nothing that came to light after that.
function Test-Due([string]$Id, $Now) {
  if ($Now.State -eq '正常') { return $false }
  $seen = $Agreed[$Id]
  $isAgreed = $seen -and $Now.CanReplace -and $seen.Id -ceq $Now.Id -and $seen.Detail.StartsWith($Now.Detail, [StringComparison]::Ordinal)
  if ($Now.Id -cne $Id -and !$isAgreed) { throw "$($Now.Name)：$($Now.Detail)。$($Now.Advice)" }
  return $true
}

# A command that says it worked is no proof, and the rules must not promise what is not there.
function Assert-Works($Now) {
  if ($Now.State -ne '正常') { throw "$($Now.Name)：装过了，检查却说：$($Now.Detail -replace '，没有改动')" }
}

# One step at a time, the rules last. The first step that fails ends the repair, so the rules never
# promise a channel that is not there. A second run goes on with what is still missing.
function Repair-Channel([string[]]$Bad) {
  $step = { param($Text) Write-Host ('  ' + $Text) -ForegroundColor Cyan }
  $node = Get-Program 'node'; $claude = Get-Program 'claude'; $codex = Get-Program 'codex'
  $inUse = '旧版桥接插件的数据目录正在使用。请完全退出 Claude 和 Codex，再来一次'

  if ('pinned' -in $Bad) { Save-AllUpstream }
  $old = Test-OldData $node
  if ($old.Id -eq 'old-user') { throw "$($old.Name)：$($old.Detail)。$($old.Advice)" }
  $null = New-Item -ItemType Directory -Path $Desk, $ClaudeHome, $CodexHome -Force

  if ('old' -in $Bad -and $old.Id -eq 'old' -and $old.State -ne '正常') {
    & $step '收起旧版桥接插件的数据…'
    # The bridge must not be running while its records move, under none of its names.
    if (Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object CommandLine -match 'multi-agent-bridge|claude-desktop-bridge|claude-codex-bridge|bridge-claude-codex') { throw $inUse }
    foreach ($folder in $OldData | Where-Object { Test-Path -LiteralPath $_ }) {
      # Kept, never merged: the current records win when both exist.
      $target = if (Test-Path -LiteralPath $BridgeData) { Join-Path $ShareRoot "old-$(Split-Path $folder -Leaf)-$Stamp" } else { $BridgeData }
      try { Move-Item -LiteralPath $folder -Destination $target } catch { throw $inUse }
      & $step "  $folder 移到了 $target"
    }
  }

  if ('codex-bridge' -in $Bad) {
    Backup-Beside $CodexConfig
    $now = Get-CodexSettings $node
    if (!$now) { throw '安装 Codex 桥接插件：Codex 读不出自己的设置' }
    if (Test-Due 'codex-bridge' (Test-CodexBridge $now)) {
      & $step '安装 Codex 的桥接插件…'
      if (Get-Value $now 'marketplaces', 'keeveeg') { Invoke-Plugin $codex 'Codex 里的桥接插件（移走原来的来源）' @('marketplace', 'remove', 'keeveeg') }
      Invoke-Plugin $codex 'Codex 里的桥接插件（登记来源）' @('marketplace', 'add', $BridgeSource)
      if ((Test-CodexBridge (Get-CodexSettings $node)).State -ne '正常') { Invoke-Plugin $codex 'Codex 里的桥接插件（安装）' @('add', $Bridge) }
      Assert-Works (Test-CodexBridge (Get-CodexSettings $node))
    }
  }

  if ($ClaudePlugins.Keys | Where-Object { $_ -in $Bad }) { $ClaudeSettings, $Installed, $Known | ForEach-Object { Backup-Beside $_ } }
  if ('claude-bridge' -in $Bad -and (Test-Due 'claude-bridge' (Test-Loaded 'claude-bridge' $node))) {
    & $step '安装 Claude 的桥接插件…'
    Install-FromFolder $claude 'claude-bridge'
    Assert-Works (Test-Loaded 'claude-bridge' $node)
  }
  if ('opener' -in $Bad -and (Test-Due 'opener' (Test-Loaded 'opener' $node))) {
    & $step '安装自动开对话的扩展…'
    if (!(Test-SameTree $OpenerSource $LocalPlugins)) {
      if (Test-Path -LiteralPath $LocalPlugins) { Move-Item -LiteralPath $LocalPlugins -Destination "$LocalPlugins.bak-channel-$Stamp" }
      Copy-Item -LiteralPath $OpenerSource -Destination $LocalPlugins -Recurse
    }
    Install-FromFolder $claude 'opener'
    Assert-Works (Test-Loaded 'opener' $node)
  }
  if ('claude-official' -in $Bad -and (Test-Due 'claude-official' (Test-Loaded 'claude-official' $node))) {
    & $step '安装 Claude 的 Codex 官方插件 1.0.6…'
    Install-Official $claude
    Assert-Works (Test-Loaded 'claude-official' $node)
  }
  # After a download too: until then the state of a plugin that was already there could not be told.
  if ($Bad | Where-Object { $_ -in 'pinned', 'claude-official', 'adapter' }) {
    # Only a plugin that is in use and has known contents is ever changed.
    $plugin = Test-Loaded 'claude-official' $node
    if ($plugin.State -eq '正常' -and $plugin.Patch -cin 'stock', 'previous') {
      & $step '给官方插件打补丁…'
      $applied = Invoke-Program $node @($Adapter, 'apply') 15
      if ($applied.Code -ne 0 -or $applied.Text -cne 'enabled') { throw "给官方插件打补丁：$($applied.Text)" }
    }
  }

  if ('codex-command' -in $Bad) {
    & $step '补上 codex 命令…'
    Install-CodexCommand
  }
  if ('section' -in $Bad) {
    & $step '在 Codex 侧栏建「协作复核」分区…'
    $made = Invoke-Program $node @($Sidebar, $codex, '--create') 20
    if ($made.Code -notin 0, 3) { throw "建 Codex 分区：$($made.Text)" }
  }

  if ('rules' -in $Bad) {
    & $step '写入协作规则…'
    # Looked at again right before writing: what the user wrote in the meantime stays.
    $now = Test-Rules
    if ($now.Id -eq 'rules-user') { throw $now.Detail }
    # The other side's rules, or the last good copy, keep what the user changed in them.
    $text = $CodexRules, $ClaudeRules, (Join-Path $RuleCopy 'AGENTS.md'), (Join-Path $RuleCopy 'CLAUDE.md') | ForEach-Object { Get-RuleBlock (Read-Text $_) } | Where-Object { $_ -and (Test-SendCommand $_) } | Select-Object -First 1
    if (!$text) { $text = Get-RuleBlock (Read-Text $RuleTemplate).Replace('{{TOOL}}', $Here) }
    foreach ($path in $ClaudeRules, $CodexRules) {
      $own = Get-RuleBlock (Read-Text $path)
      $new = Update-RulePlace $(if ($own) { $own } else { $text })
      if ($new -cne $own) { Restore-Rule $path $new }
    }
  }
}

# One window at a time changes anything, in this folder or in the settings.
function Enter-Turn {
  $script:Lock = [Threading.Mutex]::new($false, 'Local\codex-claude-channel')
  $isFree = try { $Lock.WaitOne(0) } catch { $true } # The window that held it was closed.
  if ($isFree) { return }
  Write-Host ''; Write-Host '另一个窗口正在安装或更新，这边没有做任何改动。等它做完，再检查一次。' -ForegroundColor Red
  exit 2
}
function Exit-Turn { $Lock.ReleaseMutex(); $Lock.Dispose() }

#endregion

trap {
  Write-Host "中途出错，没有做完：$($_.Exception.GetBaseException().Message.TrimEnd('。', '.'))。再来一次试试。" -ForegroundColor Red
  exit 1
}
$needed = @('.claude-plugin\marketplace.json') + @('.claude-plugin\plugin.json', 'hooks\hooks.json', 'hooks\open-review.js', 'scripts\ask-claude.mjs', 'scripts\update.mjs', 'scripts\update-state.mjs' | ForEach-Object { "codex-review\$_" }) | ForEach-Object { Join-Path $OpenerSource $_ }
$needed += $Adapter, $Sidebar, (Join-Path $Here 'section\companion-section.mjs'), $Shim, $RuleTemplate
if ($needed | Where-Object { !(Test-Path -LiteralPath $_ -PathType Leaf) }) {
  Write-Host '工具文件夹不完整，没有做任何改动。请重新下载整个项目，不要单独移动这个脚本。' -ForegroundColor Red
  exit 2
}
if ($Replace -and !$Repair) {
  Write-Host '-Replace 要和 -Repair 一起用，没有做任何改动。' -ForegroundColor Red
  exit 2
}
if ($To -and (!$Update -or $To -notmatch '^v?\d{1,4}\.\d{1,4}\.\d{1,4}$')) {
  Write-Host '-To 要和 -Update 一起用，后面写版本号，例如 -Update -To 1.2.0。没有做任何改动。' -ForegroundColor Red
  exit 2
}
if ($Here.StartsWith('\\')) {
  Write-Host '这个文件夹在网络位置上，Claude 不能从那里装插件，没有做任何改动。请把整个文件夹放到本机硬盘上，再来一次。' -ForegroundColor Red
  exit 2
}
# Claude takes these from the environment and from its settings alike.
$own = Get-Value (Read-Json $ClaudeSettings) 'env'
foreach ($item in @('CLAUDE_CONFIG_DIR', $ClaudeHome), @('CLAUDE_CODE_PLUGIN_CACHE_DIR', "$ClaudeHome\plugins"), @('CODEX_HOME', $CodexHome)) {
  foreach ($place in [Environment]::GetEnvironmentVariable($item[0]), [string](Get-Value $own $item[0])) {
    if (!$place -or (Test-SamePath $place $item[1])) { continue }
    Write-Host "环境变量或者 Claude 的 settings.json 里，$($item[0]) 改到了 $place。这套通道只支持默认位置 $($item[1])，没有做任何改动。" -ForegroundColor Red
    exit 2
  }
}

if ($Update) {
  Write-Host '从 GitHub 取协作通道补丁的新版…' -ForegroundColor White
  $isNew = $false; $IsHalf = $false; $failure = ''
  Enter-Turn
  try { $isNew = Update-Folder ($To -replace '^v') } catch { $failure = $_.Exception.GetBaseException().Message.TrimEnd('。', '.') } finally { Exit-Turn }
  if ($failure) { Write-Host "没有更新成功。$failure。" -ForegroundColor Red; exit $(if ($IsHalf) { 1 } else { 2 }) }
  # What was just fetched does the rest. This here is still the old version.
  & powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $Here 'check-channel.ps1') -Repair
  $code = $LASTEXITCODE
  if ($isNew -and $code) {
    Write-Host ''; Write-Host '这个文件夹里已经换成新版，但是还没有装好，两个应用用的还是以前装的。照上面的说明处理好，再双击“安装或修复.cmd”，会接着装。' -ForegroundColor Red
    exit 1
  }
  exit $code
}
if ($DownloadOnly) {
  $failure = ''
  Enter-Turn
  try {
    if (!(Get-Program 'git')) { throw '找不到 Git：https://git-scm.com' }
    Save-AllUpstream
  } catch { $failure = $_.Exception.GetBaseException().Message.TrimEnd('。', '.') } finally { Exit-Turn }
  if ($failure) { Write-Host "$failure。" -ForegroundColor Red; exit 1 }
  Write-Host "固定版本都在 $Pinned，没有改动任何设置。"
  exit 0
}

Write-Host 'Claude 与 Codex 通道检查，大约要十几秒…' -ForegroundColor White
$results = @(Test-Channel)
Show-Result $results
$swap = @(if ($Replace) { $results | Where-Object { $_.CanReplace -and $_.Id -match '-(kept|user)$' } })
$Agreed = @{}
foreach ($item in $swap) { $Agreed[($item.Id -replace '-(kept|user)$')] = $item }
$todo = @($results | Where-Object State -eq '异常' | ForEach-Object Id) + @($Agreed.Keys)
$failure = ''
$isRepaired = $false
if ($Repair -and $todo) {
  $blockers = @(Get-Blocker $results $Replace)
  if ($blockers) {
    Write-Host ''; Write-Host '还不能安装，没有做任何改动。先处理好：' -ForegroundColor Red
    foreach ($line in $blockers) { Write-Host "  $line" }
    exit 2
  }
  Enter-Turn
  Write-Host ''; Write-Host '开始安装或修复：'
  foreach ($item in $swap) { Write-Host "  会换成核对过的固定版：$($item.Name)（现在$($item.Detail -replace '，没有改动')）" }
  try { Repair-Channel $todo } catch { $failure = $_.Exception.GetBaseException().Message.TrimEnd('。', '.') }
  finally { Exit-Turn }
  $results = @(Test-Channel)
  Write-Host ''; Write-Host '现在的结果：'
  Show-Result $results
  if ($failure) { Write-Host ''; Write-Host "  停在这一步：$failure。后面的步骤都没有做。" -ForegroundColor Red }
  $isRepaired = $true
}
if ($results | Where-Object { $_.Id -eq 'rules' -and $_.State -eq '正常' }) {
  try { Save-RuleCopy } catch { Write-Host '  规则没有备份成，不影响使用。' -ForegroundColor DarkGray }
}

Write-Host ''
$broken = @($results | Where-Object State -eq '异常')
if ($broken -or $failure) {
  Write-Host $(if ($broken) { "有 $($broken.Count) 处异常。" } else { '有一步没有做完。' }) -ForegroundColor Red -NoNewline
  $isManual = $Repair -or ($broken | Where-Object Id -match '^(node|claude-files|codex-files)$|-user$')
  Write-Host $(if ($isManual) { '按上面的说明处理好，再来一次，会接着做完。' } else { '双击“安装或修复.cmd”就能装好或修好。' })
  exit 1
}
if ($isRepaired) {
  Write-Host '装好了。接下来：' -ForegroundColor Green
  $steps = @(
    '把 Codex 和 Claude 都完全退出再打开，只关窗口不算。'
    # Who updates has done these two long ago.
    if ($results | Where-Object { $_.Id -eq 'desk' -and $_.State -ne '正常' }) { '在 Claude 的 Code 页新开一个对话，文件夹选 {0}，弹出提示时点“信任”。' -f $Desk }
    if (!($results | Where-Object { $_.Id -eq 'claude-section' -and $_.State -eq '正常' })) { '在 Claude 的 Code 页打开一个对话，说：“在侧栏建一个名叫 协作复核 的分区”。已经有了就不用。' }
    '双击“检查通道.cmd”，都正常后就可以在 Codex 里说“审核”。'
  )
  for ($n = 0; $n -lt $steps.Count; $n++) { Write-Host "  $($n + 1). $($steps[$n])" }
  exit 0
}
$notes = @($results | Where-Object State -eq '注意').Count
if ($notes) { Write-Host "没有异常，有 $notes 处要留意，见上面黄色的说明。" -ForegroundColor Yellow }
else { Write-Host '都正常。在 Codex 里说“审核”，Claude 就会自动开对话来审。' -ForegroundColor Green }
exit 0
