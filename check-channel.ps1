# 检查 Claude 与 Codex 之间的协作通道。加 -Repair 就安装或修复，可以重复运行。
# 只检查时不改任何设置，只在两边规则都正常时把规则文件备份一份。安装和修复前会先备份要改的设置文件。
# 平时双击同一文件夹里的“检查通道.cmd”“安装或修复.cmd”或“更新.cmd”即可。
[CmdletBinding()]
param(
  [switch]$Repair,
  # 和 -Repair 一起用：把你原来装的别的版本或来源的插件，换成本项目核对过的固定版。后面写检查结果里给的编号，
  # 几个编号用逗号隔开，中间不留空格。一个编号只认当时看到的那一份，之后变过就不会换。插件的数据文件夹会留下。
  [string[]]$Replace,
  # 先把这个文件夹更新到 GitHub 上发布的最新一版，再安装或修复。
  [switch]$Update,
  # 和 -Update 一起用：只更新到用户同意的这一版，例如 -To 1.3.0。
  [string]$To,
  # 把这个文件夹里的这一版换到另一个文件夹里，只换文件，不安装。更新时由旧版来运行。
  [string]$Into,
  # 只把两个第三方插件的固定版本下载到 pinned 文件夹，不改任何设置。
  [switch]$DownloadOnly
)
$ErrorActionPreference = 'Stop'
try { [Console]::OutputEncoding = [Text.Encoding]::UTF8 } catch { }

# Codex adds its own node, git and codex to the PATH of everything it runs. Claude and the user's own
# windows never see those, so they do not count as being on this computer.
$env:Path = @($env:Path -split ';' | Where-Object { $_ -notmatch '\\AppData\\Local\\OpenAI\\Codex\\bin\\|\\codex-runtimes\\|\\WindowsApps\\OpenAI\.Codex_' }) -join ';'

# Set by whoever runs this from inside a clone, these would lead every Git here to that one.
foreach ($name in 'GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE') { [Environment]::SetEnvironmentVariable($name, $null) }

# Where a folder really is. It can have another name as well, through a link or a mapped drive, and
# Codex writes down the real one.
function Get-RealPath([string]$Path) {
  $real = try { & node.exe -e 'try{console.log(require(''fs'').realpathSync.native(process.argv[1]))}catch{}' $Path } catch { }
  if ($real -and (Test-Path -LiteralPath $real -PathType Container)) { $real } else { [IO.Path]::GetFullPath($Path) }
}
$Here = Get-RealPath $PSScriptRoot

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
$BridgeVariables = 'MULTI_AGENT_BRIDGE_STATE_DIR', 'CLAUDE_CODEX_BRIDGE_STATE_DIR', 'CODEX_CLAUDE_BRIDGE_STATE_DIR' # They name another place for it.
# The bridge under the names it had before. Two versions must not run at the same time.
$OldBridge = '^(bridge-claude-codex|codex-claude-desktop-bridge)@'
$OldData = 'codex-claude-desktop-bridge', 'claude-codex-bridge' | ForEach-Object { Join-Path $ShareRoot $_ }
# A project Claude does not trust yet is reviewed from this folder of its own.
$Desk = Join-Path $ShareRoot 'codex-review\desk'
# The rules can hold private notes, so their copies stay in the user's own profile.
$RuleCopy = Join-Path $ShareRoot 'codex-review\rules'
$OneWayOnly = '审核不受影响，但 Claude 里 /codex: 开头的命令现在用不了。'
$NoLook = '多半是你的 Windows 账号没有权限看，或者有程序正占着里面的文件。能看了再来一次。'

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
  'opener' = @{ Name = '说“审核”自动开 Claude 对话'; Key = $Opener; Version = '1.3.0'; Needed = 'scripts\ask-claude.mjs'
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

# A variable from Claude's own settings, or nothing at all. To Windows its name is the same in capitals and without.
function Get-OwnVariable([string]$Name) {
  $own = Get-Value (Read-Json $ClaudeSettings) 'env'
  Get-Keys $own | Where-Object { $_ -eq $Name } | ForEach-Object { [string]$own[$_] } | Select-Object -Unique
}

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
  # What cannot be read is a question mark, and so is a folder that cannot be looked into. Others may write to a file meanwhile.
  try {
    foreach ($file in [IO.Directory]::EnumerateFiles($base, '*', 'AllDirectories')) {
      $relative = $file.Substring($base.Length + 1)
      if ($relative -match '(^|\\)\.(in_use(\\|$)|orphaned_at$)') { continue }
      $map[$relative] = '?'
      try {
        $stream = [IO.File]::Open($file, 'Open', 'Read', 'ReadWrite, Delete')
        try { $map[$relative] = [BitConverter]::ToString($sha.ComputeHash($stream)) } finally { $stream.Dispose() }
      } catch { }
    }
  } catch { $map['?'] = '?' }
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
  return Get-TextDigest (($names | ForEach-Object { "$_ $($map[$_])" }) -join "`n")
}

function Get-TextDigest([string]$Text) {
  $bytes = [Security.Cryptography.SHA256]::Create().ComputeHash([Text.Encoding]::UTF8.GetBytes($Text))
  return [BitConverter]::ToString($bytes).Replace('-', '').ToLowerInvariant()
}

# Whether something is there that this account cannot look into. Test-There says no then, as it does when nothing is.
# With Whole that goes for everything below it too.
function Test-Shut([string]$Path, [switch]$Whole) {
  try { if ([IO.File]::GetAttributes($Path) -band [IO.FileAttributes]::Directory) { $null = [IO.Directory]::GetFileSystemEntries($Path) } }
  catch [IO.FileNotFoundException], [IO.DirectoryNotFoundException] { return $false }
  catch { return $true }
  return $Whole -and (Get-TreeHash $Path).Values -contains '?'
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
      if (!$process.WaitForExit(3000)) { try { $process.Kill() } catch { } }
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
  # Many VPN programs set only the proxy of Windows, and Git does not look there.
  if (!$env:HTTPS_PROXY -and !$env:ALL_PROXY) {
    $proxy = try { [Net.WebRequest]::GetSystemWebProxy().GetProxy('https://github.com') } catch { } # An address that .NET cannot read is as good as none.
    if ($proxy -and $proxy.Host -ne 'github.com') { $env:HTTPS_PROXY = $proxy.AbsoluteUri.TrimEnd('/') }
  }
  foreach ($wait in 3, 8, 0) {
    $result = Invoke-Program $Path $Arguments $Seconds
    if ($result.Code -eq 0 -or !$wait) { return $result }
    if ($Rest -and (Test-Path -LiteralPath $Rest)) { Remove-Item -LiteralPath $Rest -Recurse -Force -ErrorAction SilentlyContinue }
    Start-Sleep -Seconds $wait
  }
}

#endregion
#region Check

# An Id ending in '-kept' is the user's own choice and works. One ending in '-user' does not work, and only the
# user can settle it. A repair changes neither, unless -Replace names its Mark. A mark stands for what the user was
# shown and for what is really there, which is Proof. That is given only when nothing else hangs on it. Patch is set
# for the official plugin only.
function New-Result([string]$Id, [string]$Name, [string]$State, [string]$Detail, [string]$Advice = '', [string]$Proof = '', [string]$Patch = '') {
  # It begins with a letter, for PowerShell takes some of the others for numbers.
  $mark = if ($Proof) { 'p' + (Get-TextDigest "$Id`n$Detail`n$Proof").Substring(0, 8) } else { '' }
  [pscustomobject]@{ Id = $Id; Name = $Name; State = $State; Detail = $Detail; Advice = $Advice.Replace('{mark}', $mark); Mark = $mark; Patch = $Patch }
}

# What tells one installation from every other: where it comes from, and all that is in its folder.
function Get-Proof([object[]]$Facts, [string]$Folder) { "$(ConvertTo-Json $Facts -Compress -Depth 9)`n$(Get-TreeDigest $Folder)" }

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
  return '想换成核对过的固定版，运行 check-channel.ps1 -Repair -Replace {mark}。这个编号只认现在这一份。'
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
  $facts = $version, $path, $origin, $declared
  # Nobody can tell then what a new installation would take away.
  $from = [string](Get-Value (Read-Json $Known) $market, 'installLocation')
  $shut = if ($record) { if ($path -and (Test-Shut $path -Whole)) { $path } elseif ($from -and (Test-Shut $from)) { $from } }
  if ($shut) { return New-Result "$Id-user" $item.Name $stuck "现在看不了 $shut 里面，不知道有没有改过的内容，没有改动" ($loss + $NoLook) }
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
    $proof = if (!$shared -and $isKnown) { Get-Proof $facts $facts[1] }
    if (!$isThere -or $patch -ceq 'incomplete') {
      $state = if (!$origins) { '装过，但来源的登记不见了，没有改动' }
        elseif ($isOwn -and $isSame) { '没有装好，里面又有改过的内容，没有改动' }
        else { '登记过别的来源或版本，但插件没有装好，没有改动' }
      return New-Result "$Id-user" $item.Name $stuck $state ($loss + $advice) $proof
    }
    if ($patch -ceq 'different') { return New-Result "$Id-kept" $item.Name '注意' "内容和核对过的 $version 不一样，没有改动" "是你自己改的就留着。$advice" $proof }
    if ($isSame -and (Get-Value $origin 'source') -ne 'directory') { return New-Result $Id $item.Name '正常' "$version，用的是你原来登记的来源" '' '' $patch }
    return New-Result "$Id-kept" $item.Name '注意' "用的是你原来装的 $version，没有改动" "这个来源或版本没有核对过，一般也能用。$advice" $proof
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
  if (!$fault) { return New-Result $Id $item.Name '正常' "固定版 $($item.Version)" '' '' $patch }
  # The bridge is registered from the same folder once more, which takes nothing away from the others.
  # The extension comes with a new folder, and the official plugin with a new copy of its source.
  if ($shared -and !($Unread -and $Id -eq 'claude-bridge')) { return New-Result "$Id-user" $item.Name $stuck "$fault，没有改动" ($loss + (Get-ReplaceAdvice $shared $true $item.Key)) }
  # Before the first download nobody can tell what is in it. A repair downloads first and then looks again.
  if ($isInside -and !$patch -and (Test-Upstream ($Upstream | Where-Object { $_.Folder -eq $OfficialSource }))) {
    return New-Result "$Id-user" $item.Name $stuck "$fault，又看不出里面有没有改过的内容，没有改动" ($loss + (Get-ReplaceAdvice)) (Get-Proof $facts $facts[1])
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

  $copies = Split-Path $CodexBridge -Parent
  if (Test-Shut $copies -Whole) { return New-Result 'codex-bridge-user' $name '异常' "现在看不了 $copies 里面，不知道有没有改过的内容，没有改动" $NoLook }

  $source = Get-Value $Settings 'marketplaces', 'keeveeg'
  $place = [string](Get-Value $source 'source')
  $shared = @(Get-CodexShared $Settings)
  $isSame = Test-SameTree $BridgePlugin $CodexBridge
  $isOwn = if ($source) { (Get-Value $source 'type') -eq 'local' -and (Test-OwnFolder $place $BridgeSource '\pinned\multi-agent-bridge-2.1.1') } else { !$isOn -or $isSame }
  if (!$isOwn) {
    $advice = Get-ReplaceAdvice $shared
    $proof = if (!$shared) { Get-Proof @($isOn, $source) $copies }
    if (!$isOn -or !(Test-CodexFiles $Bridge)) { return New-Result 'codex-bridge-user' $name '异常' '登记过别的来源，但插件没有装好，没有改动' $advice $proof }
    # Codex goes on running a plugin whose source is gone.
    if (!$source) { return New-Result 'codex-bridge-kept' $name '注意' '用的是你原来装的，来源的登记已经没有了，没有改动' "没有核对过，一般也能用。$advice" $proof }
    return New-Result 'codex-bridge-kept' $name '注意' '用的是你原来登记的来源，没有改动' "Codex 重启时可能会自动换成没有核对过的新版本，一般也能用。$advice" $proof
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

# Whether GitHub has a newer version than this folder. Not knowing it is no fault: everything here works
# without. But a script that cannot run is one, for the extension comes from here too.
function Test-Version([string]$Node) {
  $name = '这个文件夹里的协作通道补丁'
  $mine = $ClaudePlugins['opener'].Version
  $note = Get-Unfinished $Here
  if ($note) {
    $isThere = $note.Names -and !(Get-Lost $Here $note)
    return New-Result 'version-user' $name '异常' "$mine，但是上次更新没有换完，里面新旧混在一起，没有改动。$(if ($note.IsHeld) { "那份记录 $Unfinished 现在读不了，多半是有程序正在用它" } elseif ($isThere) { "原来的文件都在 $($note.Kept)" } else { '原来的文件不在了，换不回去' })" $(
      if ($note.IsHeld) { '过一会儿再检查一次。' }
      elseif ($isThere) { '再更新一次，会先换回原来的，再换成新版：双击“更新.cmd”，或者对 Claude 或 Codex 说：“更新协作通道补丁。”' }
      else { '请重新下载整个项目，放到一个新的文件夹，从那里安装，这个文件夹先留着。' })
  }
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
  # One set after this window was opened counts too: the apps will see it.
  foreach ($one in $BridgeVariables) { if (![Environment]::GetEnvironmentVariable($one)) { [Environment]::SetEnvironmentVariable($one, (Get-WindowsVariable $one)) } }
  # Claude hands on what its settings name, to this script as well. Codex does not see that: it goes by Windows, or by the usual place.
  $apart = @($BridgeVariables | Where-Object {
      $own = Get-OwnVariable $_
      $one, $other = [string]$own, [string](Get-WindowsVariable $_) | ForEach-Object { if ($_) { $_ } else { $BridgeData } }
      $null -ne $own -and !(Test-SamePath $one $other)
    })
  if ($apart) { return New-Result 'old-user' $name '异常' "Claude 的 settings.json 里用 $($apart -join '、') 指定了桥接插件的数据位置，Codex 用的不是那里，两边对不上，没有改动" '两边都用默认位置的话，告诉 Claude：“把 settings.json 的 env 里这个变量去掉”。想用指定的位置，就把同样的变量也设成 Windows 的用户环境变量。再来一次。' }
  foreach ($one in $BridgeVariables) { if ((Get-OwnVariable $one) -and ![Environment]::GetEnvironmentVariable($one)) { [Environment]::SetEnvironmentVariable($one, (Get-OwnVariable $one)) } }
  $set = @($BridgeVariables | Where-Object { [Environment]::GetEnvironmentVariable($_) })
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
#region Update

# An update puts one version in the place of another, file by file, and can be cut off at any moment. So it first
# writes down what every file is and what it will be, and every original goes into a folder of its own. Whether it
# worked is seen by looking at the files. When they are not all as they should be, the originals go back, at once
# or the next time, and nothing is installed from here until then.
# The old version only downloads the new one and starts it with -Into. The new one does the rest, so what is wrong
# with that can be mended in a later version. What the two have to agree on stays as it is for good: -Into and its
# exit codes, the file that names the version, and the form of what is written down here.
$Unfinished = 'pinned\update-unfinished.json'

# What is in a file, as a digest. Empty when there is no such file, and a question mark when nobody can tell.
function Get-Digest([string]$Path) {
  for ($try = 1; ; $try++) {
    try {
      $stream = [IO.File]::Open($Path, 'Open', 'Read', 'ReadWrite, Delete')
      try { return [BitConverter]::ToString([Security.Cryptography.SHA256]::Create().ComputeHash($stream)).Replace('-', '').ToLowerInvariant() } finally { $stream.Dispose() }
    } catch {
      $why = $_.Exception.GetBaseException()
      if ($why -is [IO.FileNotFoundException] -or $why -is [IO.DirectoryNotFoundException]) { return '' }
      if (($why.HResult -band 0xFFFF) -notin 32, 33 -or $try -ge 5) { return '?' } # Only what another program holds can be free in a moment.
    }
    Start-Sleep -Seconds 1
  }
}

# Git doubts a folder that another account of Windows made, so it is told that this one is meant. Its own settings and
# hooks count as well: whoever could write those could write this script. Nothing that it starts stays behind.
function Invoke-Git([string]$Place, [string[]]$Arguments) {
  $path = $Place.Replace('\', '/')
  $own = "safe.directory=$path", 'core.quotepath=false', 'core.safecrlf=false', 'core.longpaths=true', 'core.fsmonitor=false', 'gc.auto=0', 'maintenance.auto=false', 'protocol.file.allow=always'
  Invoke-Program (Get-Program 'git') (@($own | ForEach-Object { '-c', $_ }) + '-C', $path + $Arguments)
}

# The files that Git names. Behind each comes a zero, and what Git has to remark besides comes after the last one.
function Get-GitName([string]$Place, [string[]]$Arguments) {
  $seen = Invoke-Git $Place $Arguments
  if ($seen.Code -ne 0) { throw "Git 读不了 ${Place}：$($seen.Text)" }
  $seen.Text.Substring(0, $seen.Text.LastIndexOf([char]0) + 1) -split [char]0 | Where-Object { $_ }
}
function Get-GitHead([string]$Place) { [regex]::Match((Invoke-Git $Place 'rev-parse', 'HEAD').Text, '^[0-9a-f]{40,64}').Value }

# What was changed in a clone since its last commit: in the folder, and in what was set aside for the next one.
$Diff = 'diff', '-z', '--name-only', '--no-renames'
function Get-Changed([string]$Place) { @(Get-GitName $Place ($Diff + 'HEAD')) + @(Get-GitName $Place ($Diff + '--cached', 'HEAD')) | Select-Object -Unique }

function Format-Name([string[]]$Names) { (@($Names | Select-Object -First 8) -join '、') + $(if ($Names.Count -gt 8) { " 等 $($Names.Count) 个文件" }) }

# What an update wrote down before it began. One that cannot be read says at least that there was one.
function Get-UpdateNote([string]$Place) {
  $path = Join-Path $Place $Unfinished
  for ($try = 1; ; $try++) {
    if (!(Test-There $path)) { return }
    $note = try { Read-Json $path } catch { }
    if ($null -ne $note -or $try -ge 5) { break }
    Start-Sleep -Seconds 1 # Another program has it open. Nobody can tell what it says until that lets go.
  }
  $before, $after = 'before', 'after' | ForEach-Object { $part = Get-Value $note $_; if ($part -is [Collections.IDictionary]) { $part } else { @{} } }
  $kept = [string](Get-Value $note 'kept')
  return [pscustomobject]@{
    IsHeld = $null -eq $note; From = [string](Get-Value $note 'from'); Head = [string](Get-Value $note 'head'); Commit = [string](Get-Value $note 'commit')
    Kept = Join-Path $Place "pinned\$(if ($kept) { Split-Path $kept -Leaf } else { 'before-update' })"; Before = $before; After = $after
    Names = @(@(Get-Keys $before) + @(Get-Keys $after) | Select-Object -Unique | Sort-Object { $_ -eq 'check-channel.ps1' }, { $_ -like '*.cmd' }) # As they go back: last the script that can read this, and right before it what starts it.
  }
}

# How far one of its files got: 'before', 'after', or 'between' when it is neither, or nobody can tell.
function Get-Stage([string]$Place, $Note, [string]$Name) {
  $now = Get-Digest (Join-Path $Place $Name); $kept = Join-Path $Note.Kept $Name
  if ($now -ceq [string]$Note.After[$Name]) { return 'after' }
  if ($now -ceq [string]$Note.Before[$Name]) { return 'before' }
  # Not replaced yet, or in its place again, and the user changed it since. But nobody changes the file that names the
  # version, so somebody put yet another version on top.
  if ($now -ne '?' -and (Test-There $Note.Kept 'Container') -and ((!(Test-There $kept) -and $Name -ne $Manifest) -or (Get-Digest $kept) -ceq $now)) { return 'before' }
  return 'between'
}

# Which of the two versions all of them are, 'before' or 'after'. Nothing when they are a mixture.
function Get-Whole([string]$Place, $Note) {
  $stages = @($Note.Names | ForEach-Object { Get-Stage $Place $Note $_ } | Select-Object -Unique)
  if ($stages.Count -eq 1 -and $stages[0] -ne 'between') { return $stages[0] }
}

# Whether somebody put a clone right with Git, whatever version it is now: Git finds nothing changed. But it does not
# count the files that are new to it, and a mixture can have been committed too. So what is there of the new version
# has to belong to the last commit, and that has to be another version of this project.
function Test-Clean([string]$Place, $Note) {
  try {
    if (!$Note.Head -or (Get-Changed $Place)) { return $false }
    $isNew = @($Note.Names | Where-Object { $Note.After[$_] -and (Get-Digest (Join-Path $Place $_)) -ceq $Note.After[$_] })
    if (!$isNew) { return $true }
    $known = @(Get-GitName $Place 'ls-files', '-z'); $at = Get-GitHead $Place
    if ($at -ceq $Note.Head -or ($isNew | Where-Object { $_ -notin $known })) { return $false }
    if ((Invoke-Git $Place 'merge-base', $Note.Commit, $at).Text.Trim() -in $Note.Commit, $at) { return $true }
    # In a clone that has nothing before that commit Git cannot tell, but then it was fetched and not made here.
    return (Invoke-Git $Place 'rev-parse', '--is-shallow-repository').Text.Trim() -eq 'true' -and (Invoke-Git $Place 'rev-list', '--count', $at).Text.Trim() -eq '1'
  } catch { return $false }
}

# The note of an update that did not come to its end, unless the folder is all of one version all the same.
function Get-Unfinished([string]$Place) {
  $note = Get-UpdateNote $Place
  if ($note -and !(Get-Whole $Place $note) -and !(Test-Clean $Place $note)) { return $note }
}

# Whether there is nothing left to put back. In a clone an update came to its end only when Git knows of it too.
function Test-Done([string]$Place, $Note) {
  if ((Get-Whole $Place $Note) -eq 'after' -and (!$Note.Head -or (Get-GitHead $Place) -ceq $Note.Commit)) { return $true }
  return Test-Clean $Place $Note
}

# What cannot go back: its original is gone, or was never taken away because somebody put the files of a newer download
# over these.
function Get-Lost([string]$Place, $Note) {
  $Note.Names | Where-Object {
    $now = Get-Digest (Join-Path $Place $_)
    $now -ne '?' -and (Get-Stage $Place $Note $_) -ne 'before' -and !(Test-There (Join-Path $Note.Kept $_)) -and ($Note.Before[$_] -or $now -cne $Note.After[$_])
  }
}

# Says whether it is gone. One that stays behind would be taken for an update that was cut off, as soon as the user
# changes something here.
function Remove-UpdateNote([string]$Place) {
  for ($try = 1; ; $try++) {
    try { [IO.File]::Delete((Join-Path $Place $Unfinished)); return $true } catch { if ($try -ge 5) { return $false } }
    Start-Sleep -Seconds 1
  }
}

# Puts a file in the place of another, or only takes that one away when there is no new one. The old one goes to Keep.
# Was is the digest of the one that is known to be there. Anything else is what somebody saved at this very moment, and stays.
# What was only just written can still be held by a virus scanner, which lets go after a moment.
function Switch-File([string]$From, [string]$To, [string]$Keep, [string]$Was) {
  foreach ($path in $To, $Keep) { if ($path) { $null = [IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($path)) } }
  $isHalf = $false
  for ($try = 1; ; $try++) {
    $kind = $null
    try {
      $now = Get-Digest $To
      if ($now -cne $Was) { $try = 5; throw $(if ($now -eq '?') { '它现在读不了' } else { '它刚刚又被改过' }) }
      if (!$From) { [IO.File]::Move($To, $Keep); return }
      if (!$Was) { [IO.File]::Move($From, $To); return } # Fails when somebody puts one there at that very moment.
      $kind = [IO.File]::GetAttributes($To)
      [IO.File]::SetAttributes($To, 'Normal') # One that is read-only could not be replaced.
      if (!$Keep -or ![IO.File]::Exists($Keep)) {
        # In one go, so that there is one of the two at any moment. Not every disk can do that, and some programs
        # let others write to the file they have open, but not replace it.
        $aside = if ($Keep) { $Keep } else { [NullString]::Value }
        try { [IO.File]::Replace($From, $To, $aside); return } catch { }
        if ($Keep -and ![IO.File]::Exists($Keep)) { [IO.File]::Copy($To, "$Keep.part", $true); [IO.File]::Move("$Keep.part", $Keep) }
      }
      try { [IO.File]::Copy($From, $To, $true) } catch { $isHalf = (Get-Digest $To) -cne $Was; throw }
      try { [IO.File]::Delete($From) } catch { }
      return
    } catch {
      if ($isHalf -or $try -ge 5) {
        # Nothing was written, so what is there needs no copy. It would be taken for the original if the user has just saved another.
        if ($Keep -and !$isHalf) { try { [IO.File]::Delete($Keep) } catch { } }
        throw
      }
    } finally { if ($null -ne $kind -and [IO.File]::Exists($To)) { [IO.File]::SetAttributes($To, $kind) } }
    Start-Sleep -Seconds 1
  }
}

# Puts the originals back after an update that did not come to its end, just now or some time ago. That needs no
# network. Says what is in the way when it cannot, and then everything stays for the next time.
function Undo-Update([string]$Place) {
  $note = Get-UpdateNote $Place
  if (!$note) { return '' }
  if ($note.IsHeld) { return "那份记录 $Unfinished 现在读不了，多半是有程序正在用它" }
  $isDone = Test-Done $Place $note; $rest = @()
  if (!$isDone) {
    # Somebody can have gone on with Git since. In its last commit these files have to be what they were.
    $at = if ($note.Head) { Get-GitHead $Place }
    if ($note.Head -and $at -notin $note.Head, $note.Commit -and (Get-GitName $Place ($Diff + $note.Head, 'HEAD') | Where-Object { $_ -in $note.Names })) {
      return "后来又用 Git 换过版本，不能自动换回去。原来的文件都在 $($note.Kept)"
    }
    # All of them go back, or none.
    $lost = @(Get-Lost $Place $note)
    if ($lost -or !$note.Names) {
      return "原来的文件不在了，换不回去$(if ($lost) { "：$(Format-Name $lost)" })。请重新下载整个项目，放到一个新的文件夹，从那里安装，这个文件夹先留着"
    }
    $left = @()
    foreach ($name in $note.Names) {
      # The script of 1.0.0 would install a mixture, so the new one stays until all the others are back.
      if ($left -and ($name -eq 'check-channel.ps1' -or $name -like '*.cmd')) { break }
      $to = Join-Path $Place $name; $kept = Join-Path $note.Kept $name
      try {
        $now = Get-Digest $to
        if ($now -eq '?') { } # Nobody can tell what that is, so it stays.
        elseif (Test-There $kept) {
          if ($now -ceq (Get-Digest $kept)) { [IO.File]::Delete($kept) }
          else {
            # Changed by somebody since, so that one is kept too, beside any from the last time.
            $aside = if ($now -and $now -cne $note.After[$name]) { "$kept.now" }
            for ($more = 2; $aside -and (Test-There $aside) -and (Get-Digest $aside) -cne $now; $more++) { $aside = "$kept.now$more" }
            Switch-File $kept $to $aside $now
          }
        } elseif ($now -and $now -ceq $note.After[$name] -and !$note.Before[$name]) { [IO.File]::Delete($to) }
      } catch { }
      if ((Get-Stage $Place $note $name) -ne 'before') { $left += $name }
    }
    if ($left) { return "这几个文件没能换回去：$(Format-Name $left)，原来的都在 $($note.Kept)" }
    if ($note.Head) {
      # Only what the update itself told Git, if it came to that. What the user set aside or committed meanwhile stays.
      $own = @(Get-GitName $Place ($Diff + '--cached', $note.Commit))
      $told = @(Get-GitName $Place ($Diff + '--cached', $note.Head) | Where-Object { $_ -in $note.Names -and $_ -notin $own })
      $back = if ($told) { Invoke-Git $Place ('reset', '--quiet', $note.Head, '--' + $told) }
      if (!$back.Code -and $at -ceq $note.Commit) { $back = Invoke-Git $Place 'update-ref', 'HEAD', $note.Head, $note.Commit }
      if ($back.Code) { return "文件都换回去了，但是 Git 里的记录没有改回去：$($back.Text)" }
    }
    $rest = @(try { [IO.Directory]::GetFiles($note.Kept, '*', 'AllDirectories') } catch { })
    if ($rest) { Write-Host "  有文件写到一半，或者在这中间又被改过，那一份留在 $($note.Kept)，名字后面多了 .now。" -ForegroundColor Yellow }
  }
  # Before the folder of the originals, for without that it would say that they are lost.
  if (!(Remove-UpdateNote $Place)) { return "文件已经没有问题，但是里面的 $Unfinished 删不掉，多半是有程序正在用它" }
  if (!$isDone -and !$rest) { try { [IO.Directory]::Delete($note.Kept, $true) } catch { } }
  return ''
}

# What every update begins with: Git is there, and the folder is all of one version.
function Enter-Update([string]$Place) {
  if (!(Get-Program 'git')) { throw '找不到 Git，请从 https://git-scm.com 安装。Codex 自带的那一份不算' }
  $note = Get-Unfinished $Place
  $stuck = Undo-Update $Place
  if ($stuck) { throw "上次更新没有换完$(if (Get-Unfinished $Place) { '，文件夹里新旧混在一起' })。$stuck" }
  if ($note) { Write-Host "  上次更新没有换完，先换回了原来的 $($note.From)。" -ForegroundColor Cyan }
}

# A folder for what an update needs on its way. The mark says that it was made here and can go again.
$WorkMark = 'made-by-update.txt'
function New-WorkFolder([string]$Place) {
  $folder = Join-Path $Place "pinned\update-$Stamp-$PID"
  $null = [IO.Directory]::CreateDirectory($folder)
  [IO.File]::WriteAllText((Join-Path $folder $WorkMark), '更新协作通道补丁时用的临时文件夹，用完会自己删掉。')
  return $folder
}
function Remove-WorkFolder([string]$Folder) { if (Test-There (Join-Path $Folder $WorkMark)) { Remove-Item -LiteralPath $Folder -Recurse -Force -ErrorAction SilentlyContinue } }

# Downloads a released version, and says where it is: the one the user said yes to, or else the newest. Only a tag like
# v1.3.0 is a release. What else lies on the main branch may not be ready. No other Git gets in between, for it is a clone of its own.
function Save-Release([string]$Wanted) {
  Enter-Update $Here
  $env:GIT_TERMINAL_PROMPT = '0'; $env:GCM_INTERACTIVE = 'never' # What is fetched here is public, so nobody has to log in.
  Get-ChildItem -LiteralPath $Pinned -Directory -Filter 'update-*' -ErrorAction SilentlyContinue | ForEach-Object { Remove-WorkFolder $_.FullName } # From one that was cut off.
  $new = Join-Path (New-WorkFolder $Here) 'new'
  $got = Invoke-Online (Get-Program 'git') @('-c', 'core.longpaths=true', '-c', 'core.fsmonitor=false', 'clone', '--quiet', '--no-checkout', $Repository, $new) 300 $new
  if ($got.Code -ne 0) { throw "从 GitHub 下载没有成功。网络不通的话，过一会儿再来一次。Git 说的是：$($got.Text)" }
  $all = @([regex]::Matches((Invoke-Git $new 'tag', '--list', 'v*').Text, '(?m)^v(\d{1,4}\.\d{1,4}\.\d{1,4})\r?$') | ForEach-Object { $_.Groups[1].Value })
  if (!$all) { throw 'GitHub 上还没有发布过版本' }
  if (!$Wanted) { $Wanted = $all | Sort-Object { [version]$_ } | Select-Object -Last 1 }
  if ($Wanted -notin $all) { throw "GitHub 上没有发布过 $Wanted" }
  $got = Invoke-Git $new 'checkout', '--quiet', '--detach', "refs/tags/v$Wanted"
  if ($got.Code -ne 0) { throw "下载的 $Wanted 打不开：$($got.Text)" }
  if ((Get-Value (Read-Json (Join-Path $new $Manifest)) 'version') -cne $Wanted) { throw "GitHub 上标着 $Wanted 的那一版，里面写的不是这个版本号，没有使用" }
  return $new
}

# Puts the version that lies here in the place of the one in another folder, and says whether that changed anything.
# Git can tell what the user changed in a clone, and nothing is touched then. In an unpacked ZIP nobody can, so
# there the originals are all the user has of it.
function Update-Place([string]$Place) {
  Enter-Update $Place
  $commit = if (Test-There (Join-Path $Here '.git')) { Get-GitHead $Here }
  if (!$commit -or (Get-Changed $Here)) { throw '-Into 要从用 git clone 下载、没有改动过的文件夹里运行' }
  $version = [string](Get-Value (Read-Json (Join-Path $Here $Manifest)) 'version')
  $before = [string](Get-Value (Read-Json (Join-Path $Place $Manifest)) 'version')
  if ($before -notmatch '^\d{1,4}\.\d{1,4}\.\d{1,4}$') {
    # PowerShell does not go into a folder with a bracket in its name, and ends up in its own.
    $advice = if (Test-SamePath $Place $PSHOME) { '文件夹的名字或路径里有方括号的，把 -Into 后面的点换成它的完整路径，用单引号括起来，再来一次' } else { '先看看是不是在有“安装或修复.cmd”的那个文件夹里运行的，是的话，请重新下载整个项目' }
    throw "$Place 里没有协作通道补丁，或者文件不完整，没有动。$advice"
  }
  $as = '要装里面现有的内容，双击“安装或修复.cmd”'

  $isClone = Test-There (Join-Path $Place '.git')
  $head = ''; $gone = $added = @()
  if ($isClone) {
    $head = Get-GitHead $Place
    $changed = @(Get-Changed $Place)
    if ($changed) {
      $quoted = "'$($Place.Replace('\', '/').Replace("'", "''"))'"
      throw "这个文件夹里有改动还没有提交，所以没有动：$(Format-Name $changed)。先把它们收起来：运行 git -c safe.directory=$quoted -C $quoted stash push，再来一次。以后想拿回来，在这个文件夹里运行 git stash pop"
    }
    if ($head -ceq $commit) { return $false }
    # Only the download knows everything that came before. What the user committed is known here alone.
    $isIn = { param($Where, $One, $Other) (Invoke-Git $Where 'merge-base', '--is-ancestor', $One, $Other).Code -eq 0 }
    if ((& $isIn $Here $commit $head) -or (& $isIn $Place $commit $head)) {
      throw "这个文件夹里$(if ($before -ceq $version) { "除了 $version，后面还有别的提交" } else { "已经是更新的 $before" })，所以没有换，也没有接着安装。$as"
    }
    if (!(& $isIn $Here $head $commit)) { throw "这个文件夹和 GitHub 上的 $version 接不上，多半是里面有你自己的提交，所以没有动" }
    $gone = @(Get-GitName $Here ($Diff + '--diff-filter=D', $head, $commit)); $added = @(Get-GitName $Here ($Diff + '--diff-filter=A', $head, $commit))
  } elseif ([version]$before -gt [version]$version) { throw "这个文件夹里已经是更新的 $before，所以没有换，也没有接着安装。$as" }

  $old = @{}; $new = @{}
  foreach ($name in Get-GitName $Here 'ls-files', '-z') {
    $one, $other = $Place, $Here | ForEach-Object { Get-Digest (Join-Path $_ $name) }
    if ($one -cne $other -or $one -eq '?') { $old[$name] = $one; $new[$name] = $other }
  }
  foreach ($name in $gone) { $one = Get-Digest (Join-Path $Place $name); if ($one -and !(Test-There (Join-Path $Here $name))) { $old[$name] = $one; $new[$name] = '' } }
  # This script comes first, with what starts it. The one of 1.0.0 cannot read what is written down here, and would
  # install a mixture. The version comes last, so that nothing else says that it is the new one before it is.
  $names = @($new.Keys | Sort-Object { $_ -eq $Manifest }, { $_ -ne 'check-channel.ps1' }, { $_ -notlike '*.cmd' }, { $_ })
  if (!$names) { return $false }
  if (!$isClone -and $before -ceq $version) { throw "这个文件夹里写的是 $version，但是有文件和发布的不一样：$(Format-Name $names)，所以没有换，也没有接着安装。$as" }

  # Anything else that is where a file of the new version goes, or a folder of it.
  $odd = @(foreach ($name in $names) {
      $isFile = $true
      for ($path = $name; $path; $path = Split-Path $path -Parent) {
        $item = Get-Item -LiteralPath (Join-Path $Place $path) -Force -ErrorAction SilentlyContinue
        if ($item -and ($item.PSIsContainer -eq $isFile -or $item.LinkType -in 'SymbolicLink', 'Junction')) { $path.Replace('\', '/') }
        $isFile = $false
      }
    }) + @($added | Where-Object { $old[$_] }) | Select-Object -Unique
  if ($odd) { throw "新版的文件要放的地方已经有你自己的东西了，所以没有动：$(Format-Name $odd)。把它们改个名字或者移到别处，再来一次" }
  $shut = @($names | Where-Object { $old[$_] -eq '?' })
  if ($shut) { throw "这几个文件现在读不了，多半是有程序正在用，所以没有动：$(Format-Name $shut)。先关掉那个程序，再来一次" }

  $work = New-WorkFolder $Place
  $kept = "before-update-$Stamp-$PID"; $origin = Join-Path $Place "pinned\$kept"
  $isCut = $false
  try {
    # The folder these come from stays as it is.
    foreach ($name in $names) { if ($new[$name]) { $copy = Join-Path $work "files\$name"; $null = [IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($copy)); [IO.File]::Copy((Join-Path $Here $name), $copy); [IO.File]::SetAttributes($copy, 'Normal') } }
    if ($isClone) {
      # Git has to know the new version before it can say that this is it. In a file, for it can doubt the folder of the download too.
      $pack = (Join-Path $work 'new.bundle').Replace('\', '/')
      $told = Invoke-Git $Here 'bundle', 'create', $pack, 'HEAD'
      if ($told.Code -eq 0) { $told = Invoke-Git $Place 'fetch', '--quiet', '--no-tags', $pack, 'HEAD' }
      if ($told.Code -ne 0) { throw "Git 没有收下新版：$($told.Text)" }
    }
    $null = [IO.Directory]::CreateDirectory($origin)
    $text = ConvertTo-Json ([ordered]@{ from = $before; to = $version; head = $head; commit = $commit; kept = $kept; before = $old; after = $new }) -Depth 3
    $bytes = [Text.Encoding]::UTF8.GetBytes($text)
    $stream = [IO.File]::Create("$work\note.json"); try { $stream.Write($bytes, 0, $bytes.Length); $stream.Flush($true) } finally { $stream.Dispose() } # On the disk before anything changes.
    [IO.File]::Move("$work\note.json", (Join-Path $Place $Unfinished))
    $isCut = $true # Ctrl+C can come at any moment from here on. It runs the finally below, but no catch.
    $name = ''
    try {
      foreach ($name in $names) {
        Switch-File $(if ($new[$name]) { Join-Path $work "files\$name" }) (Join-Path $Place $name) (Join-Path $origin $name) $old[$name]
        if ((Get-Digest (Join-Path $origin $name)) -cne $old[$name]) { throw '它刚刚又被改过' }
      }
      $name = ''
      $odd = @($names | Where-Object { (Get-Digest (Join-Path $Place $_)) -cne $new[$_] })
      if ($odd) { throw "换好以后又不一样了：$(Format-Name $odd)" }
      if ($isClone) {
        # Only what is different between the two, and only while the last commit is still the same one.
        $told = Invoke-Git $Place 'read-tree', '-m', '-i', $head, $commit
        if ($told.Code -eq 0) { $told = Invoke-Git $Place 'update-ref', '-m', "$before -> $version", 'HEAD', $commit, $head }
        if ($told.Code -ne 0) { throw "Git 没有记下新版：$($told.Text)" }
      }
    } catch {
      $isCut = $false
      $why = "换文件的时候停下了。$(if ($name) { "${name}：" })$($_.Exception.GetBaseException().Message.TrimEnd('。', '.'))"
      $stuck = try { Undo-Update $Place } catch { $_.Exception.GetBaseException().Message }
      throw "$why。$(if ($stuck) { $stuck } else { '已经换过的都换回去了' })。有程序正在用这个文件夹里的文件，就先关掉它，再来一次"
    }
    $isCut = $false
    $null = Remove-UpdateNote $Place
  } finally {
    Remove-WorkFolder $work
    if ($isCut) { Write-Host "  还没有换完，文件夹里新旧混在一起。原来的文件都在 $origin。再更新一次，会先换回原来的，再换成新版。" -ForegroundColor Yellow }
  }
  Write-Host "从 $before 更新到了 $version，换下来的文件留在 $origin。" -ForegroundColor Green
  return $true
}

#endregion
#region Repair

# What has to be settled first. Until then nothing is changed.
function Get-Blocker($Results, [string[]]$Marks) {
  foreach ($item in $Results) {
    if ($item.State -ne '异常' -or $item.Id -notmatch '^(node|claude-files|codex-files)$|-user$') { continue }
    if (!$item.Mark -or $item.Mark -notin $Marks) { "$($item.Name)：$($item.Detail)。$($item.Advice)" }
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
    try { Move-Item -LiteralPath $From -Destination $To; return } catch { if ($try -ge 5) { throw } }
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
  if ($Now.Id -cne $Id -and !($Now.Mark -and $Agreed[$Id].Mark -ceq $Now.Mark)) { throw "$($Now.Name)：$($Now.Detail)。$($Now.Advice)" }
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
    # Only a plugin that is in use and has known contents is ever changed, and Claude itself has to say that it is.
    $list = Get-ClaudeList
    $plugin = Confirm-Loaded (Test-ClaudePlugin 'claude-official' $node) $list $node
    $isDue = $plugin.State -eq '正常' -and $plugin.Patch -cin 'stock', 'previous'
    if ($isDue -and $null -eq $list) { & $step '没有给官方插件打补丁：Claude 这次没有说出它装着哪些插件，不知道这个插件有没有启用。过一会儿再来一次。' }
    elseif ($isDue) {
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
if ($Replace -and !$Repair) {
  Write-Host '-Replace 要和 -Repair 一起用，没有做任何改动。' -ForegroundColor Red
  exit 2
}
if ($To -and (!$Update -or $To -notmatch '^v?\d{1,4}\.\d{1,4}\.\d{1,4}$')) {
  # After a comma and a space, the next one of several numbers ends up here.
  Write-Host $(if ($Replace) { '几个编号之间只用逗号隔开，不要有空格，例如 -Replace p1a2b3c4d,p5e6f7a8b。没有做任何改动。' } else { '-To 要和 -Update 一起用，后面写版本号，例如 -Update -To 1.3.0。没有做任何改动。' }) -ForegroundColor Red
  exit 2
}
if ($Here.StartsWith('\\')) {
  Write-Host '这个文件夹在网络位置上，Claude 不能从那里装插件，没有做任何改动。请把整个文件夹放到本机硬盘上，再来一次。' -ForegroundColor Red
  exit 2
}
if ($Into) {
  $place = Get-RealPath $Into
  $isNew = $false; $failure = ''
  Enter-Turn
  try { $isNew = Update-Place $place } catch { $failure = $_.Exception.GetBaseException().Message.TrimEnd('。', '.') } finally { Exit-Turn }
  if ($failure) { Write-Host "没有更新。$failure。" -ForegroundColor Red; exit $(if (Get-Unfinished $place) { 1 } else { 2 }) }
  if (!$isNew) { Write-Host "这个文件夹里已经正好是 $($ClaudePlugins['opener'].Version)，没有换文件。" }
  exit $(if ($isNew) { 0 } else { 3 })
}
if ($Update) {
  Write-Host '从 GitHub 取协作通道补丁的新版…' -ForegroundColor White
  $code = 2
  try {
    Enter-Turn
    try { $new = Save-Release ($To -replace '^v') } finally { Exit-Turn }
    # The new version puts itself here. This is still the old one.
    & powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $new 'check-channel.ps1') -Into $Here
    $code = $LASTEXITCODE
  } catch { Write-Host "没有更新。$($_.Exception.GetBaseException().Message.TrimEnd('。', '.'))。" -ForegroundColor Red }
  finally { Remove-WorkFolder (Join-Path $Pinned "update-$Stamp-$PID") }
  # The new version has said why, unless something ended it from outside.
  if (Get-Unfinished $Here) {
    if ($code -ne 2) { Write-Host '文件夹里新旧混在一起，没有接着安装。再更新一次，会先换回原来的，再换成新版。' -ForegroundColor Red }
    exit 1
  }
  if ($code -notin 0, 3) {
    if ($code -ne 2) { Write-Host '更新中途停下了，没有接着安装。再更新一次试试。' -ForegroundColor Red }
    # An update that was cut off before is undone first, and 1.0.0 cannot begin another one by itself.
    if ((Read-Text (Join-Path $Here 'check-channel.ps1')) -notmatch '\$Update\b') {
      Write-Host ('文件夹里现在是原来的 1.0.0，它自己不会更新。再来的时候，照 ' + ($Repository -replace '\.git$') + ' 上“更新”里写给 1.0.0 的三条命令做。') -ForegroundColor Yellow
    }
    exit 2
  }
  # Only when exactly this version is here now, and it installs itself too.
  & powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $Here 'check-channel.ps1') -Repair
  $isNew = $code -eq 0; $code = $LASTEXITCODE
  if ($isNew -and $code) {
    Write-Host ''
    Write-Host ('这个文件夹里已经换成新版，但是' + $(if ($code -eq 2) { '还没有开始安装，两个应用用的还是以前装的' } else { '安装没有全部完成，有的部分可能已经换了，以上面最后的检查结果为准' }) + '。照上面的说明处理好，再双击“安装或修复.cmd”，会接着装。') -ForegroundColor Red
    exit 1
  }
  exit $code
}
$needed = @('.claude-plugin\marketplace.json') + @('.claude-plugin\plugin.json', 'hooks\hooks.json', 'hooks\open-review.js', 'hooks\resend.mjs', 'scripts\ask-claude.mjs', 'scripts\update.mjs', 'scripts\update-state.mjs' | ForEach-Object { "codex-review\$_" }) | ForEach-Object { Join-Path $OpenerSource $_ }
$needed += $Adapter, $Sidebar, (Join-Path $Here 'section\companion-section.mjs'), $Shim, $RuleTemplate
if ($needed | Where-Object { !(Test-Path -LiteralPath $_ -PathType Leaf) }) {
  $cut = if (Get-Unfinished $Here) { Test-Version } # The new files can still be missing then, and another download would not help.
  Write-Host $(if ($cut) { "$($cut.Detail)。$($cut.Advice)" } else { '工具文件夹不完整，没有做任何改动。请重新下载整个项目，不要单独移动这个脚本。' }) -ForegroundColor Red
  exit 2
}
$twice = 'CLAUDE_CONFIG_DIR', 'CLAUDE_CODE_PLUGIN_CACHE_DIR', 'CODEX_HOME' + $BridgeVariables | Where-Object { @(Get-OwnVariable $_).Count -gt 1 }
if ($twice) {
  Write-Host ('Claude 的 settings.json 里，{0} 用大写和小写各写了一遍，内容还不一样，不知道该听哪一个，没有做任何改动。告诉 Claude：“settings.json 的 env 里，把这个变量只留一个”，再来一次。' -f ($twice -join '、')) -ForegroundColor Red
  exit 2
}
# Claude takes these from the environment and from its settings alike.
foreach ($item in @('CLAUDE_CONFIG_DIR', $ClaudeHome), @('CLAUDE_CODE_PLUGIN_CACHE_DIR', "$ClaudeHome\plugins"), @('CODEX_HOME', $CodexHome)) {
  foreach ($place in [Environment]::GetEnvironmentVariable($item[0]), [string](Get-OwnVariable $item[0])) {
    if (!$place -or (Test-SamePath $place $item[1])) { continue }
    Write-Host "环境变量或者 Claude 的 settings.json 里，$($item[0]) 改到了 $place。这套通道只支持默认位置 $($item[1])，没有做任何改动。" -ForegroundColor Red
    exit 2
  }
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
$Agreed = @{}
$marks = @($Replace -split '[,，、\s]+' | Where-Object { $_ })
foreach ($item in $results | Where-Object { $_.Mark -and $_.Mark -in $marks }) { $Agreed[($item.Id -replace '-(kept|user)$')] = $item }
$gone = @($marks | Where-Object { $_ -notin $Agreed.Values.Mark })
if ($gone) {
  Write-Host ''; Write-Host "上面的结果里没有编号 $($gone -join '、')，没有做任何改动。那个插件可能已经换好了，也可能后来又变过，编号跟着变了。还要换的话，照上面现在写着的编号再来一次。" -ForegroundColor Red
  exit 2
}
$todo = @($results | Where-Object State -eq '异常' | ForEach-Object Id) + @($Agreed.Keys)
$failure = ''
$isRepaired = $false
if ($Repair -and $todo) {
  $blockers = @(Get-Blocker $results $marks)
  if ($blockers) {
    Write-Host ''; Write-Host '还不能安装，没有做任何改动。先处理好：' -ForegroundColor Red
    foreach ($line in $blockers) { Write-Host "  $line" }
    exit 2
  }
  Enter-Turn
  # Another window can have updated this folder while this one was still looking, or have been closed halfway.
  $now = try { [string](Get-Value (Read-Json (Join-Path $Here $Manifest)) 'version') } catch { }
  if ((Get-Unfinished $Here) -or ($now -and $now -cne $ClaudePlugins['opener'].Version)) {
    Exit-Turn
    Write-Host ''; Write-Host '检查的时候，另一个窗口更新过这个文件夹，所以这边没有做任何改动。再来一次。' -ForegroundColor Red
    exit 2
  }
  $note = Get-UpdateNote $Here
  if ($note -and (Test-Done $Here $note)) { $null = Remove-UpdateNote $Here } # Somebody brought it to its end by hand.
  Write-Host ''; Write-Host '开始安装或修复：'
  foreach ($item in $Agreed.Values) { Write-Host "  会换成核对过的固定版：$($item.Name)（现在$($item.Detail -replace '，没有改动')）" }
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
