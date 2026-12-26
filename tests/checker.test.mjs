// Runs parts of check-channel.ps1 in Windows PowerShell 5.1 with a profile folder of their own.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { REPOSITORY, VERSION } from "../plugin/codex-review/scripts/update-state.mjs";

const raw = readFileSync("check-channel.ps1");
const script = raw.toString("utf8").replaceAll("\r\n", "\n");
const windows = process.env.SystemRoot;
const powershell = join(windows, "System32/WindowsPowerShell/v1.0/powershell.exe");
mkdirSync("work/tmp", { recursive: true });
const temporary = () => mkdtempSync(resolve("work/tmp", "checker-"));
// This project can be in any folder, so a path goes into PowerShell code as a string of its own.
const literal = path => `'${path.replaceAll("'", "''")}'`;
// Every folder and plugin the script knows, for the profile named in USERPROFILE at that moment.
const constants = "$Here=$PSScriptRoot\n" + script.slice(script.indexOf("$Pinned = "), script.indexOf("#region Files"));
const manifest = "plugin/codex-review/.claude-plugin/plugin.json";
const files = ["Test-There", "Read-Text", "ConvertFrom-JsonText", "Read-Json", "Get-Value", "Get-Keys", "Get-OwnVariable", "Test-SamePath", "Get-TreeHash", "Test-SameTree", "Get-TreeDigest", "Get-TextDigest", "Test-Shut", "Backup-Beside"];
const rules = ["Get-RuleBlock", "Test-SendCommand", "Set-RuleBlock", "Update-RulePlace", "Get-ReadFault", "Restore-Rule", "Test-Rules"];
const checks = ["New-Result", "Get-Proof", "Test-OwnFolder", "Test-OwnSource", "Get-Shared", "Get-CodexShared", "Get-ProjectNote", "Get-ReplaceAdvice", "Get-PatchState", "Test-Source", "Test-Loads", "Test-Stranger", "Test-ClaudePlugin", "Get-ClaudeList", "Confirm-Loaded", "Test-Loaded", "Test-CodexFiles", "Test-CodexBridge", "Get-WindowsVariable", "Test-OldData", "Assert-Works"];
const updating = ["Invoke-Program", "Invoke-Online", "Get-Digest", "Invoke-Git", "Get-GitName", "Get-GitHead", "Get-Changed", "Format-Name", "Get-UpdateNote", "Get-Stage", "Get-Whole", "Test-Clean", "Test-Done", "Get-Lost", "Get-Unfinished", "Remove-UpdateNote", "Switch-File", "Undo-Update", "Enter-Update", "New-WorkFolder", "Remove-WorkFolder", "Save-Release", "Update-Place"];
const unfinished = script.slice(script.indexOf("$Unfinished = "), script.indexOf("\n", script.indexOf("$Unfinished = ")));
function put(root, entries) {
  for (const [name, content] of Object.entries(entries)) {
    mkdirSync(dirname(join(root, name)), { recursive: true });
    writeFileSync(join(root, name), typeof content === "string" || Buffer.isBuffer(content) ? content : JSON.stringify(content));
  }
}

function part(name) {
  const from = script.indexOf(`function ${name}`), end = script.indexOf("\n}\n", from), line = script.indexOf("\n", from);
  assert.ok(from >= 0 && end > from, name);
  // A function on one line closes on that line.
  return /\}\s*$/.test(script.slice(from, line)) ? script.slice(from, line + 1) : script.slice(from, end + 3);
}

// Where Git is, to be put into a PATH.
const gits = execFileSync("where.exe", ["git.exe"], { encoding: "utf8" }).split(/\r?\n/).filter(Boolean).slice(0, 1).map(path => `${dirname(path)};`).join("");
// Git without the user's own settings, which may ask for a signature under every commit.
const plain = { ...process.env, GIT_CONFIG_GLOBAL: "NUL" };

// Opens a file so that others cannot. A virus scanner can still be looking at one that was only just written.
const hold = "function Open-Held($path,$share='None',$mode='Open',$access='Read'){ for($n=1;;$n++){ try{ return [IO.File]::Open($path,$mode,$access,$share) }catch{ if($n -ge 50){ throw }; [Threading.Thread]::Sleep(100) } } }";
// The time only has to end what hangs. On a computer that is busy with something else, everything here takes several times as long.
function run(folder, names, body, env = {}, seconds = 180) {
  const file = join(folder, "test.ps1");
  writeFileSync(file, `\uFEFF$ErrorActionPreference='Stop'\n[Console]::OutputEncoding=[Text.Encoding]::UTF8\n${hold}\n${names.map(part).join("\n")}\n${body}`);
  const result = spawnSync(powershell, ["-NonInteractive", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", file], {
    cwd: folder, encoding: "utf8", windowsHide: true, timeout: seconds * 1000,
    env: {
      SystemRoot: windows, PATH: `${windows}\\System32`, PATHEXT: ".COM;.EXE;.BAT;.CMD", USERPROFILE: folder, TEMP: folder, TMP: folder, LOCALAPPDATA: folder, APPDATA: folder,
      PSModulePath: join(windows, "System32/WindowsPowerShell/v1.0/Modules"), ...env
    }
  });
  assert.equal(result.status, 0, (result.stderr || String(result.error ?? "") || result.stdout).slice(0, 900));
  return result.stdout.trim();
}

test("the script declares UTF-8 to Windows PowerShell 5.1", () => {
  assert.deepEqual([...raw.subarray(0, 3)], [0xef, 0xbb, 0xbf]);
  assert.match(new TextDecoder("utf-8", { fatal: true }).decode(raw), /协作复核/);
});

test("no message is cut at a Chinese quotation mark or swallowed by a variable name", () => {
  // PowerShell accepts “ and ” as string delimiters, so they end a double-quoted string without a syntax
  // error. And a Chinese character right behind $name belongs to the name.
  const out = run(temporary(), [], String.raw`
function Show-Odd($Tokens,$File){
  foreach($t in $Tokens){
    $text=$t.Extent.Text
    if(($t.Kind -eq 'Variable' -and $text -match '[^\x00-\x7F]') -or ($t.Kind -in 'StringExpandable','StringLiteral' -and ([int]$text[0] -gt 127 -or [int]$text[-1] -gt 127))){ "$File $($t.Extent.StartLineNumber)" }
    if($t.NestedTokens){ Show-Odd $t.NestedTokens $File }
  }
}
foreach($file in ${literal(resolve("check-channel.ps1"))},${literal(resolve("tests/verify.ps1"))}){
  $tokens=$errors=$null
  $null=[Management.Automation.Language.Parser]::ParseFile($file,[ref]$tokens,[ref]$errors)
  $errors | ForEach-Object { "$file $($_.Extent.StartLineNumber) $($_.Message)" }
  Show-Odd $tokens $file
}
'done'
`);
  assert.equal(out, "done");
});

test("it reports the underlying cause and patches only a plugin in use with known contents", () => {
  const folder = temporary();
  put(folder, { "sessions/session.json": "{}" });
  const out = run(folder, ["New-Result", "Get-Value", "Get-Keys", "Get-OwnVariable", "Get-PatchState", "Test-ClaudeSection", "Test-Adapter", "Test-CodexSection", "Test-Due", "Get-WindowsVariable", "Test-OldData", "Assert-Works", "Confirm-Loaded", "Test-Loaded", "Repair-Channel"], String.raw`
$ClaudeHome=$CodexHome=$PSScriptRoot;$ClaudePlugins=@{'claude-official'=@{Key='codex@openai-codex'}}
$LocalPlugins=$PSScriptRoot;$Desk=Join-Path $PSScriptRoot 'desk'
$Adapter='adapter';$Sidebar='sidebar';$OldData=@()
function Get-Program($name){return 'simulated'}
function Read-Json {return @{entrypoint='claude-desktop';pid=1}}
function Save-AllUpstream {}
function Get-ClaudeList { , @(@{id='codex@openai-codex';scope='user';enabled=$true}) }
function Get-Process {return @{ProcessName=$running}}
function Invoke-Program($path,$arguments,$timeout){
  if($path -ne 'simulated'){throw 'unexpected real program'}
  if($arguments[0] -eq 'sidebar'){
    if($arguments[2] -eq '--create'){$script:created++;return @{Code=0;Text='ok'}}
    return @{Code=$probeCode;Text=$reason}
  }
  switch ($arguments[1]){
    '--check-section' {return @{Code=$probeCode;Text=$reason}}
    'check' {if($odd){return @{Code=$odd[0];Text=$odd[1]}};return @{Code=([int]($state -ne 'enabled'))*2;Text=$state}}
    'apply' {$script:applied++;return @{Code=0;Text='enabled'}}
  }
}
$running='claude';$probeCode=2
foreach($reason in '已隐藏','存在重名分区','没有找到同名分区','没有已加载分区功能的 Claude 对话响应','未能读取分区'){
  $v=Test-ClaudeSection 'simulated'
  if($v.State -ne '注意' -or $v.Detail -cne $reason){throw "Lost section reason $reason"}
}
$probeCode=0; if((Test-ClaudeSection 'simulated').State -ne '正常'){throw 'A section that was found'}
$running='other'; if((Test-ClaudeSection 'simulated').State -ne '注意'){throw 'Not looked at, and still fine'}
# The state of the plugin itself is a test of its own. Here it says what it was told.
function Test-ClaudePlugin($id,$node){ if($id -ne 'claude-official'){throw $id}; New-Result $plugin[0] 'x' $plugin[1] '' '' '' (Get-PatchState $node) }
foreach($plugin in @('claude-official','正常'),@('claude-official-user','注意'),@('claude-official-kept','注意')){
  foreach($state in 'stock','previous','incomplete','different','enabled'){
    $script:applied=0
    $v=Test-Adapter (Test-ClaudePlugin 'claude-official' 'simulated')
    $expected=if($plugin[1] -eq '正常'){@{stock='adapter 异常';previous='adapter 异常';enabled='adapter 正常'}[$state]}else{'adapter-kept 注意'}
    if(!$expected){$expected='adapter-unknown 注意'}
    if("$($v.Id) $($v.State)" -ne $expected){throw "State of $state for $($plugin[0]): $($v.Id) $($v.State)"}
    if($script:applied){throw 'Read-only inspection tried to change something'}
    # Also after the first download, when nothing was known about the plugin before.
    foreach($step in 'adapter','pinned','claude-official'){
      $script:applied=0
      if($step -eq 'claude-official'){ function Install-Official {}; function Backup-Beside {} }
      try{ Repair-Channel @($step) }catch{ if($plugin[1] -eq '正常'){throw} }
      if($script:applied -ne [int]($plugin[1] -eq '正常' -and $state -in 'stock','previous')){throw "Repair guard $step $state $($plugin[0])"}
    }
  }
}
# No answer says nothing about the plugin, so nobody is told to replace it.
$plugin='claude-official','正常'
foreach($odd in @(1,''),@(-1,'different'),@(2,''),@(0,'stock'),@(2,'enabled')){
  $script:applied=0
  $v=Test-Adapter (Test-ClaudePlugin 'claude-official' 'simulated')
  if($v.Id -ne 'adapter-unknown' -or $v.State -ne '注意' -or $v.Mark -or $v.Advice -match 'Replace'){throw "Exit code $($odd[0]) was taken for an answer"}
  Repair-Channel @('adapter','pinned')
  if($script:applied){throw 'Patched without knowing the contents'}
}
$reason='存在重名的分区'
foreach($case in @(0,'正常','section'),@(2,'注意','section-unknown'),@(3,'注意','section-outside'),@(4,'异常','section')){
  $probeCode=$case[0];$script:created=0
  $v=Test-CodexSection 'simulated'
  if($v.State -ne $case[1] -or $v.Id -ne $case[2]){throw "Section code $probeCode"}
  if($script:created){throw 'A check created a section'}
}
Repair-Channel @('section')
if($script:created -ne 1){throw 'Repair did not create the section once'}
'fixture-ok'
`);
  assert.equal(out.split(/\r?\n/).at(-1), "fixture-ok");
});

// What a repair may touch: only a result whose id is the plain name of a step.
test("a plugin the user already has is neither replaced nor repaired", () => {
  const folder = temporary(), needed = { "claude-official": "scripts/codex-companion.mjs", "claude-bridge": "scripts/mcp.mjs", opener: "scripts/ask-claude.mjs" };
  const key = { "claude-official": "codex@openai-codex", "claude-bridge": "multi-agent-bridge@keeveeg", opener: "codex-review@codex-claude-channel" };
  const bridge = "pinned/multi-agent-bridge-2.1.1";
  put(folder, { [`${bridge}/plugins/multi-agent-bridge/scripts/mcp.mjs`]: "bridge", "plugin/codex-review/scripts/ask-claude.mjs": "opener" });
  const github = ref => ({ source: "github", repo: "openai/codex-plugin-cc", ...(ref && { ref }) }), git = { source: "git", url: "https://example.invalid/bridge.git" };
  const own = { source: "directory", path: join(folder, bridge) }, ok = "正常", note = "注意", bad = "异常", pin = github("v1.0.6");
  const elsewhere = drive => ({ ...own, path: `${drive}:\\old\\${bridge.replaceAll("/", "\\")}` });
  // Folders of the user's own that only end like one of this project, and another copy of this project.
  const alike = join(folder, "theirs", bridge), channelAlike = join(folder, "theirs/.claude/codex-claude-channel"), folderSource = path => ({ source: "directory", path });
  put(folder, { "theirs/readme.txt": "", [`theirs/${bridge}/x`]: "", "theirs/.claude/codex-claude-channel/x": "", "theirs/codex-claude-channel/x": "", "another/check-channel.ps1": "", [`another/${bridge}/x`]: "" });
  // A drive that is not there any more must not end the check.
  const gone = "QXWVUJ".split("").find(letter => !existsSync(`${letter}:/`));
  const cases = [
    // id, what is there, expected id, state, whether -Replace may change it, so it gets a mark, and what it says. A source is registered in
    // two places: known is what Claude has fetched, declared what its settings name. Usually the same.
    ["claude-official", {}, "claude-official", bad, false],
    ["claude-official", { source: pin, version: "1.0.6" }, "claude-official", ok, false],
    ["claude-official", { source: pin, version: "1.0.6", lost: true }, "claude-official", bad, false],
    ["claude-official", { source: pin, version: "1.0.6", patch: "incomplete" }, "claude-official", bad, false],
    ["claude-official", { source: pin, version: "1.0.6", lost: "partly", patch: "incomplete" }, "claude-official", bad, false],
    ["claude-official", { source: pin, version: "1.0.6", lost: "partly", patch: "different" }, "claude-official-user", note, true],
    ["claude-official", { source: pin, version: "1.0.6", on: null, patch: "different" }, "claude-official-user", note, true],
    // Nobody can tell what is in it. That matters only when a repair would replace it.
    ["claude-official", { source: pin, version: "1.0.6", patch: "" }, "claude-official", ok, false],
    ["claude-official", { source: pin, version: "1.0.6", lost: "partly", patch: "" }, "claude-official-user", note, true],
    ["claude-official", { source: pin, version: "1.0.6", lost: "partly", patch: "", before: true }, "claude-official", bad, false],
    ["claude-official", { source: pin, version: "1.0.6", patch: "different" }, "claude-official-kept", note, true],
    ["claude-official", { source: pin, version: "1.0.6", lost: true, scopes: ["user", "project"] }, "claude-official-user", note, false, /同一个来源还有 codex@openai-codex（装在项目里的那份），所以这里不会替你换。不再用的话，先卸掉，再来一次。codex@openai-codex 装在某个项目里/],
    ["claude-official", { source: pin, version: "1.0.6", patch: "incomplete", beside: "other@openai-codex" }, "claude-official-user", note, false],
    ["claude-official", { source: pin, version: "1.0.6", patch: "different", beside: "other@openai-codex" }, "claude-official-kept", note, false],
    ["claude-official", { source: pin, version: "1.0.6", patch: "incomplete", beside: "other@openai-codex", besideIn: "D:\\y" }, "claude-official-user", note, false, /还有 other@openai-codex，所以这里不会替你换。不再用的话，先卸掉，再来一次。other@openai-codex 装在项目 D:\\y 里，现在找不到/],
    ["claude-official", { source: github(), version: "1.0.6" }, "claude-official", ok, false],
    ["claude-official", { source: github(), version: "1.0.6", patch: "incomplete" }, "claude-official-user", note, true],
    ["claude-official", { source: github("v1.0.5"), version: "1.0.5" }, "claude-official-kept", note, true],
    ["claude-official", { source: github("v1.0.5"), version: "1.0.5", on: false }, "claude-official-user", note, false],
    ["claude-official", { source: github("v1.0.5"), version: "1.0.5", scopes: ["project"] }, "claude-official-user", note, false],
    ["claude-official", { source: github("v1.0.5"), version: "1.0.5", lost: true }, "claude-official-user", note, true],
    ["claude-official", { source: pin, version: "1.0.5" }, "claude-official-kept", note, true],
    ["claude-official", { source: github(), version: "1.0.7", scopes: ["user", "project"] }, "claude-official-kept", note, false],
    ["claude-official", { source: github(), version: "1.0.7", beside: "other@openai-codex" }, "claude-official-kept", note, false],
    ["claude-official", { source: { source: "directory", path: folder }, version: "1.0.6" }, "claude-official-kept", note, true],
    ["claude-official", { source: github() }, "claude-official-user", note, true],
    // Another one of that name brings the commands along or it does not.
    ["claude-official", { twin: "codex@elsewhere" }, "claude-official-kept", note, false, /只是名字相同，不是 OpenAI 的官方插件。审核不受影响.*先卸掉它/],
    ["claude-official", { twin: "codex@elsewhere", also: { "twin/scripts/codex-companion.mjs": "" } }, "claude-official-kept", note, false, /一般也能用/],
    ["claude-official", { ghost: "codex@elsewhere" }, "claude-official-user", note, false],
    ["claude-official", { ghost: "codex@elsewhere", seen: true }, "claude-official-user", note, false],
    ["claude-official", { twin: "bridge-claude-codex@claude-codex-local" }, "claude-official", bad, false],
    ["claude-official", { near: "codex@elsewhere" }, "claude-official-user", note, false, /codex@elsewhere 装在项目 D:\\x 里，现在找不到这个文件夹。.*建一个同名的空文件夹/],
    ["claude-official", { near: "codex@elsewhere", project: folder }, "claude-official-user", note, false, /codex@elsewhere 装在项目 .+ 里，那一份要在那里卸。$/],
    ["claude-official", { beside: "other@openai-codex" }, "claude-official-user", note, false],
    // Registered in one of the two places only, or differently in each.
    ["claude-official", { source: github(), known: null, version: "1.0.6", beside: "other@openai-codex" }, "claude-official-user", note, false],
    ["claude-official", { source: github(), known: null, version: "1.0.6" }, "claude-official-user", note, false],
    ["claude-official", { source: github("v1.0.5"), declared: null, version: "1.0.5" }, "claude-official-kept", note, true],
    ["claude-official", { source: null, version: "1.0.6" }, "claude-official-user", note, true],
    ["claude-official", { source: pin, known: null, version: "1.0.6" }, "claude-official", bad, false],
    ["claude-official", { source: pin, known: null, version: "1.0.6", patch: "different" }, "claude-official-user", note, true],
    ["claude-official", { source: pin, declared: null, version: "1.0.6" }, "claude-official", ok, false],
    ["claude-official", { source: pin, declared: github(), version: "1.0.6", lost: true }, "claude-official-user", note, true],
    // What Claude fetched from a source can be gone while the plugin itself is all there.
    ["claude-official", { source: pin, version: "1.0.6", copy: "installed" }, "claude-official", ok, false],
    ["claude-official", { source: pin, version: "1.0.6", copy: "gone" }, "claude-official", bad, false],
    ["claude-official", { source: github("v1.0.5"), version: "1.0.5", copy: "gone" }, "claude-official-user", note, true],
    // Its files seem to be all there, and Claude still cannot use it. Whose it is decides, as always.
    ["claude-official", { source: pin, version: "1.0.6", unread: "no good" }, "claude-official", bad, false, /Claude 读不了它.*（no good）/],
    ["claude-official", { source: pin, version: "1.0.6", unread: "no good", patch: "" }, "claude-official-user", note, true, /看不出里面有没有改过的内容/],
    ["claude-official", { source: pin, declared: github(), version: "1.0.6", unread: "no good" }, "claude-official-user", note, true, /登记过别的来源或版本/],
    ["claude-official", { source: pin, version: "1.0.6", unread: "no good", beside: "other@openai-codex" }, "claude-official-user", note, false, /Claude 读不了它.*没有改动/],
    ["claude-bridge", { source: own, version: "2.1.1", unread: "no good" }, "claude-bridge", bad, false],
    ["claude-bridge", { source: git, version: "2.1.1", content: "bridge", unread: "no good" }, "claude-bridge-user", bad, true],
    ["opener", { source: { source: "directory" }, version: "1.0.0", content: "opener", unread: "no good" }, "opener", bad, false],
    ["claude-bridge", {}, "claude-bridge", bad, false],
    ["claude-bridge", { source: own, version: "2.1.1" }, "claude-bridge", ok, false],
    ["claude-bridge", { source: elsewhere("D"), version: "2.1.1" }, "claude-bridge", bad, false],
    ["claude-bridge", { source: elsewhere(gone), version: "2.1.1" }, "claude-bridge", bad, false],
    ["claude-bridge", { source: folderSource(join(folder, "another", bridge)), version: "2.1.1" }, "claude-bridge", bad, false],
    ["claude-bridge", { source: folderSource(alike), version: "2.1.1" }, "claude-bridge-kept", note, true],
    ["claude-bridge", { source: folderSource(alike), version: "2.1.1", content: "bridge" }, "claude-bridge-kept", note, true],
    ["claude-bridge", { source: folderSource(alike), version: "2.1.1", lost: true }, "claude-bridge-user", bad, true],
    ["claude-bridge", { source: own, declared: folderSource(alike), version: "2.1.1" }, "claude-bridge-kept", note, true],
    ["claude-bridge", { source: elsewhere("D"), version: "2.1.1", beside: "bridge-claude-codex@keeveeg" }, "claude-bridge-user", bad, false],
    ["claude-bridge", { source: own, declared: elsewhere("D"), version: "2.1.1" }, "claude-bridge", bad, false],
    ["claude-bridge", { source: own, known: null, version: "2.1.1" }, "claude-bridge", bad, false],
    ["claude-bridge", { source: own, declared: git, version: "2.1.1", content: "bridge" }, "claude-bridge-kept", note, true],
    ["claude-bridge", { source: null, version: "2.1.1", content: "bridge" }, "claude-bridge", bad, false],
    ["claude-bridge", { source: null, version: "2.1.1", content: "changed" }, "claude-bridge-user", bad, true],
    ["claude-bridge", { source: own, version: "2.1.1", on: null }, "claude-bridge", bad, false],
    ["claude-bridge", { source: own, version: "2.1.1", on: false }, "claude-bridge-user", bad, false],
    ["claude-bridge", { source: own, version: "2.1.1", scopes: ["local"] }, "claude-bridge-user", bad, false],
    ["claude-bridge", { source: git, version: "2.1.1", content: "bridge" }, "claude-bridge", ok, false],
    ["claude-bridge", { source: git, version: "2.1.1", content: "changed" }, "claude-bridge-kept", note, true],
    ["claude-bridge", { source: git, version: "2.0.0", lost: true }, "claude-bridge-user", bad, true],
    ["claude-bridge", { source: git, version: "2.0.0", beside: "bridge-claude-codex@keeveeg" }, "claude-bridge-kept", note, false],
    ["claude-bridge", { twin: "multi-agent-bridge@multi-agent-local" }, "claude-bridge-kept", note, false],
    ["claude-bridge", { source: own, version: "2.1.1", twin: "multi-agent-bridge@multi-agent-local" }, "claude-bridge-kept", note, false],
    ["claude-bridge", { near: "multi-agent-bridge@multi-agent-local" }, "claude-bridge-user", bad, false],
    // Switched on in the settings, but not there: by itself, with its source, without its folder, and beside one that works.
    ["claude-bridge", { ghost: "multi-agent-bridge@multi-agent-local" }, "claude-bridge-user", bad, false],
    ["claude-bridge", { ghost: "multi-agent-bridge@multi-agent-local", seen: true }, "claude-bridge-user", bad, false],
    ["claude-bridge", { source: own, version: "2.1.1", ghost: "multi-agent-bridge@multi-agent-local" }, "claude-bridge-user", bad, false],
    ["claude-bridge", { twin: "multi-agent-bridge@multi-agent-local", from: elsewhere(gone) }, "claude-bridge-user", bad, false],
    ["claude-bridge", { twin: "multi-agent-bridge@multi-agent-local", from: { source: "directory", path: folder } }, "claude-bridge-kept", note, false],
    ["claude-bridge", { twin: "multi-agent-bridge@multi-agent-local", copy: "gone" }, "claude-bridge-user", bad, false],
    ["claude-bridge", { twin: "multi-agent-bridge@multi-agent-local", copy: "twin/x" }, "claude-bridge-kept", note, false],
    ["claude-bridge", { ghost: "multi-agent-bridge@first", twin: "multi-agent-bridge@multi-agent-local" }, "claude-bridge-kept", note, false],
    // Under a name it had before. One that is switched off does no harm.
    ["claude-bridge", { twin: "bridge-claude-codex@claude-codex-local" }, "claude-bridge-user", bad, false],
    ["claude-bridge", { source: own, version: "2.1.1", ghost: "codex-claude-desktop-bridge@codex-claude-desktop-local" }, "claude-bridge-user", bad, false],
    ["claude-bridge", { near: "bridge-claude-codex@claude-codex-local" }, "claude-bridge-user", bad, false],
    ["claude-bridge", { beside: "bridge-claude-codex@claude-codex-local" }, "claude-bridge", bad, false],
    ["opener", {}, "opener", bad, false],
    ["opener", { source: { source: "directory" }, version: "1.0.0", content: "opener" }, "opener", ok, false],
    ["opener", { source: { source: "directory" }, version: "1.0.0", content: "older" }, "opener", bad, false, /装着的是 1\.0\.0，这个文件夹里是 \d+\.\d+\.\d+/],
    ["opener", { source: { source: "directory" }, version: VERSION, content: "older" }, "opener", bad, false, /内容和这个工具文件夹里的不一样/],
    ["opener", { source: folderSource(channelAlike), version: "1.0.0", content: "older" }, "opener-kept", note, true],
    ["opener", { source: folderSource(join(folder, "theirs/codex-claude-channel")), version: "1.0.0", content: "older" }, "opener-kept", note, true],
    ["opener", { source: folderSource("D:\\gone\\codex-claude-channel"), version: "1.0.0", content: "older" }, "opener-kept", note, true],
    ["opener", { source: folderSource("D:\\old home\\.claude\\codex-claude-channel"), version: "1.0.0", content: "opener" }, "opener", bad, false],
    ["opener", { twin: "codex-review@elsewhere", also: { "twin/scripts/ask-claude.mjs": "x" } }, "opener-user", bad, false, /已经有同名的扩展 codex-review@elsewhere/],
    // One that only shares the name does no harm, unless it brings hooks: Claude runs those of one of them.
    ["opener", { twin: "codex-review@elsewhere" }, "opener", bad, false, /没有安装/],
    ["opener", { source: { source: "directory" }, version: "1.0.0", content: "opener", twin: "codex-review@elsewhere" }, "opener", ok, false],
    ["opener", { twin: "codex-review@elsewhere", also: { "twin/hooks/hooks.json": "{}" } }, "opener-user", bad, false],
    ["opener", { twin: "codex-review@elsewhere", also: { "twin/.claude-plugin/plugin.json": { hooks: { Stop: [] } } } }, "opener-user", bad, false],
    ["opener", { twin: "codex-review@elsewhere", record: { entryDeclarations: { hooks: { Stop: [] } } } }, "opener-user", bad, false, /已经有同名的扩展/],
    ["opener", { twin: "codex-review@elsewhere", record: { installPath: join(folder, "gone") } }, "opener-user", bad, false, /没有装好/],
    // With every hook switched off the extension is there and does nothing. Known before anything is installed.
    ["opener", { settings: { disableAllHooks: true } }, "opener-user", bad, false, /disableAllHooks/],
    ["opener", { settings: { disableAllHooks: true }, source: { source: "directory" }, version: "1.0.0", content: "opener" }, "opener-user", bad, false],
    ["opener", { settings: { disableAllHooks: false }, source: { source: "directory" }, version: "1.0.0", content: "opener" }, "opener", ok, false],
    ["opener", { near: "codex-review@elsewhere" }, "opener-user", bad, false],
    ["opener", { ghost: "codex-review@elsewhere" }, "opener-user", bad, false],
    ["opener", { source: { source: "directory" }, version: "1.0.0", content: "opener", near: "codex-review@elsewhere" }, "opener-user", bad, false],
  ];
  cases.forEach(([id, now, ...expected], n) => {
    const home = join(folder, `${n}`), name = key[id], market = name.split("@")[1], path = join(home, "installed"), channel = join(home, ".claude/codex-claude-channel");
    const source = id === "opener" && now.source ? { path: channel, ...now.source } : now.source;
    const known = now.known === undefined ? source : now.known, declared = now.declared === undefined ? source : now.declared;
    const records = now.version ? (now.scopes ?? ["user"]).map(scope => ({ scope, version: now.version, installPath: path })) : [];
    const copy = now.copy && { installLocation: join(home, now.copy) };
    const on = now.on === undefined ? now.version && { [name]: true } : now.on === null ? {} : { [name]: now.on };
    put(home, {
      ".claude/settings.json": { ...now.settings, enabledPlugins: { ...on, ...(now.ghost && { [now.ghost]: true }), ...(now.twin && { [now.twin]: true }) }, ...(declared && { extraKnownMarketplaces: { [market]: { source: declared } } }) },
      ".claude/plugins/installed_plugins.json": { plugins: { ...(records.length && { [name]: records }), ...(now.beside && { [now.beside]: [now.besideIn ? { scope: "project", projectPath: now.besideIn } : { scope: "user" }] }), ...(now.near && { [now.near]: [{ scope: "project", projectPath: now.project ?? "D:\\x" }] }), ...(now.twin && { [now.twin]: [{ scope: "user", version: "9.9.9", installPath: join(home, "twin"), ...now.record }] }) } },
      ".claude/plugins/known_marketplaces.json": { ...(known && { [market]: { source: known, ...copy } }), ...(now.seen && { [now.ghost.split("@")[1]]: { source: git } }), ...(now.twin && { [now.twin.split("@")[1]]: { source: now.from ?? git, ...copy } }) },
      "twin/x": "", ...now.also,
      "patch.txt": now.patch ?? "enabled", "unread.txt": now.unread ?? "", ...(!now.before && { "downloaded.txt": "" }), ...(now.lost === "partly" && { "installed/x.txt": "x" }),
      ...(now.version && !now.lost && { [`installed/${needed[id]}`]: now.content ?? "x", "installed/.in_use/1": "", "installed/.orphaned_at": "1" }),
      ...(id === "opener" && now.content && { [`.claude/codex-claude-channel/codex-review/${needed.opener}`]: now.content }),
    });
  });
  const out = run(folder, [...files, ...checks], String.raw`
$constants={${constants}}
function Get-PatchState { Read-Text (Join-Path $env:USERPROFILE 'patch.txt') }
function Test-Upstream { Test-Path -LiteralPath (Join-Path $env:USERPROFILE 'downloaded.txt') }
'${cases.map(([id]) => id).join(",")}' -split ',' | ForEach-Object -Begin {$n=0} {
  $env:USERPROFILE=Join-Path $PSScriptRoot "$n";$n++
  . $constants
  $r=Test-ClaudePlugin $_ 'node' (Read-Text (Join-Path $env:USERPROFILE 'unread.txt'))
  "$($r.Id) $($r.State) $($r.Mark)|$($r.Detail)|$($r.Advice)"
}
`);
  const lines = out.split(/\r?\n/);
  cases.forEach(([id, now, name, state, can, said], n) => {
    const [found, , advice] = lines[n].split("|"), mark = found.split(" ")[2], at = `${id} ${JSON.stringify(now)} ${lines[n]}`;
    assert.equal(found, `${name} ${state} ${mark}`, at); assert.match(mark, can ? /^p[0-9a-f]{8}$/ : /^$/, at);
    // Whoever may say yes is told how, and nobody else is.
    assert.equal(/核对过的固定版|-Replace|\{mark\}/.test(advice), can, at); if (can) assert.ok(advice.endsWith(`想换成核对过的固定版，运行 check-channel.ps1 -Repair -Replace ${mark}。这个编号只认现在这一份。`), at);
    if (said) assert.match(lines[n], said);
  });
});

test("the same holds for the bridge in Codex", () => {
  const folder = temporary(), source = join(folder, "pinned/multi-agent-bridge-2.1.1"), name = "multi-agent-bridge@keeveeg", on = { [name]: true };
  put(source, { "plugins/multi-agent-bridge/scripts/mcp.mjs": "bridge" });
  const own = { type: "local", source: `\\\\?\\${source}` }, git = { type: "git", source: "https://example.invalid/bridge.git" }, moved = { type: "local", source: "D:\\old\\pinned\\multi-agent-bridge-2.1.1" };
  // One of the user's own that only ends like it, and another copy of this project.
  const alike = { type: "local", source: join(folder, "theirs/pinned/multi-agent-bridge-2.1.1") }, another = { type: "local", source: join(folder, "another/pinned/multi-agent-bridge-2.1.1") };
  put(folder, { "theirs/pinned/multi-agent-bridge-2.1.1/x": "", "another/pinned/multi-agent-bridge-2.1.1/x": "", "another/check-channel.ps1": "" });
  const there = { ".codex/plugins/cache/elsewhere/multi-agent-bridge/9.9.9/scripts/mcp.mjs": "x" };
  const cases = [
    // plugins, the registered source, the installed content, expected, more files
    [{}, null, "", "codex-bridge 异常 False"], [on, own, "bridge", "codex-bridge 正常 False"], [on, own, "changed", "codex-bridge 异常 False"], [on, own, "", "codex-bridge 异常 False"],
    [on, moved, "bridge", "codex-bridge 异常 False"], [on, another, "bridge", "codex-bridge 异常 False"], [on, alike, "bridge", "codex-bridge-kept 注意 True"], [on, alike, "", "codex-bridge-user 异常 True"],
    [on, null, "bridge", "codex-bridge 异常 False"], [on, null, "changed", "codex-bridge-kept 注意 True"], [on, null, "", "codex-bridge-user 异常 True"],
    [{ [name]: false }, own, "bridge", "codex-bridge-user 异常 False"], [on, git, "bridge", "codex-bridge-kept 注意 True"], [on, git, "", "codex-bridge-user 异常 True"],
    [{ ...on, "other@keeveeg": true }, git, "bridge", "codex-bridge-kept 注意 False"], [{ ...on, "other@keeveeg": false }, moved, "bridge", "codex-bridge-user 异常 False"], [{ "other@keeveeg": true }, null, "", "codex-bridge-user 异常 False"],
    [{ "multi-agent-bridge@elsewhere": true }, null, "", "codex-bridge-kept 注意 False", there], [{ ...on, "multi-agent-bridge@elsewhere": true }, own, "bridge", "codex-bridge-kept 注意 False", there],
    [{ "multi-agent-bridge@elsewhere": false }, null, "", "codex-bridge 异常 False", there],
    // Named in the settings, but not there; and under a name it had before.
    [{ "multi-agent-bridge@elsewhere": true }, null, "", "codex-bridge-user 异常 False"], [{ ...on, "multi-agent-bridge@elsewhere": true }, own, "bridge", "codex-bridge-user 异常 False"],
    [{ "bridge-claude-codex@claude-codex-local": true }, null, "", "codex-bridge-user 异常 False"], [{ ...on, "codex-claude-desktop-bridge@personal": true }, own, "bridge", "codex-bridge-user 异常 False"],
    [{ "codex-claude-desktop-bridge@personal": false }, null, "", "codex-bridge 异常 False"],
    // With plugins switched off as a whole, nothing below that matters.
    [on, own, "bridge", "codex-bridge-user 异常 False", {}, true], [{}, null, "", "codex-bridge-user 异常 False", {}, true],
  ];
  cases.forEach(([plugins, market, content, , more, isOff = false], n) => put(join(folder, `${n}`), { ...more, "settings.json": { isOff, plugins, marketplaces: market ? { keeveeg: market } : {} }, ...(content && { ".codex/plugins/cache/keeveeg/multi-agent-bridge/2.1.1/scripts/mcp.mjs": content }) }));
  const out = run(folder, [...files, ...checks], String.raw`
$constants={${constants}}
0..${cases.length - 1} | ForEach-Object { $env:USERPROFILE=Join-Path $PSScriptRoot "$_"; . $constants; $r=Test-CodexBridge (Read-Json "$PSScriptRoot\$_\settings.json"); "$($r.Id) $($r.State) $($r.Mark -and $r.Advice.Contains("-Replace $($r.Mark)。"))" }
`);
  assert.deepEqual(out.split(/\r?\n/), cases.map(([, , , expected]) => expected));
});

// Every combination of what can already be there, against the promise in the README and not against
// the code: without a yes nothing of the user's is touched, and with one nothing beside it is.
function tryAll(about) {
  const folder = temporary(), bridge = "pinned/multi-agent-bridge-2.1.1/plugins/multi-agent-bridge/scripts/mcp.mjs";
  put(folder, { "partly/x": "", [bridge]: "bridge", "whole/scripts/mcp.mjs": "bridge", "whole/scripts/codex-companion.mjs": "", "whole/scripts/ask-claude.mjs": "opener", "changed/scripts/mcp.mjs": "x", "changed/scripts/ask-claude.mjs": "x",
    "plugin/codex-review/scripts/ask-claude.mjs": "opener", "plugin/.claude-plugin/marketplace.json": "{}",
    "home-whole/codex-claude-channel/codex-review/scripts/ask-claude.mjs": "opener", "home-changed/codex-claude-channel/codex-review/scripts/ask-claude.mjs": "x" });
  const all = (first, ...rest) => rest.length ? first.flatMap(x => all(...rest).map(more => [x, ...more])) : first.map(x => [x]);
  // Where the source is registered, twice; for whom it is installed; which files; the switch, or what else is there.
  const scopes = ["none", "user", "project", "both"], more = ["on", "off", "unset", "beside", "twin", "near", "ghost", "old"], places = ["none", "own", "moved", "other"];
  const contents = ["lost", "lost-incomplete", "lost-different", "lost-unsure", "stock", "previous", "enabled", "incomplete", "different", "unsure", "1.0.5", "1.0.5-lost"];
  const cases = [
    ...all(["claude-official"], ["none", "own", "other"], ["none", "own", "other"], scopes, contents, more),
    ...all(["claude-bridge"], places, places, scopes, ["lost", "whole", "changed"], more),
    ...all(["opener"], ["none", "own", "other"], ["none", "own", "other"], scopes, ["lost", "whole", "changed"], more),
    ...all(["codex-bridge"], places, ["-"], ["none", "user"], ["lost", "whole", "changed"], more.filter(x => x !== "near")),
    // The bridge alone had other names before.
    // Which files there are says nothing where nothing is installed for the user, and little where it is off.
  ].filter(([id, , , scope, content, extra]) => about(id) && (extra !== "old" || id.endsWith("bridge")) && (content === "lost" || ((scope === "user" || scope === "both") && (!["off", "twin", "ghost"].includes(extra) || !contents.includes(content) || ["stock", "different"].includes(content)))));
  put(folder, { "cases.txt": cases.map(one => one.join(" ")).join("\n") });
  const from = script.indexOf("$Agreed = @{}\n"), choose = script.slice(from, script.indexOf("$failure = ''", from));
  assert.ok(choose.includes("$marks = ") && choose.includes("$todo = "));
  const out = run(folder, [...files, ...checks, "Invoke-Online", "Invoke-Plugin", "Install-FromFolder", "Install-Official", "Test-Due", "Repair-Channel"], String.raw`
$constants={${constants}}
$env:USERPROFILE=Join-Path $PSScriptRoot 'home'; . $constants
$sources=@{
  'claude-official'=@{ own=@{source='github';repo='openai/codex-plugin-cc';ref='v1.0.6'}; other=@{source='github';repo='openai/codex-plugin-cc'} }
  'claude-bridge'=@{ own=@{source='directory';path=$BridgeSource}; moved=@{source='directory';path='D:\old\pinned\multi-agent-bridge-2.1.1'}; other=@{source='github';repo='KeeVeeG/multi-agent-bridge'} }
  'opener'=@{ own=@{source='directory';path=$LocalPlugins}; other=@{source='github';repo='someone/reviews'} }
  'codex-bridge'=@{ own=@{type='local';source=$BridgeSource}; moved=@{type='local';source='D:\old\pinned\multi-agent-bridge-2.1.1'}; other=@{type='git';source='https://example.invalid/bridge.git'} }
}
$cache=@{ whole=Join-Path $PSScriptRoot 'whole'; changed=Join-Path $PSScriptRoot 'changed'; lost=Join-Path $PSScriptRoot 'lost'; partly=Join-Path $PSScriptRoot 'partly' }
# Everything the script reads comes from here, and what it would run is only written down.
function Read-Json($path){ $files[$path] }
function Get-PatchState { $patch }
function Get-CodexSettings { $files['codex'] }
function Test-CodexFiles($key){ if($key -ceq $Bridge){ Test-Path -LiteralPath "$CodexBridge\scripts\mcp.mjs" }else{ $key -like '*@elsewhere' } }
function Assert-Works {}
# What is installed for the user and switched on, or else a Claude that cannot use any of it.
function Get-ClaudeList {
  if($fails){ return , @($ClaudePlugins.Values | ForEach-Object { @{id=$_.Key;scope='user';enabled=$true;errors=@('no good')} }) }
  , @(foreach($one in $files[$Installed].plugins.Keys){ if($files[$Installed].plugins[$one] | Where-Object { $_.scope -eq 'user' }){ @{id=$one;scope='user';enabled=$files[$ClaudeSettings].enabledPlugins[$one] -eq $true;errors=@()} } })
}
function Get-Program($name){ $name }
function Save-AllUpstream {}
function Test-Upstream {$true}
function Backup-Beside {}
function Copy-Item {}
function Move-Item {}
function New-Item {}
function Write-Host {}
# Nothing changes in between, so the same question about one case gets the same answer.
$ask=(Get-Item function:Test-ClaudePlugin).ScriptBlock
function Test-ClaudePlugin($id,$node,$unread){ $one="$id|$node|$unread"; if(!$answers[$one]){ $answers[$one]=& $ask $id $node $unread }; $answers[$one] }
$same=@{}
function Test-SameTree($left,$right){ if($null -eq $same["$left|$right"]){ $a=Get-TreeHash $left; $b=Get-TreeHash $right; $name=@($a.Keys)[0]; $same["$left|$right"]=[bool]($a.Count -and $b[$name] -eq $a[$name]) }; $same["$left|$right"] }
function Invoke-Program($path,$arguments){
  if($path -eq 'git'){ return @{Code=0;Text="$($Upstream[1].Commit)$([char]9)refs/tags/v1.0.6"} }
  if($path -eq 'node'){ $script:log+='patch'; return @{Code=0;Text='enabled'} }
  $script:log+=($arguments | Where-Object { $_ -in 'add','remove','install','uninstall','update' -or $_ -match '^[\w-]+@|^(keeveeg|openai-codex|codex-claude-channel)$' }) -join ':'; @{Code=0;Text=''}
}
$n=-1
$text=foreach($line in [IO.File]::ReadAllLines("$PSScriptRoot\cases.txt")){
  $id,$known,$declared,$scopes,$content,$more=$line -split ' '; $answers=@{}; $n++
  $key=if($id -eq 'codex-bridge'){$Bridge}else{$ClaudePlugins[$id].Key}; $short,$market=$key -split '@'
  $patch=$content -replace '^lost-' ; if($patch -notin 'stock','previous','enabled','incomplete','different'){$patch=''}
  $installed=if($cache[$content]){$cache[$content]}elseif($content -like '*lost*'){$cache.partly}else{$cache.whole}
  $on=@{}; if($scopes -ne 'none'){ if($more -ne 'unset'){ $on[$key]=$more -ne 'off' } } elseif($more -eq 'off'){ $on[$key]=$false }
  if($more -eq 'beside'){$on["other@$market"]=$true}; if($more -eq 'twin'){$on["$short@elsewhere"]=$true}
  if($more -eq 'ghost'){$on["$short@nowhere"]=$true}; if($more -eq 'old'){$on['bridge-claude-codex@claude-codex-local']=$true}
  if($id -eq 'codex-bridge'){
    $CodexBridge=$installed; $files=@{ codex=@{ plugins=$on; marketplaces=$(if($known -eq 'none'){@{}}else{@{keeveeg=$sources[$id][$known]}}) } }
    $r=Test-CodexBridge $files['codex']
  } else {
    if($id -eq 'opener'){ $LocalPlugins="$PSScriptRoot\home-$content\codex-claude-channel"; $ClaudePlugins.opener.From=$sources.opener.own.path=$LocalPlugins }
    $version=if($content -like '1.0.5*'){'1.0.5'}else{$ClaudePlugins[$id].Version}
    $records=@(foreach($scope in @{none=@();user=@('user');project=@('project');both='user','project'}[$scopes]){ @{scope=$scope;version=$version;installPath=$installed} })
    $plugins=@{}; if($records){$plugins[$key]=$records}; if($more -eq 'near'){$plugins["$short@elsewhere"]=@(@{scope='project'})}
    $seen=@{}; if($known -ne 'none'){$seen[$market]=@{source=$sources[$id][$known]}}
    if($more -eq 'ghost'){$seen['nowhere']=@{source=@{source='github'}}}
    if($more -eq 'twin'){$plugins["$short@elsewhere"]=@(@{scope='user';installPath=$cache.whole}); $seen['elsewhere']=@{source=@{source='github'}}}
    $files=@{ $Installed=@{plugins=$plugins}
      $Known=$seen
      $ClaudeSettings=@{ enabledPlugins=$on; extraKnownMarketplaces=$(if($declared -eq 'none'){@{}}else{@{$market=@{source=$sources[$id][$declared]}}}) } }
    $r=Test-ClaudePlugin $id 'node'
  }
  foreach($fails in $false,$true){
    # Whatever looks fine comes a second time, with a Claude that cannot use it.
    if($fails){ if($id -eq 'codex-bridge' -or $r.State -ne '正常'){ continue }; $r=Test-Loaded $id 'node' }
    $last=$null
    $runs=foreach($Replace in '',$r.Mark){
      $results=@($r); ${"$"}{0}
      if("$todo" -cne $last){ $last="$todo"; $log=@(); if($todo){ Repair-Channel $todo }; $did=$log -join ',' }
      $did
    }
    # The first download, or a patch that is due, asks for this step whatever the plugin is like.
    $log=@(); if($id -eq 'claude-official'){ Repair-Channel @('pinned') }
    "$n $fails|$($r.Id) $($r.State) $([bool]$r.Mark)|$($runs[0])|$($runs[1])|$($log -join ',')|$([bool]$r.Advice)"
  }
}
$text -join [char]10
`.replace("${0}", () => choose), {}, 400);
  const counts = { asked: 0, unread: 0, touched: 0, replaced: 0, patched: 0 };
  for (const line of out.split(/\r?\n/)) {
    const [one, result, plain, replace, later, advice] = line.split("|"), [n, fails] = one.split(" "), [name, state, can] = result.split(" "), at = `${cases[n].join(" ")} → ${line}`;
    const [id, known, declared, scopes, content, more] = cases[n], unread = fails === "True";
    counts[unread ? "unread" : "asked"] += 1;
    const official = id === "claude-official", codex = id === "codex-bridge", mine = ["user", "both"].includes(scopes) && !(codex && more === "unset"), foreign = [known, declared].includes("other");
    const version = !content.startsWith("1.0.5"), changed = content.endsWith("different"), registered = [known, declared].some(place => !["none", "-"].includes(place));
    // Switched off, from somewhere else, under an old name, only in a project, or with company at its source: not even with a yes.
    // Only a bridge that Claude cannot read out of this project's own folder is registered from there again, which that company outlives.
    const locked = ["off", "twin", "ghost", "old"].includes(more) || (more === "near" && (id === "opener" || !mine)) || scopes === "project" || ((scopes === "both" || more === "beside") && (!unread || id !== "claude-bridge" || foreign));
    // Claude runs the bridge out of the registered folder, which is a good one here, and Codex its own copy.
    const files = unread ? false : official ? !/lost|incomplete/.test(content) : id === "claude-bridge" && known === "own" ? true : codex || known === "own" ? content === "whole" : content !== "lost";
    const healthy = mine && files && more !== "unset" && version && !changed && known !== "none" && (foreign || ![known, declared].includes("moved"));
    // The user's own source or version, or files this project cannot vouch for.
    const theirs = foreign || (mine && (!version || changed && official || (!registered && (official || content !== "whole")) || (content.endsWith("unsure") && !healthy)));
    if (plain) { counts.touched += 1; assert.ok(!locked && !theirs, `changed without a yes: ${at}`); }
    if (replace && !plain) { counts.replaced += 1; assert.ok(!locked && theirs, `changed beyond the yes: ${at}`); assert.equal(can, "True", at); }
    assert.ok(!/remove|install|add|update/.test((locked ? plain + replace : "") + later), at);
    for (const log of [plain, replace]) {
      const steps = log.split(","), gone = steps.findIndex(step => step.startsWith("remove") || step.includes(":remove"));
      // Taking a source away deletes the data of the plugin, unless that has left before.
      if (official && gone >= 0) assert.ok(known !== "none" && declared === "other" && (!mine || steps.findIndex(step => step.startsWith("uninstall")) < gone), `source taken away: ${at}`);
      if (!official && !codex) assert.ok(!/remove|uninstall/.test(log), at);
    }
    const inUse = mine && ["on", "beside", "near"].includes(more) && known !== "none";
    if (/patch/.test(plain + replace + later)) { counts.patched += 1; assert.ok(official && inUse && ["stock", "previous"].includes(content), `patched: ${at}`); }
    // What is broken gets repaired, or the user is told what to do. Nothing is asked for in vain.
    if (state === "异常" && name === id) assert.ok(plain && plain === replace, `reported, but not repaired: ${at}`);
    if (name !== id) { assert.equal(advice, "True", at); assert.equal(plain, "", at); assert.equal(Boolean(replace), can === "True", at); }
    if (state === "正常") assert.ok(!plain && !replace && healthy, `fine: ${at}`);
    if (healthy && !locked && !theirs) assert.equal(state, "正常", at);
    if (unread && !locked && !theirs) assert.equal(name, id, `its own, and left broken: ${at}`);
  }
  assert.equal(counts.asked, cases.length); assert.ok(counts.unread > 20, JSON.stringify(counts));
  assert.ok(counts.touched > 20 && counts.replaced > 20 && (counts.patched > 5) === about("claude-official"), JSON.stringify(counts));
}
test("no combination of what is already there lets a repair touch what it may not: the official plugin", () => tryAll(id => id === "claude-official"));
test("no combination of what is already there lets a repair touch what it may not: the bridges and the extension", () => tryAll(id => id !== "claude-official"));

test("a repair looks again before each plugin, keeps plugin data, stops at the first failure and writes the rules last", () => {
  const folder = temporary(), at = ref => ({ source: "github", repo: "openai/codex-plugin-cc", ref }), old = { source: at("v1.0.5"), version: "1.0.5", yes: true }, own = { source: at("v1.0.6"), version: "1.0.6" };
  put(folder, { "rules/collaboration.md": readFileSync("rules/collaboration.md", "utf8"), "plugin/codex-review/x.txt": "x" });
  const add = "marketplace add ";
  const cases = [
    {}, { ...old, codexSource: true }, { ...old, fails: "uninstall" }, { fails: `${add}openai` }, { fails: add + join(folder, "pinned") }, { ...old, fails: "offline" }, { ...old, fails: "moved tag" },
    // Whatever the check said before: other plugins at a source, another source without a yes, changed files.
    { ...old, beside: "other@openai-codex" }, { ...old, beside: "other@keeveeg" }, { ...old, codexSource: true, inCodex: "other@keeveeg" }, { ...old, yes: false }, { ...own, patch: "different" },
    { ...own, patch: "enabled", whole: true },
    // Every command says it worked, and still nothing is there.
    { idle: true },
    // The yes was for the bridge in Codex. That somebody changed the official plugin shows only after the download.
    { ...own, patch: "different", codexSource: true, yes: true, late: true },
    // The yes was for that one, and then for one that has changed since, by a single file or by the place it comes from.
    { ...old, whole: true }, { ...old, whole: true, later: { "installed/x.txt": "mine" } }, { ...old, whole: true, later: { ".claude/plugins/known_marketplaces.json": JSON.stringify({ "openai-codex": { source: at("v1.0.4") } }) } },
    { codexSource: true, yes: true, later: { ".codex/plugins/cache/keeveeg/multi-agent-bridge/2.1.0/x": "mine" } }, { codexSource: true, yes: true, later: { "codex.json": JSON.stringify({ plugins: {}, marketplaces: { keeveeg: { type: "git", source: "https://example.invalid/another.git" } } }) } },
  ];
  cases.forEach((now, n) => put(join(folder, `${n}`), {
    "case.json": now,
    ".claude/settings.json": now.source ? { enabledPlugins: { "codex@openai-codex": true }, extraKnownMarketplaces: { "openai-codex": { source: now.source } } } : {},
    ".claude/plugins/known_marketplaces.json": now.source ? { "openai-codex": { source: now.source } } : {},
    ".claude/plugins/installed_plugins.json": { plugins: { ...(now.version && { "codex@openai-codex": [{ scope: "user", version: now.version, installPath: join(folder, `${n}`, "installed") }] }), ...(now.beside && { [now.beside]: [{ scope: "user" }] }) } },
    "codex.json": { plugins: now.inCodex ? { [now.inCodex]: false } : {}, marketplaces: now.codexSource ? { keeveeg: { type: "git", source: "https://example.invalid/bridge.git" } } : {} },
    "installed/x.txt": "x", ...(now.whole && { "installed/scripts/codex-companion.mjs": "" }),
  }));
  const out = run(folder, [...files, ...rules, ...checks, "Get-CodexSettings", "Invoke-Online", "Invoke-Plugin", "Install-FromFolder", "Install-Official", "Test-Due", "Repair-Channel"], String.raw`
$constants={${constants}}
$works=(Get-Item function:Assert-Works).ScriptBlock
function Assert-Works($now){ if($case['idle']){ & $works $now } }
function Get-Program($name){$name}
function Invoke-Program($path,$arguments,$seconds){
  $line="$path $($arguments[1..9] -join ' ')"
  if($path -eq 'node'){
    if($arguments[2] -eq '--settings'){return @{Code=0;Text=(Read-Text (Join-Path $env:USERPROFILE 'codex.json'))+[char]10+'a warning'}}
    if($arguments[1] -ne 'check'){throw 'patched'}
    return @{Code=2*[int]($case['patch'] -ne 'enabled');Text=$case['patch']}
  }
  if($path -eq 'git'){
    $commit=if($broken -eq 'moved tag'){'0'*40}else{$Upstream[1].Commit}
    # An annotated tag has an id of its own; the commit follows on the second line.
    $found=@(if($n%2){"$('1'*40) refs/tags/v1.0.6";"$commit refs/tags/v1.0.6^{}"}else{"$commit refs/tags/v1.0.6"})
    return @{Code=[int]($broken -eq 'offline');Text=(($found+"$($Upstream[1].Commit) refs/tags/v1.0.60") -join [char]10).Replace(' ',[string][char]9)}
  }
  "$line"|Out-File -Append -Encoding utf8 -LiteralPath $log
  @{Code=[int]($broken -and $line.Contains(" $broken"));Text='token=abc failed'}
}
function Test-Upstream {$true}
function Get-ClaudeList {}
function Start-Sleep {}
foreach($n in 0..${cases.length - 1}){
  $env:USERPROFILE=Join-Path $PSScriptRoot "$n"; $log=Join-Path $PSScriptRoot "$n.log"
  . $constants
  $case=Read-Json (Join-Path $env:USERPROFILE 'case.json'); $broken=$case['fails']
  # What the user was shown and said yes to, without anything that comes to light later.
  $Agreed=@{}; if($case['yes']){
    $shown=& { function Get-Shared {}; function Get-CodexShared {}; if($case['late']){ function Get-PatchState {}; function Test-Upstream {$false} }; Test-CodexBridge (Get-CodexSettings 'node'); Test-ClaudePlugin 'claude-official' 'node' }
    foreach($r in $shown){ if($r.Mark){ $Agreed[($r.Id -replace '-(kept|user)$')]=$r } }
  }
  if($case['later']){ foreach($name in $case['later'].Keys){ $path="$env:USERPROFILE\$($name.Replace('/','\'))"; $null=[IO.Directory]::CreateDirectory((Split-Path $path -Parent)); [IO.File]::WriteAllText($path,$case['later'][$name]) } }
  $caught=''
  try{ Repair-Channel @('codex-bridge','claude-bridge','opener','claude-official','rules') }catch{ $caught=$_.Exception.Message }
  "$caught|$([bool](Test-Path -LiteralPath $ClaudeRules))|$([bool](Test-Path -LiteralPath $CodexRules))"
}
`);
  const lines = out.split(/\r?\n/).filter(line => line.includes("|")), log = n => existsSync(join(folder, `${n}.log`)) ? readFileSync(join(folder, `${n}.log`), "utf8").replace(/^\uFEFF/, "").trim().split(/\r?\n/) : [];
  for (const n of [0, 1, 12, 15]) assert.equal(lines[n], "|True|True", `${n}`);
  for (const line of lines.slice(2, 5)) assert.match(line, /^[^|]+：token=… failed\|False\|False$/, "no rules without a channel, and no secret in the message");
  assert.match(lines[5], /连不上 GitHub[^|]*\|False\|False$/); assert.match(lines[6], /v1\.0\.6 已经不是核对过的提交，没有使用\|False\|False$/);
  assert.match(lines[3], /（登记来源）：从 GitHub 下载没有成功，多半是网络/); assert.doesNotMatch(lines[2] + lines[4], /GitHub/);
  for (const n of [5, 6]) assert.ok(!/uninstall|remove|openai/.test(log(n).join()), "nothing is taken away before the tag was seen");
  const bridge = join(folder, "pinned\\multi-agent-bridge-2.1.1"), official = "claude install codex@openai-codex --scope user", codex = [`codex marketplace add ${bridge}`, "codex add multi-agent-bridge@keeveeg"];
  assert.deepEqual(log(0), [...codex, `claude marketplace add ${bridge}`, "claude install multi-agent-bridge@keeveeg --scope user", "claude update multi-agent-bridge@keeveeg --scope user",
    `claude marketplace add ${join(folder, "0\\.claude\\codex-claude-channel")}`, "claude install codex-review@codex-claude-channel --scope user", "claude update codex-review@codex-claude-channel --scope user", "claude marketplace add openai/codex-plugin-cc#v1.0.6", official]);
  // Removing a source deletes the data of its plugins, so the plugin has to be gone by then, with its data kept.
  assert.deepEqual(log(1).slice(-4), ["claude uninstall codex@openai-codex --scope user --keep-data", "claude marketplace remove openai-codex --scope user", "claude marketplace add openai/codex-plugin-cc#v1.0.6", official]);
  assert.deepEqual(log(1).slice(0, 3), ["codex marketplace remove keeveeg", ...codex]);
  assert.match(log(2).at(-1), /uninstall/); assert.equal(log(4).length, 1);
  assert.deepEqual(log(3).slice(8), Array(3).fill("claude marketplace add openai/codex-plugin-cc#v1.0.6"), "GitHub gets another try, twice");
  // Stopped with the reason, before anything of that plugin or its source was touched.
  for (const [n, reached, reason] of [[7, 8, /还有 other@openai-codex，所以这里不会替你换/], [8, 2, /还有 other@keeveeg，所以/], [9, 0, /还有 other@keeveeg，所以/], [10, 8, /登记过别的来源或版本/], [11, 8, /里面又有改过的内容，没有改动/]]) {
    assert.match(lines[n], reason); assert.match(lines[n], /\|False\|False$/); assert.equal(log(n).length, reached, `${n}: ${log(n)}`);
    assert.ok(!/uninstall|remove|openai/.test(log(n).join()));
  }
  assert.equal(log(12).length, 8, "a plugin that turns out to be fine is left alone");
  assert.match(lines[13], /桥接插件：装过了，检查却说：没有安装\|False\|False$/); assert.deepEqual(log(13), codex);
  // A yes covers what was shown, so only the bridge in Codex is replaced.
  assert.match(lines[14], /里面又有改过的内容，没有改动.*\|False\|False$/); assert.deepEqual(log(14).slice(0, 3), ["codex marketplace remove keeveeg", ...codex]); assert.ok(!/uninstall|openai/.test(log(14).join()), log(14).join());
  for (const n of [16, 17]) { assert.match(lines[n], /用的是你原来装的 1\.0\.5，没有改动.*-Replace p[0-9a-f]{8}。这个编号只认现在这一份。\|False\|False$/); assert.ok(log(n).length && !/uninstall|openai/.test(log(n).join()), log(n).join()); }
  for (const n of [18, 19]) { assert.match(lines[n], /登记过别的来源，但插件没有装好，没有改动.*-Replace p[0-9a-f]{8}。这个编号只认现在这一份。\|False\|False$/); assert.deepEqual(log(n), []); }
  assert.ok(readdirSync(join(folder, "1/.claude/plugins")).some(name => name.startsWith("installed_plugins.json.bak-channel-")));
});

// The whole program, for somebody who has nothing but what is in one folder. It finds neither Claude nor Codex there.
const program = (tool, home, ...args) => spawnSync(powershell, ["-NonInteractive", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", join(tool, "check-channel.ps1"), ...args], {
  cwd: home, encoding: "utf8", windowsHide: true, timeout: 180_000,
  env: { SystemRoot: windows, PATH: `${dirname(process.execPath)};${gits}${windows}\\System32;${dirname(powershell)}`, PATHEXT: ".COM;.EXE;.BAT;.CMD", USERPROFILE: home, HOME: home, TEMP: home, TMP: home, LOCALAPPDATA: home, APPDATA: home, PSModulePath: join(windows, "System32/WindowsPowerShell/v1.0/Modules") }
});
// Everything in a folder, without what PowerShell itself keeps there.
const contents = root => readdirSync(root, { recursive: true, withFileTypes: true }).filter(entry => entry.isFile()).map(entry => join(entry.parentPath, entry.name)).sort().filter(name => !/PowerShell|ModuleAnalysisCache|codex-review.update/.test(name)).map(name => [name, readFileSync(name, "latin1")]);

test("nothing is changed while something only the user can settle is open", () => {
  const folder = temporary(), good = { ".codex/config.toml": "", ".claude/CLAUDE.md": "# 我的\n" };
  const cases = [
    [{ ...good, ".claude/settings.json": "{ broken", ".claude/plugins/installed_plugins.json": "[]" }, /settings\.json、installed_plugins\.json 的内容坏了/],
    [{ ...good, ".claude/CLAUDE.md": "## Claude 与 Codex 协作\n\n禁止自动送审。\n" }, /已经有另一套“Claude 与 Codex 协作”/],
    [{ ...good, ".codex/AGENTS.md": Buffer.from([0xd6, 0xd0, 0xce, 0xc4]), ".claude/settings.json": { enabledPlugins: { "bridge-claude-codex@claude-codex-local": true } }, ".local/share/claude-codex-bridge/receipt": "x" },
      /桥接插件：装着旧版 bridge-claude-codex@claude-codex-local，两版不能同时用[^]*不是 UTF-8 编码/],
    [{ ...good, ".claude/settings.json": { enabledPlugins: { "multi-agent-bridge@keeveeg": false } } }, /桥接插件：装过，但被关掉了/],
  ];
  for (const [n, [entries, reason]] of cases.entries()) {
    const home = join(folder, `${n}`); put(home, entries);
    const before = contents(home), result = program(resolve("."), home, "-Repair");
    assert.equal(result.status, 2, result.stdout + result.stderr);
    const said = result.stdout.slice(result.stdout.indexOf("还不能安装，没有做任何改动"));
    assert.match(said, reason); assert.match(said, /Claude 桌面版/); assert.deepEqual(contents(home), before, `${n}`);
  }
});

test("a yes is for the plugin that the check showed, and for nothing that it was turned into since", () => {
  const home = temporary(), source = { source: "github", repo: "openai/codex-plugin-cc", ref: "v1.0.5" }, key = "codex@openai-codex";
  put(home, { ".codex/config.toml": "", "plugin/scripts/codex-companion.mjs": "mine", ".claude/settings.json": { enabledPlugins: { [key]: true }, extraKnownMarketplaces: { "openai-codex": { source } } },
    ".claude/plugins/known_marketplaces.json": { "openai-codex": { source } }, ".claude/plugins/installed_plugins.json": { plugins: { [key]: [{ scope: "user", version: "1.0.5", installPath: join(home, "plugin") }] } } });
  const mark = text => /用的是你原来装的 1\.0\.5，没有改动\s[^\n]*-Repair -Replace (p[0-9a-f]{8})。/.exec(text)?.[1];
  const ask = (given, missing) => {
    const before = contents(home), { status, stdout, stderr } = program(resolve("."), home, "-Repair", "-Replace", given);
    assert.equal(status, 2, stdout + stderr); assert.deepEqual(contents(home), before); assert.equal(/上面的结果里没有编号 (.+)，没有做任何改动。/.exec(stdout)?.[1], missing, stdout);
    // With a yes that counts, all that is missing here is Claude itself.
    assert.equal(/还不能安装，没有做任何改动。先处理好：[^]*Claude 桌面版/.test(stdout), !missing, stdout); return mark(stdout);
  };
  const first = mark(program(resolve("."), home).stdout); assert.ok(first);
  assert.equal(ask(first), first);
  // The same version from the same place, but not the same plugin.
  put(home, { "plugin/hooks/more.mjs": "mine" }); const second = ask(first, first); assert.ok(second && second !== first);
  assert.equal(ask(`${second}, p0000000f`, "p0000000f"), second); assert.equal(ask(`${second}，p0000000f`, "p0000000f"), second);
});

test("records of an older bridge are put away, but not from under anyone who keeps them in use", () => {
  const folder = temporary(), old = ".local/share/claude-codex-bridge", now = ".local/share/multi-agent-bridge", older = ".local/share/codex-claude-desktop-bridge";
  const cases = {
    // name: [files, links, variable, what is there after a repair, result before, result after]
    none: [{}, {}, "", [], "old 正常", "old 正常"],
    plain: [{ [`${old}/receipt`]: "old" }, {}, "", [`${now}/receipt`], "old 异常", "old 正常"],
    beside: [{ [`${old}/receipt`]: "old", [`${now}/receipt`]: "new" }, {}, "", [`${now}/receipt`, ".local/share/old-claude-codex-bridge-test/receipt"], "old 异常", "old 正常"],
    pinned: [{ [`${old}/receipt`]: "old" }, {}, old, [`${old}/receipt`], "old 正常", "old 正常"],
    linked: [{ [`${old}/receipt`]: "old" }, { [now]: old }, "", [`${old}/receipt`, `${now}/receipt`], "old 正常", "old 正常"],
    elsewhere: [{ [`${old}/receipt`]: "old", "mine/receipt": "new" }, {}, "mine", [`${old}/receipt`, "mine/receipt"], "old 正常", "old 正常"],
    // Kept on purpose, but in a way the bridge refuses.
    "link-back": [{ "mine/receipt": "old" }, { [old]: "mine" }, "", [`${old}/receipt`, "mine/receipt"], "old-user 异常", "old-user 异常"],
    apart: [{ [`${old}/receipt`]: "old", [`${older}/receipt`]: "older" }, {}, old, [`${old}/receipt`, `${older}/receipt`], "old-user 异常", "old-user 异常"],
    // Nobody can tell before the first download, and right after it somebody can.
    "early-pinned": [{ [`${old}/receipt`]: "old" }, {}, old, [`${old}/receipt`], "old-kept 注意", "old 正常"],
    "early-apart": [{ [`${old}/receipt`]: "old", [`${older}/receipt`]: "older" }, {}, old, [`${old}/receipt`, `${older}/receipt`], "old-kept 注意", "old-user 异常"],
    // The new name of the variable alone is fine. An old one is refused, also when there is nothing old to find.
    variable: [{}, {}, "mine", [], "old 正常", "old 正常"],
    "variable-old": [{}, {}, "mine", [], "old-user 异常", "old-user 异常", "CLAUDE_CODEX_BRIDGE_STATE_DIR"],
    "variable-older": [{}, {}, "mine", [], "old-user 异常", "old-user 异常", "CODEX_CLAUDE_BRIDGE_STATE_DIR"],
    "early-variable": [{}, {}, "mine", [], "old-kept 注意", "old-user 异常", "CLAUDE_CODEX_BRIDGE_STATE_DIR"],
    // Named in the settings of Claude, where Codex does not look. Fine as long as both end up in one place.
    "settings-same": [{ ".claude/settings.json": { env: { MULTI_AGENT_BRIDGE_STATE_DIR: join(folder, "settings-same", now) } } }, {}, "", [], "old 正常", "old 正常"],
    // Old records beside it are refused there as well, and nobody moves them while the user has named a place.
    "settings-same-old": [{ [`${old}/receipt`]: "old", ".claude/settings.json": { env: { MULTI_AGENT_BRIDGE_STATE_DIR: join(folder, "settings-same-old", now) } } }, {}, "", [`${old}/receipt`], "old-user 异常", "old-user 异常"],
    "settings-old-name": [{ ".claude/settings.json": { env: { CLAUDE_CODEX_BRIDGE_STATE_DIR: join(folder, "settings-old-name", now).replaceAll("\\", "/") } } }, {}, "", [], "old 正常", "old 正常"],
    "settings-empty": [{ ".claude/settings.json": { env: { MULTI_AGENT_BRIDGE_STATE_DIR: "" } } }, {}, "", [], "old 正常", "old 正常"],
    "settings-both": [{ ".claude/settings.json": { env: { MULTI_AGENT_BRIDGE_STATE_DIR: join(folder, "settings-both", "mine") } } }, {}, "mine", [], "old 正常", "old 正常"],
    "settings-apart": [{ ".claude/settings.json": { env: { MULTI_AGENT_BRIDGE_STATE_DIR: "D:\\mine" } } }, {}, "", [], "old-user 异常", "old-user 异常"],
    "settings-old-apart": [{ ".claude/settings.json": { env: { CLAUDE_CODEX_BRIDGE_STATE_DIR: "D:\\mine" } } }, {}, "", [], "old-user 异常", "old-user 异常"],
    "settings-other": [{ ".claude/settings.json": { env: { MULTI_AGENT_BRIDGE_STATE_DIR: "D:\\mine" } } }, {}, "mine", [], "old-user 异常", "old-user 异常"],
    "settings-hides": [{ ".claude/settings.json": { env: { MULTI_AGENT_BRIDGE_STATE_DIR: "" } } }, {}, "mine", [], "old-user 异常", "old-user 异常"],
    // To Windows a variable has the same name in small letters.
    "settings-small-same": [{ ".claude/settings.json": { env: { multi_agent_bridge_state_dir: join(folder, "settings-small-same", now) } } }, {}, "", [], "old 正常", "old 正常"],
    "settings-small-apart": [{ ".claude/settings.json": { env: { Multi_Agent_Bridge_State_Dir: "D:\\mine" } } }, {}, "", [], "old-user 异常", "old-user 异常"],
    // Still running, under a name it had before.
    "in-use": [{ [`${old}/receipt`]: "old" }, {}, "", [`${old}/receipt`], "old 异常", "old 异常"],
  };
  for (const [name, [entries, links]] of Object.entries(cases)) {
    put(join(folder, name), entries);
    for (const [link, target] of Object.entries(links)) { mkdirSync(dirname(join(folder, name, link)), { recursive: true }); symlinkSync(join(folder, name, target), join(folder, name, link), "junction"); }
  }
  const out = run(folder, [...files, "New-Result", "Invoke-Program", "Test-OldData", "Repair-Channel"], String.raw`
$constants={${constants}}
function Get-Program($name){ if($name -eq 'node'){${literal(process.execPath)}} }
function Test-Upstream { $loaded }
function Save-AllUpstream { $script:loaded=$true }
function Get-ClaudeList {}
function Test-ClaudePlugin { New-Result 'claude-official' 'x' '异常' 'y' }
function Confirm-Loaded($now){ $now }
function Get-WindowsVariable($one){ if($place -and $one -eq $variable){ Join-Path $env:USERPROFILE $place } }
function Get-CimInstance { if($name -eq 'in-use'){ @{CommandLine='"node.exe" "C:\x\plugins\cache\claude-codex-local\bridge-claude-codex\1.4.0\scripts\mcp.mjs"'} } }
$variables='${Object.entries(cases).map(([name, [, , place, , , , variable = "MULTI_AGENT_BRIDGE_STATE_DIR"]]) => `${name}=${variable}=${place}`).join(",")}' -split ','
foreach($line in $variables){
  $name,$variable,$place=$line -split '='; $env:USERPROFILE=Join-Path $PSScriptRoot $name; . $constants; $Stamp='test'
  # The bridge's own code decides, so this is the real one.
  $BridgePlugin=${literal(resolve("pinned/multi-agent-bridge-2.1.1/plugins/multi-agent-bridge"))}
  $loaded=$name -notlike 'early-*'
  # Whoever runs it, the answer is the same: Claude hands the variables in its settings on to what it starts, Windows its own.
  $by=foreach($who in 'Claude','a terminal opened before','the user'){
    foreach($one in $BridgeVariables){
      $own=Get-OwnVariable $one
      [Environment]::SetEnvironmentVariable($one,$(if($who -eq 'Claude' -and $null -ne $own){ $own }elseif($who -notlike '*before'){ Get-WindowsVariable $one }))
    }
    $first=Test-OldData (Get-Program 'node'); "$($first.Id) $($first.State)"
  }
  $said=''
  $shown=try{ Repair-Channel @(if(!$loaded){'pinned'};if($first.State -eq '异常'){'old'}) *>&1 | Out-String -Width 2000 }catch{ $said=$_.Exception.Message }
  $last=Test-OldData (Get-Program 'node')
  "$name|$(($by | Select-Object -Unique) -join ' / ')|$($last.Id) $($last.State)|$said|$($shown -replace '\s+',' ')"
}
`);
  const lines = out.split(/\r?\n/).map(line => line.split("|"));
  assert.deepEqual(lines.map(line => line.slice(0, 3)), Object.entries(cases).map(([name, row]) => [name, ...row.slice(4, 6)]));
  for (const [name, , last, said, shown] of lines) {
    if (["plain", "beside"].includes(name)) assert.ok(shown.includes(`claude-codex-bridge 移到了 ${join(folder, name, dirname(cases[name][3].at(-1)))}`), shown);
    if (name.includes("variable-old")) assert.match(said, /你用环境变量 (CLAUDE_CODEX|CODEX_CLAUDE)_BRIDGE_STATE_DIR 指定了/);
    const isApart = /settings-.*(apart|other|hides)/.test(name);
    assert.match(said, isApart ? /^旧版残留：Claude 的 settings\.json 里用 [A-Z_]+ 指定了桥接插件的数据位置，Codex 用的不是那里，两边对不上，没有改动。/ : last === "old-user 异常" ? /^旧版残留：.*新版这样会拒绝收发，没有改动/ : name === "in-use" ? /正在使用。请完全退出 Claude 和 Codex/ : /^$/, name);
    const [entries, links, , after] = cases[name], share = join(folder, name, ".local/share");
    for (const file of after) assert.ok(existsSync(join(folder, name, file)), `${name}: ${file}`);
    const kept = new Set(after.map(file => file.split("/").at(-2)));
    if (existsSync(share)) assert.deepEqual(readdirSync(share).filter(entry => entry.includes("bridge") && !kept.has(entry)), [], name);
    if (name === "beside") assert.deepEqual(after.map(file => readFileSync(join(folder, name, file), "utf8")), ["new", "old"]);
  }
});

test("a folder opened under another name is the same folder, and what only Codex has does not count", () => {
  const folder = temporary(), top = script.slice(script.indexOf("$env:Path = @("), script.indexOf("# The two third-party plugins are"));
  mkdirSync(join(folder, "real")); symlinkSync(join(folder, "real"), join(folder, "link"), "junction");
  const own = ["C:\\Users\\someone\\AppData\\Local\\OpenAI\\Codex\\bin\\d4f3", "C:\\Users\\someone\\.cache\\codex-runtimes\\primary\\dependencies\\node\\bin", "C:\\Program Files\\WindowsApps\\OpenAI.Codex_26.1_x64__a\\app\\resources"];
  const theirs = [`${windows}\\System32`, "C:\\Users\\someone\\AppData\\Local\\Programs\\OpenAI\\Codex\\bin", "C:\\codex tools"], node = dirname(process.execPath);
  const seen = (...path) => run(join(folder, "link"), [], `${top}\n$Here\n$env:Path`, { PATH: path.join(";") }).split(/\r?\n/);
  assert.deepEqual(seen(...own, node, ...theirs), [join(folder, "real"), [node, ...theirs].join(";")]);
  // Without a Node of the user's nobody can tell, and the check says that Node is missing.
  assert.deepEqual(seen(...theirs, ...own), [join(folder, "link"), theirs.join(";")]);
});

test("a variable counts as Windows has it, whatever this script was given by the one who runs it", () => {
  // Codex is opened from the desktop and gets its variables from there.
  const out = run(temporary(), ["Get-WindowsVariable"], String.raw`"$((Get-WindowsVariable 'TEMP') -ceq [Environment]::GetEnvironmentVariable('TEMP','User')) $(Get-WindowsVariable 'OS') [$(Get-WindowsVariable 'ONLY_HERE')]"`, { ONLY_HERE: "x" });
  assert.equal(out, "True Windows_NT []");
});

// Like the profile of another Windows account: only the system itself may look inside.
function shut(t, folder) {
  const access = (...how) => execFileSync("icacls.exe", [folder, ...how], { stdio: "ignore", windowsHide: true });
  access("/inheritance:r", "/grant:r", "*S-1-5-18:(OI)(CI)F"); t.after(() => access("/reset", "/T", "/C"));
}
test("a folder that this account may not look into is of no use and stops nothing", t => {
  const folder = temporary(), theirs = join(folder, "theirs/tool/pinned/multi-agent-bridge-2.1.1");
  put(folder, { "mine/x": "", "same/x": "", "theirs/tool/pinned/multi-agent-bridge-2.1.1/x": "", "theirs/tool/check-channel.ps1": "", ".claude/plugins/known_marketplaces.json": Object.fromEntries([["seen", join(folder, "mine")], ["hidden", theirs]].map(([name, path]) => [name, { source: { source: "directory", path }, installLocation: path }])),
    ".claude/plugins/installed_plugins.json": { plugins: Object.fromEntries([["a@seen", join(folder, "mine")], ["b@seen", theirs], ["c@hidden", join(folder, "mine")]].map(([key, installPath]) => [key, [{ scope: "user", installPath }]])) } });
  shut(t, join(folder, "theirs"));
  const out = run(folder, [...files, ...checks], String.raw`
. {${constants}}
$theirs=${literal(theirs)}
"$(Test-OwnFolder $theirs $BridgeSource '\pinned\multi-agent-bridge-2.1.1') $(Test-OwnFolder $theirs.Replace('theirs','gone') $BridgeSource '\pinned\multi-agent-bridge-2.1.1')"
"$(Test-Source 'seen') $(Test-Source 'hidden')"
"$(Test-Loads 'a@seen') $(Test-Loads 'b@seen') $(Test-Loads 'c@hidden')"
"$((Get-TreeHash $theirs).Count) $((Get-TreeHash "$PSScriptRoot\mine").Count)"
# Another program can have a file open and write to it, or keep everybody else out.
$writer=Open-Held "$PSScriptRoot\mine\x" 'ReadWrite' 'Open' 'ReadWrite'; "$((Get-TreeHash "$PSScriptRoot\mine")['x'] -ceq (Get-TreeHash "$PSScriptRoot\same")['x']) $(Test-Shut "$PSScriptRoot\mine" -Whole)"; $writer.Dispose()
$held=Open-Held "$PSScriptRoot\mine\x"; "$((Get-TreeHash "$PSScriptRoot\mine")['x']) $(Test-Shut "$PSScriptRoot\mine") $(Test-Shut "$PSScriptRoot\mine" -Whole)"; $held.Dispose()
$r=Test-CodexBridge @{ isOff=$false; plugins=@{ 'multi-agent-bridge@keeveeg'=$true }; marketplaces=@{ keeveeg=@{ type='local'; source=$theirs } } }
"$($r.Id) $($r.State)"
`);
  assert.deepEqual(out.split(/\r?\n/), ["False True", "True False", "True False False", "0 1", "True False", "? False True", "codex-bridge-user 异常"]);
});

test("a plugin whose files nobody can look at is neither replaced nor repaired, for it can hold changes", t => {
  const folder = temporary(), pin = { source: "github", repo: "openai/codex-plugin-cc", ref: "v1.0.6" }, bridge = "pinned/multi-agent-bridge-2.1.1/plugins/multi-agent-bridge", copies = ".codex/plugins/cache/keeveeg/multi-agent-bridge";
  const own = { source: "directory", path: join(folder, "pinned/multi-agent-bridge-2.1.1") }, key = { "claude-official": "codex@openai-codex", "claude-bridge": "multi-agent-bridge@keeveeg" };
  const cases = [
    // which one, where its files are, where the copy of its source is, and what comes of it
    ["claude-official", "shut/in/x", "seen", "claude-official-user 注意  shut/in/x"], ["claude-official", "seen", "shut/in", "claude-official-user 注意  shut/in"], ["claude-official", "shut", "seen", "claude-official-user 注意  shut"], ["claude-bridge", "shut/in", "seen", "claude-bridge-user 异常  shut/in"],
    // Not all of it, or a file that another program keeps to itself.
    ["claude-official", "part/x", "seen", "claude-official-user 注意  part/x"], ["claude-bridge", "part/x", "seen", "claude-bridge-user 异常  part/x"], ["claude-official", "held/x", "seen", "claude-official-user 注意  held/x"],
    // Where nothing is, nothing can be lost.
    ["claude-official", "gone/x", "seen", "claude-official 异常 "], ["claude-official", "seen", "gone", "claude-official 异常 "],
  ];
  put(folder, { "shut/in/x/scripts/codex-companion.mjs": "mine", "part/x/scripts/codex-companion.mjs": "", "part/x/hidden/mine.txt": "mine", "held/x/scripts/codex-companion.mjs": "mine", [`part codex/${copies}/2.1.1/hidden/mine.txt`]: "mine", [`${bridge}/scripts/mcp.mjs`]: "bridge", [`shut codex/${copies}/2.1.1/scripts/mcp.mjs`]: "mine", [`other codex/${copies}/2.1.1/scripts/mcp.mjs`]: "mine" });
  cases.forEach(([id, files, copy], n) => {
    const home = join(folder, `${n}`), source = id === "claude-official" ? pin : own, market = key[id].split("@")[1], at = name => /^(shut|part|held)/.test(name) ? join(folder, name) : join(home, name);
    put(home, { "seen/scripts/codex-companion.mjs": "", ".claude/settings.json": { enabledPlugins: { [key[id]]: true }, extraKnownMarketplaces: { [market]: { source } } }, ".claude/plugins/known_marketplaces.json": { [market]: { source, installLocation: at(copy) } },
      ".claude/plugins/installed_plugins.json": { plugins: { [key[id]]: [{ scope: "user", version: id === "claude-official" ? "1.0.6" : "2.1.1", installPath: at(files) }] } } });
  });
  for (const name of ["shut", `shut codex/${copies}`, "part/x/hidden", `part codex/${copies}/2.1.1/hidden`]) shut(t, join(folder, name));
  const out = run(folder, [...files, ...checks], String.raw`
$constants={${constants}}
function Get-PatchState { 'stock' }
$held=Open-Held "$PSScriptRoot\held\x\scripts\codex-companion.mjs"
$n=0; foreach($id in '${cases.map(([id]) => id).join("','")}'){ $env:USERPROFILE="$PSScriptRoot\$n"; $n++; . $constants; $r=Test-ClaudePlugin $id 'node'; "$($r.Id) $($r.State) $($r.Mark) $([regex]::Match($r.Detail,'^现在看不了 (.+) 里面，不知道有没有改过的内容，没有改动$').Groups[1].Value)" }
$held.Dispose()
foreach($name in 'shut codex','part codex','other codex','new codex'){
  $env:USERPROFILE="$PSScriptRoot\$name"; . $constants
  $r=Test-CodexBridge @{ isOff=$false; plugins=@{ 'multi-agent-bridge@keeveeg'=$true }; marketplaces=@{ keeveeg=@{ type='local'; source=$BridgeSource } } }; "$($r.Id) $($r.State) $($r.Mark) $($r.Detail)"
}
`).split(/\r?\n/);
  assert.deepEqual(out.splice(0, cases.length).map(line => line.trim()), cases.map(([, , , expected]) => expected.replace(/(shut|part|held).*/, name => join(folder, name)).trim()));
  assert.deepEqual(out.splice(0, 2), ["shut codex", "part codex"].map(name => `codex-bridge-user 异常  现在看不了 ${join(folder, name, copies)} 里面，不知道有没有改过的内容，没有改动`)); assert.equal(out.length, 2);
  for (const line of out) assert.match(line, /^codex-bridge 异常  插件文件不见了，或者内容和固定的版本不一样$/);
});

test("it stops at the door when the folder or the settings are where the channel cannot work", () => {
  const folder = temporary(), slice = (from, to) => script.slice(script.indexOf(from), script.indexOf(to, script.indexOf(from)));
  // What is asked before anything else, and then, unless it is about an update, before the check.
  const guard = (slice("if ($Replace -and !$Repair)", "\nif ($Into) {") + slice("\n$twice = ", "\nif ($DownloadOnly)")).replaceAll("exit 2", "return 'stopped'");
  assert.equal(guard.match(/'stopped'/g).length, 5);
  const settings = {
    plain: { OTHER: "D:\\x", other: "D:\\y" }, same: { CLAUDE_CONFIG_DIR: join(folder, "same/.claude").replaceAll("\\", "/") }, moved: { CLAUDE_CONFIG_DIR: "D:\\work" }, cache: { CLAUDE_CODE_PLUGIN_CACHE_DIR: "D:\\cache" }, codex: { CODEX_HOME: "D:\\codex" },
    // Windows takes a name in small letters for the same one, and nobody knows which of two values counts.
    small: { claude_config_dir: "D:\\work" }, twice: { CLAUDE_CONFIG_DIR: "D:\\work", claude_config_dir: join(folder, "twice/.claude") }, bridge: { Multi_Agent_Bridge_State_Dir: "", MULTI_AGENT_BRIDGE_STATE_DIR: "D:\\mine" }, alike: { codex_home: join(folder, "alike/.codex"), CODEX_HOME: join(folder, "alike/.codex") },
  };
  put(folder, Object.fromEntries(Object.entries(settings).map(([name, env]) => [`${name}/.claude/settings.json`, { env }])));
  const cases = {
    "plain||": "entered", "same||": "entered", "moved||": "stopped", "cache||": "stopped", "codex||": "stopped", "plain|CLAUDE_CONFIG_DIR|D:\\work": "stopped", "plain|CLAUDE_CODE_PLUGIN_CACHE_DIR|D:\\cache": "stopped", "plain|CLAUDE_CODE_PLUGIN_CACHE_DIR|own": "entered", "plain|CODEX_HOME|D:\\codex": "stopped",
    "small||": "stopped", "twice||": "stopped", "bridge||": "stopped", "alike||": "entered", "network||": "stopped"
  };
  const out = run(folder, files, String.raw`
$constants={${constants}}
function Enter { ${guard}
'entered' }
foreach($line in '${Object.keys(cases).join("','")}'){
  $name,$variable,$place=$line -split '\|'; $env:USERPROFILE=Join-Path $PSScriptRoot $(if($name -eq 'network'){'plain'}else{$name}); . $constants
  if($name -eq 'network'){ $Here='\\server\share\tool' }
  if($place -eq 'own'){ $place="$env:USERPROFILE\.claude\plugins\" }
  if($variable){ [Environment]::SetEnvironmentVariable($variable,$place) }
  "$line $(Enter 6>&1)"
  if($variable){ [Environment]::SetEnvironmentVariable($variable,$null) }
}
$env:USERPROFILE=Join-Path $PSScriptRoot 'plain'; . $constants
foreach($line in '-Update','-Update -To 1.2.0','-Update -To v1.2.0','-Update -To 1.2','-Update -To main','-To 1.2.0','-Repair -To 1.2.0','-Repair -Replace','-Replace','-Repair -Replace p1, -To p2'){
  $Repair=$line.Contains('-Repair'); $Replace=if($line.Contains('-Replace')){'p1'}; $Update=$line.Contains('-Update'); $To=if($line -match '-To (.+)'){$Matches[1]}
  "$line $(Enter 6>&1)"
}
function Ask { [CmdletBinding()]${script.slice(script.indexOf("param("), script.indexOf("\n$ErrorActionPreference"))}
${/^\$marks = .+$/m.exec(script)[0]}
"$($marks.Count) $marks" }
Ask -Repair; Ask -Repair -Replace p1,p2; Ask -Repair -Replace 'p1,p2'; Ask -Repair -Replace 'p1，p2、p3'
`).split(/\r?\n/);
  // Typed into a window of PowerShell, several numbers arrive as several.
  assert.deepEqual(out.splice(-4), ["0 ", "2 p1 p2", "2 p1 p2", "3 p1 p2 p3"]);
  const said = Object.values(cases), flags = out.splice(said.length);
  assert.deepEqual(flags.map(line => line.split(" ").at(-1)), ["entered", "entered", "entered", "stopped", "stopped", "stopped", "stopped", "entered", "stopped", "stopped"]);
  // Two numbers with a space between them: the second one lands behind -To.
  assert.match(flags.at(-1), /几个编号之间只用逗号隔开，不要有空格/); assert.ok(flags.slice(0, -1).every(line => !line.includes("几个编号")));
  assert.deepEqual(out.map(line => line.split(" ").at(-1)), said, out.join("\n"));
  for (const n of [2, 3, 4, 5, 6, 8, 9]) assert.match(out[n], /改到了 D:\\(work|cache|codex)。.*没有做任何改动/);
  for (const [n, name] of [[10, "CLAUDE_CONFIG_DIR"], [11, "MULTI_AGENT_BRIDGE_STATE_DIR"]]) assert.ok(out[n].includes(`里，${name} 用大写和小写各写了一遍，内容还不一样，不知道该听哪一个，没有做任何改动。告诉 Claude：“settings.json 的 env 里，把这个变量只留一个”，再来一次。`), out[n]);
  assert.match(out[13], /网络位置.*没有做任何改动/);
});

test("Claude's own list has the last word on a plugin that looks fine, and no rules are written against it", () => {
  const good = id => ({ id, version: "1", scope: "user", enabled: true }), ids = ["multi-agent-bridge@keeveeg", "codex@openai-codex", "codex-review@codex-claude-channel"];
  const list = change => JSON.stringify([good("other@x"), ...ids.map(id => ({ ...good(id), ...change }))], null, 2);
  const answers = {
    good: [0, list()], notice: [0, `[notice] an update is ready\n${list()}\nthat was all`], short: [0, JSON.stringify(ids.map(good))],
    off: [0, list({ enabled: false })], errors: [0, list({ errors: ["Marketplace not found"] })], project: [0, list({ scope: "project" })], nothing: [0, "[]"],
    // No answer is no reason to doubt what the files say.
    failed: [1, list({ enabled: false })], dead: ["dead"], garbage: [0, "unknown option --json"], cut: [0, list({ enabled: false }).slice(0, -9)],
  };
  const folder = temporary(); put(folder, { "answers.json": answers });
  const out = run(folder, [...files, "New-Result", "Get-ClaudeList", "Confirm-Loaded", "Test-Loaded", "Test-Due", "Assert-Works", "Repair-Channel"], String.raw`
. {${constants}}
$answers=Read-Json "$PSScriptRoot\answers.json"
function Get-Program($name,[switch]$Bundled){ if($Bundled){'bundled'}else{'other'} }
function Invoke-Program($path,$arguments){ if("$path $arguments" -ne 'bundled plugin list --json'){throw "asked $path $arguments"}; if($answer[0] -eq 'dead'){throw 'not a program'}; @{Code=$answer[0];Text=$answer[1]} }
# One that Claude cannot use goes back with the reason, for a second look at whose it is.
function Test-ClaudePlugin($id,$node,$unread){ New-Result $id 'x' $(if(!$unread -and $done -contains $id){'正常'}else{'异常'}) "$node $unread" }
foreach($name in '${Object.keys(answers).join("','")}'){
  $answer=$answers[$name]; $list=Get-ClaudeList
  "$name " + (@(foreach($id in 'claude-bridge','claude-official','opener'){ $r=Confirm-Loaded (New-Result $id 'x' '正常' 'y') $list 'node'; "$($r.Id) $($r.State)$(if($r.Detail -like 'node *'){" $($r.Detail)"})" }) -join ' ')
}
# Left alone, whatever Claude says, and yet said: about that one, or another one that its line names.
foreach($name in 'good','errors','off'){ $answer=$answers[$name]
  foreach($id in 'claude-bridge-kept','claude-official-kept'){ $r=Confirm-Loaded (New-Result $id 'x' '注意' 'mine' '没有核对过，一般也能用。') (Get-ClaudeList); "$name $($r.Id) $($r.State) $($r.Detail) $($r.Advice)" } }
foreach($twin in 'codex@else','codex@other'){ $r=Confirm-Loaded (New-Result 'claude-official-kept' 'x' '注意' "with $twin" 'z') @(@{id='codex@else';scope='user';enabled=$true;errors=@('cache-miss')}); $r.Detail }
$answer=$answers['off']; $r=Confirm-Loaded (New-Result 'claude-official' 'x' '正常' 'y') (Get-ClaudeList); $r.Advice
"$((Confirm-Loaded (New-Result 'opener' 'x' '异常' 'y') (Get-ClaudeList)).Id)"
# The same while installing: whichever plugin Claude does not load, that is where it ends.
function Test-OldData {@{Id='old';State='正常'}}
function Install-FromFolder($program,$id){ $script:done+=$id; if($helps){ $script:answer=$answers['good'] } }
function Install-Official { Install-FromFolder 'x' 'claude-official' }
function Test-SameTree {$true}
function Test-Rules { $script:done+='rules'; throw 'reached the rules' }
$Agreed=@{}
foreach($id in 'claude-bridge','opener','claude-official'){
  foreach($name in 'good','off'){ $answer=$answers[$name]; $done=@(); try{ $null=Repair-Channel @($id,'rules') *>&1 }catch{ $said=$_.Exception.Message }; "$id $name $($done -join '+') $said" }
  # All its files seem to be there, and Claude cannot read them. It is installed again, and that has to help.
  foreach($helps in $true,$false){ $answer=$answers['errors']; $done=@($id); try{ $null=Repair-Channel @($id,'rules') *>&1 }catch{ $said=$_.Exception.Message }; "$id $helps $($done -join '+') $said" }
  $helps=$false
}
# Only what Claude really loads is patched, whatever its files say.
function Save-AllUpstream {}
function Test-ClaudePlugin($id){ New-Result $id 'x' '正常' 'y' '' '' 'stock' }
function Invoke-Program($path,$arguments){ if($arguments[1] -eq 'apply'){ $script:done+='patched'; return @{Code=0;Text='enabled'} }; @{Code=$answer[0];Text=$answer[1]} }
function Write-Host { if("$args" -match '没有给官方插件打补丁：Claude 这次没有说出它装着哪些插件.*过一会儿再来一次。'){ $script:done+='not patched' } }
# The steps behind it go on.
foreach($step in 'adapter','pinned'){ foreach($name in 'good','off','failed','cut'){ $answer=$answers[$name]; $done=@(); try{ Repair-Channel @($step,'rules') }catch{ $done+=$_.Exception.Message }; "$step $name $($done -join '+')" } }
`).split(/\r?\n/);
  const fine = "claude-bridge 正常 claude-official 正常 opener 正常", bad = "claude-bridge-user 异常 claude-official-user 注意 opener-user 异常", unread = ["claude-bridge", "claude-official", "opener"].map(id => `${id} 异常 node Marketplace not found`).join(" ");
  assert.deepEqual(out.slice(0, 11), Object.keys(answers).map(name => `${name} ${["off", "project", "nothing"].includes(name) ? bad : name === "errors" ? unread : fine}`));
  const kept = (name, why, advice) => [["bridge", ids[0]], ["official", ids[1]]].map(([id, key]) => `${name} claude-${id}-kept 注意 mine${why && `，但 Claude 说 ${key} 有错（${why}），可能用不了`} ${advice}`), whole = "没有核对过，一般也能用。";
  assert.deepEqual(out.splice(11, 8), [...kept("good", "", whole), ...kept("errors", "Marketplace not found", "没有核对过。"), ...kept("off", "", whole),
    "with codex@else，但 Claude 说 codex@else 有错（cache-miss），可能用不了", "with codex@other"]);
  assert.match(out[11], /^审核不受影响.*settings\.json.*known_marketplaces\.json/); assert.equal(out[12], "opener");
  const last = "rules+reached the rules"; assert.deepEqual(out.splice(-8), ["adapter", "pinned"].flatMap(step => [`${step} good patched+${last}`, `${step} off ${last}`, `${step} failed not patched+${last}`, `${step} cut not patched+${last}`]));
  assert.deepEqual(out.slice(13), ["claude-bridge", "opener", "claude-official"].flatMap(id => [`${id} good ${id}+rules reached the rules`, `${id} off ${id} x：装过了，检查却说：Claude 没有加载它`,
    `${id} True ${id}+${id}+rules reached the rules`, `${id} False ${id}+${id} x：装过了，检查却说：other Marketplace not found`]));
});

test("a codex command counts only when it runs, and what is missing is named by its own line", () => {
  const folder = temporary(), node = process.execPath, cmd = { good: "@echo Usage: codex %~1 [OPTIONS]\r\n", broken: "@echo codex app-server\r\n@node \"%~dp0\\none.js\" %*\r\n", old: "@echo Usage: codex [OPTIONS] [PROMPT]\r\n" };
  put(folder, Object.fromEntries(Object.entries(cmd).map(([name, text]) => [`${name} bin/codex.cmd`, text]))); put(folder, { "not a program/codex.exe": "" });
  const out = run(folder, ["New-Result", "Get-Value", "Get-Keys", "Invoke-Program", "Confirm-Loaded", "Test-Channel"], String.raw`
. {${constants}}
function Get-Program($name){ if($name -ne 'node'){'x'}elseif($hasNode){${literal(node)}} }
function Test-Upstream {$true}
function Get-CodexSettings {}
function Read-Json {}
function Test-Damaged {}
function Get-ClaudeList { , @() }
function Test-ClaudePlugin($id){ New-Result $id $id '正常' 'y' }
$asked=0; function Test-Version { $script:asked++; New-Result 'version' 'v' '正常' 'y' }
foreach($name in 'Test-Desk','Test-Rules','Test-OldData','Test-CodexSection','Test-ClaudeSection','Test-Adapter'){ Set-Item "function:$name" { } }
$path=$env:Path; $hasNode=$true
foreach($name in 'good','broken','old','none','not a program'){ $env:Path="$PSScriptRoot\$name$(if($name -ne 'not a program'){' bin'});$path"; $r=@(Test-Channel); $c=$r | Where-Object Id -like 'codex-command*'; "$name|$($c.Id)|$($c.State)|$($c.Detail)|$($c.Advice)" }
"$(($r | Where-Object Id -like '*-user' | ForEach-Object { "$($_.Id) $($_.State)" }) -join '|')"
"$(($r | Where-Object Id -eq 'codex-files').Advice)"
function Get-ClaudeList { , @(@{id=$ClaudePlugins['claude-official'].Key;scope='user';enabled=$true;errors=@('no good')}) }
function Test-ClaudePlugin($id,$node,$unread){ New-Result $id $id '正常' "$(if($unread){"$node $unread"})" }
"$((Test-Channel | Where-Object Id -eq 'claude-official').Detail)"
$hasNode=$false; $r=@(Test-Channel); "$(($r | Where-Object Id -eq 'node').Advice)"; "$(($r | Where-Object Id -eq 'codex-files').Advice)"
"$asked $(($r | Where-Object Id -eq 'version').Detail)"
`, { PATH: `${dirname(node)};${windows}\\System32` }).split(/\r?\n/);
  const at = name => out.find(line => line.startsWith(`${name}|`)).split("|").slice(1);
  assert.deepEqual(at("good").slice(0, 3), ["codex-command", "正常", join(folder, "good bin/codex.cmd")]); assert.deepEqual(at("none").slice(0, 2), ["codex-command", "异常"]);
  for (const name of ["broken", "old", "not a program"]) { assert.deepEqual(at(name).slice(0, 2), ["codex-command-user", "注意"], name); assert.match(at(name)[2] + at(name)[3], /运行不了，或者版本太旧，没有改动审核不受影响.*npm uninstall -g @openai\/codex/); }
  // All three plugins are held against Claude's own list, and here it names none.
  assert.equal(out[5], "claude-bridge-user 异常|claude-official-user 注意|codex-command-user 注意|opener-user 异常");
  assert.match(out[6], /config\.toml/); assert.equal(out[7], `${node} no good`, "the second look knows Node.js too"); assert.match(out[8], /Codex 自带的那一份不算/); assert.equal(out[9], "先装好 Node.js，再检查一次。");
  assert.equal(out[10], "1 y", "GitHub is asked once, however often it checks");
});

test("programs run from this folder, end in time, and are the ones of the desktop apps", () => {
  const folder = temporary(); mkdirSync(join(folder, "tool folder"));
  put(folder, { ".local/bin/codex.exe": "", ".local/bin/claude.exe": "", "Claude-Data/a/claude-code/1/claude.exe": "", ".claude/empty.json": "", ".claude/plugins/known_marketplaces.json": " \n" });
  const out = run(folder, [...files, "Test-Damaged", "Get-Program", "Invoke-Program", "Invoke-Plugin"], String.raw`
. {${constants}}
$Here=Join-Path $PSScriptRoot 'tool folder'; $node=${literal(process.execPath)}
(Invoke-Program $node @('-p','process.cwd()')).Text
# Ending a program can fail because it is gone by then. That is no reason to stop.
function taskkill.exe { Stop-Process -Id $args[1] -Force; Write-Error 'The process could not be terminated.' }
$r=Invoke-Program $node @('-e','setTimeout(()=>{},30000)') 1; "$($r.Code) $($r.Text)"
"[$(Get-Program 'codex')] $(Get-Program 'claude') $(Get-Program 'claude' -Bundled)"
$null=New-Item -ItemType Directory "$PSScriptRoot\OpenAI\Codex\bin\x"; $null=New-Item "$PSScriptRoot\OpenAI\Codex\bin\x\codex.exe"; Get-Program 'codex'
"$(Test-Damaged $Known) $(Test-Damaged "$ClaudeHome\empty.json") $(Test-Damaged "$ClaudeHome\none.json")"; Remove-Item -LiteralPath $Known; "$(Test-Damaged $Known)"
function Invoke-Program { @{Code=1;Text='Error: 拒绝访问。 (os error 5)'} }
try{ Invoke-Plugin 'codex' 'x' @('add') }catch{ $_.Exception.Message }
`, { PATH: `${folder}\\.local\\bin;${windows}\\System32` }).split(/\r?\n/);
  assert.deepEqual(out.slice(0, 4), [join(folder, "tool folder"), "-1 超过 1 秒没有完成", `[] ${join(folder, ".local/bin/claude.exe")} ${join(folder, "Claude-Data/a/claude-code/1/claude.exe")}`, join(folder, "OpenAI/Codex/bin/x/codex.exe")]);
  assert.deepEqual(out.slice(4, 6), ["True False False", "False"]); assert.match(out[6], /^x：文件正在使用，或者不让写。.*config\.toml 是不是只读/);
});

test("programs start from a shell that names a proxy in small and in capital letters", () => {
  const folder = temporary(), file = join(folder, "test.ps1"), quoted = path => `'${path.replaceAll("\\", "/").replaceAll("'", "'\\''")}'`;
  writeFileSync(file, `\uFEFF$ErrorActionPreference='Stop'\n${part("Invoke-Program")}
$Here=$PSScriptRoot; $CodexHome='C:\\of codex'
@([Environment]::GetEnvironmentVariables().Keys | Where-Object { $_ -eq 'https_proxy' }).Count
(Invoke-Program ${literal(process.execPath)} @('-p','[process.env.CODEX_HOME, process.env.CLAUDE_CONFIG_DIR, process.env.https_proxy].join()')).Text
`);
  // Node.js and Windows keep one of the two. The shell that comes with Git passes on both.
  const alias = `alias.both=!https_proxy=a HTTPS_PROXY=a CLAUDE_CONFIG_DIR=x ${quoted(powershell)} -NonInteractive -NoProfile -ExecutionPolicy Bypass -File ${quoted(file)}`;
  const result = spawnSync("git", ["-c", alias, "both"], { cwd: folder, encoding: "utf8", windowsHide: true, timeout: 180_000 });
  assert.equal(result.status, 0, result.stderr); assert.deepEqual(result.stdout.trim().split(/\r?\n/), ["2", "C:\\of codex,,a"]);
});

test("a second window waits for the first, and an unexpected error ends in one plain sentence", () => {
  const folder = temporary(), name = "Local\\" + folder.split("-").at(-1);
  const guard = (part("Enter-Turn") + part("Exit-Turn")).replace("Local\\codex-claude-channel", name).replace("exit 2", "throw 'stopped'");
  assert.ok(guard.includes("'stopped'") && !guard.includes("codex-claude-channel"));
  // An update by either version, a download and a repair: whatever changes something waits for its turn, and lets the next one in.
  assert.equal(script.match(/^ +Enter-Turn$/gm).length, 4); assert.equal(script.match(/finally \{ Exit-Turn \}/g).length, 4);
  const out = run(folder, [], String.raw`
${guard}
function Enter { try{ Enter-Turn; 'entered'; Exit-Turn }catch{ $_.Exception.Message } }
$other=[PowerShell]::Create().AddScript({ param($name,$ready,$leave) $m=[Threading.Mutex]::new($false,$name); $null=$m.WaitOne(); $null=$ready.Set(); $null=$leave.WaitOne(20000); $m.ReleaseMutex() })
$ready,$leave=[Threading.ManualResetEvent]::new($false),[Threading.ManualResetEvent]::new($false)
$null=$other.AddArgument('${name}').AddArgument($ready).AddArgument($leave)
"$(Enter)"; $running=$other.BeginInvoke(); $null=$ready.WaitOne(20000)
"$(Enter)"; $null=$leave.Set(); $null=$other.EndInvoke($running)
"$(Enter)"
`);
  assert.deepEqual(out.split(/\r?\n/).filter(line => /^(entered|stopped)$/.test(line)), ["entered", "stopped", "entered"]);
  assert.match(out, /另一个窗口正在安装或更新，这边没有做任何改动/);
  // It looked before it had its turn. What the other window did to this folder in between counts too.
  const start = script.indexOf("if ($Repair -and $todo) {"), begin = script.slice(start, script.indexOf("\nif ($results |", start)).replaceAll("exit 2", "return 'stopped'");
  assert.equal(begin.match(/'stopped'/g).length, 2);
  const states = [["1.2.0", "", "installed"], ["1.2.0", "half", "stopped"], ["1.3.0", "", "stopped"], ["torn", "", "installed"], ["none", "", "installed"]];
  const later = run(folder, ["Get-Value"], String.raw`
$Repair=$true; $todo=@('rules'); $marks=@(); $Agreed=@{}; $Here='D:\here'; $Manifest='x'; $ClaudePlugins=@{opener=@{Version='1.2.0'}}
function Get-Blocker {}
function Enter-Turn { Write-Host 'turn' }
function Exit-Turn { Write-Host 'over' }
function Get-Unfinished($place){ if($cut -and $place -eq $Here){ @{} } }
function Get-UpdateNote {}
function Read-Json { if($version -eq 'torn'){ throw 'x' }; if($version -ne 'none'){ @{version=$version} } }
function Repair-Channel { Write-Host 'installed' }
function Test-Channel {}
function Show-Result {}
function Start-It { ${begin} }
foreach($line in '${states.map(([version, cut]) => `${version} ${cut}`).join("','")}'){ $version,$cut=$line -split ' '; (Start-It 6>&1 | Where-Object { "$_" }) -join '|' }
`).split(/\r?\n/);
  states.forEach(([, , what], n) => assert.equal(later[n], what === "stopped" ? "turn|over|检查的时候，另一个窗口更新过这个文件夹，所以这边没有做任何改动。再来一次。|stopped" : "turn|开始安装或修复：|installed|over|现在的结果：", `${states[n]}`));
  const trap = script.slice(script.indexOf("\ntrap {"), script.indexOf("if ($Replace -and !$Repair)"));
  writeFileSync(join(folder, "trap.ps1"), `\uFEFF$ErrorActionPreference='Stop'\n[Console]::OutputEncoding=[Text.Encoding]::UTF8\nfunction Read-It { [IO.File]::ReadAllText("$PSScriptRoot\\none\\x") }\n${trap}\nRead-It\n'went on'\n`);
  const result = spawnSync(powershell, ["-NonInteractive", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", join(folder, "trap.ps1")], { encoding: "utf8", windowsHide: true, timeout: 180_000 });
  assert.equal(result.status, 1); assert.match(result.stdout, /^中途出错，没有做完：[^\n]+。再来一次试试。\s*$/);
});

test("programs that cannot read their settings stop the repair, and their own words stay hidden", () => {
  const out = run(temporary(), ["New-Result", "Get-TextDigest", "Get-Blocker"], String.raw`
function Get-Program($name){ if($name -notin $absent){$name} }
function Invoke-Program($path){ if($path -in $dead){throw 'not a program'}; @{Code=[int]($path -in $failing);Text='bad line: secret'}}
$ok=New-Result 'rules' 'x' '异常' 'y'; $user=New-Result 'claude-bridge-user' 'a' '异常' 'b' 'c' 'x'; $note=New-Result 'claude-official-user' 'a' '注意' 'b' 'c'; $unread=New-Result 'codex-files' 'd' '异常' 'e' 'f'
foreach($case in @(@(),@()),@(@('claude'),@()),@(@(),@('claude','git'))){ $failing,$absent=$case; "$(@(Get-Blocker @($ok,$note) @()) -join '|')" + '.' }
# Only a yes to this one counts.
$failing=$absent=@(); foreach($marks in @(),@('p1'),@('p1',$user.Mark)){ "$(@(Get-Blocker @($ok,$user,$unread) $marks) -join '|')." }
$dead=@('claude'); Get-Blocker @($ok) @()
`).split(/\r?\n/);
  assert.equal(out[0], "."); assert.match(out[1], /^Claude 读不出自己的设置[^|]*settings\.json[^|]*known_marketplaces\.json\.$/); assert.match(out[2], /^Git：[^|]*\|Claude 桌面版：[^|]*等它准备好\.$/);
  assert.ok(!out.join("").includes("secret"));
  assert.deepEqual(out.slice(3, 6), ["a：b。c|d：e。f.", "a：b。c|d：e。f.", "d：e。f."]);
  assert.match(out[6], /^Claude 桌面版：[^|]*等它准备好。[^|]*就是 claude 坏了[^|]*$/); assert.equal(out.length, 7);
});

test("the review desk counts as trusted only through itself or a parent", () => {
  const folder = temporary(), desk = `${folder}\\.local\\share\\codex-review\\desk`, slashes = desk.replaceAll("\\", "/");
  const cases = [[{}, "注意"], [{ [slashes]: { hasTrustDialogAccepted: true } }, "正常"], [{ [desk.toUpperCase()]: { hasTrustDialogAccepted: true } }, "正常"],
    [{ [slashes]: { hasTrustDialogAccepted: false } }, "注意"], [{ [folder]: { hasTrustDialogAccepted: true } }, "正常"],
    [{ [`${slashes}-other`]: { hasTrustDialogAccepted: true }, [`${slashes}/child`]: { hasTrustDialogAccepted: true } }, "注意"]];
  cases.forEach(([projects], n) => { mkdirSync(join(folder, `${n}`)); writeFileSync(join(folder, `${n}/.claude.json`), JSON.stringify({ projects })); });
  const out = run(folder, ["Read-Text", "ConvertFrom-JsonText", "Read-Json", "Get-Value", "New-Result", "Test-Desk"], String.raw`
$Desk=Join-Path $PSScriptRoot '.local\share\codex-review\desk'
0..${cases.length - 1} | ForEach-Object { $env:USERPROFILE=Join-Path $PSScriptRoot "$_"; $r=Test-Desk; $r.State; if($r.Advice){$r.Advice} }
`);
  assert.deepEqual(out.split(/\r?\n/), cases.flatMap(([, state]) => state === "正常" ? [state] : [state, `在 Claude 的 Code 页新开一个对话，文件夹选 ${desk}，弹出提示时点“信任”。`]));
});

test("adding to PATH keeps its kind and its unexpanded variables and never repeats a folder", () => {
  // A key of its own under HKCU, removed afterwards. The real PATH is not touched.
  const key = `Software\\codex-claude-channel-test-${process.pid}`, folder = temporary();
  const real = process.env.USERPROFILE;
  const out = run(folder, ["Test-SamePath", "Add-UserPath"], String.raw`
$root=[Microsoft.Win32.Registry]::CurrentUser
$name='${key}';$ShareRoot=$PSScriptRoot
try{
  $k=$root.CreateSubKey($name);$n=0
  foreach($case in @('%USERPROFILE%\one;C:\two','ExpandString'),@('C:\one','String'),@('%USERPROFILE%\one;','ExpandString'),@('','ExpandString'),@('%USERPROFILE%\.local\bin\;C:\two','ExpandString')){
    $n++;$Stamp="$n"
    $k.SetValue('Path',$case[0],$case[1])
    $changed=1..2 | ForEach-Object { Add-UserPath (Join-Path $env:USERPROFILE '.local\bin') $name }
    "$changed $($k.GetValueKind('Path')) $($k.GetValue('Path','','DoNotExpandEnvironmentNames'))"
  }
  # Another profile folder must not reach the registry.
  $k.SetValue('Path','before','ExpandString'); $env:USERPROFILE='E:\someone'
  Add-UserPath 'E:\someone\.local\bin' $name
  $k.GetValue('Path')
  @($env:Path -split ';' | Where-Object { $_ -eq 'E:\someone\.local\bin' }).Count
}finally{$k.Dispose();$root.DeleteSubKeyTree($name)}
`, { USERPROFILE: real });
  assert.deepEqual(out.split(/\r?\n/), [
    `True False ExpandString %USERPROFILE%\\one;C:\\two;${real}\\.local\\bin`, `True False String C:\\one;${real}\\.local\\bin`, `True False ExpandString %USERPROFILE%\\one;${real}\\.local\\bin`,
    `True False ExpandString ${real}\\.local\\bin`, "False False ExpandString %USERPROFILE%\\.local\\bin\\;C:\\two", "False", "before", "1"
  ]);
  const saved = readdirSync(join(folder, "codex-review")).sort();
  assert.deepEqual(saved.map(name => readFileSync(join(folder, "codex-review", name), "utf8")), ["%USERPROFILE%\\one;C:\\two", "C:\\one", "%USERPROFILE%\\one;"]);
});

test("what a virus scanner still holds is moved as soon as it lets go", () => {
  const out = run(temporary(), ["Move-Written"], String.raw`
$from=Join-Path $PSScriptRoot 'new [1]'; $to=Join-Path $PSScriptRoot 'there [1]'; $null=[IO.Directory]::CreateDirectory("$from\deep"); [IO.File]::WriteAllText("$from\deep\file.txt",'x')
# Another program reading one file is enough for Windows to refuse, and it ends while the move is waiting.
$held=Open-Held "$from\deep\file.txt"; $waited=0
function Start-Sleep($Seconds){ $script:waited+=$Seconds; if($waited -eq $ends){ $held.Dispose() } }
$ends=9; try{ Move-Written $from $to; 'moved' }catch{ "$waited refused $([bool]$_.Exception.Message) $(Test-Path -LiteralPath $to)" }
$ends=2; $waited=0; Move-Written $from $to; "$waited $(Get-Content -LiteralPath "$to\deep\file.txt") $(Test-Path -LiteralPath $from)"
`);
  assert.deepEqual(out.split(/\r?\n/), ["4 refused True False", "2 x False"]);
});

test("a step that needs GitHub is tried again, without what the last try left behind", () => {
  const folder = temporary(), out = run(folder, ["Invoke-Online"], String.raw`
$left=Join-Path $PSScriptRoot 'half [1]'; $waited=@()
function Start-Sleep($Seconds){ $script:waited+=$Seconds }
function Invoke-Program($path,$arguments,$seconds){
  $script:tries++; $seen=Test-Path -LiteralPath $left; $null=[IO.Directory]::CreateDirectory("$left\deep")
  @{Code=[int]($tries -lt $good);Text="$path $arguments $seconds $seen"}
}
foreach($good in 1,2,3,9){ $tries=0; $waited=@(); [IO.Directory]::Delete($left,$true); $r=Invoke-Online 'git' @('clone','x') 300 $left; "$tries $($r.Code) $($waited -join '+') $($r.Text)" }
`.replace("foreach($good", "$null=[IO.Directory]::CreateDirectory($left)\nforeach($good"));
  assert.deepEqual(out.split(/\r?\n/), ["1 0  git clone x 300 False", "2 0 3 git clone x 300 False", "3 0 3+8 git clone x 300 False", "3 1 3+8 git clone x 300 False"]);
  // Git takes no notice of the proxy of Windows, so it gets that one, unless the user named another to all programs.
  const online = part("Invoke-Online").replace("[Net.WebRequest]::GetSystemWebProxy()", "$system"), cases = [["http://127.0.0.1:1", "", "", "http://127.0.0.1:1"], ["http://127.0.0.1:1", "http://b:2", "", "http://b:2"], ["http://127.0.0.1:1", "", "socks5://c:3", ""], ["", "", "", ""], ["odd", "", "", ""]];
  assert.ok(online.includes("$system.GetProxy"));
  assert.deepEqual(run(folder, [], String.raw`
${online}
function Invoke-Program { @{Code=0} }
foreach($line in '${cases.map(one => one.slice(0, 3).join("|")).join("','")}'){
  $place,$env:HTTPS_PROXY,$env:ALL_PROXY=$line -split '\|'; $system=if($place -eq 'odd'){ [pscustomobject]@{} | Add-Member ScriptMethod GetProxy { throw 'x' } -PassThru }elseif($place){ [Net.WebProxy]::new($place) }else{ [Net.WebProxy]::new() }
  "$((Invoke-Online 'git' @() 1).Code) [$env:HTTPS_PROXY]"
}
`).split(/\r?\n/), cases.map(one => `0 [${one[3]}]`));
});

test("a download is used only at the pinned commit and Codex gets a catalogue that names the local copy", () => {
  const folder = temporary(), remote = join(folder, "remote/KeeVeeG/multi-agent-bridge.git");
  mkdirSync(join(remote, "compatibility/native/scripts"), { recursive: true });
  writeFileSync(join(remote, "compatibility/native/scripts/mcp.mjs"), "// line\n// line\n");
  writeFileSync(join(remote, "LICENSE"), "MIT\n");
  const git = (...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "core.autocrlf=false", ...args], { cwd: remote, env: plain, encoding: "utf8" }).trim();
  git("init", "-q"); git("add", "."); git("commit", "-qm", "x"); git("tag", "v2.1.1");
  // Not a file:// address: Git cannot open one with a ' in it, and this project can be anywhere.
  const base = `${join(folder, "remote").replaceAll("\\", "/")}/`;
  const gitFolder = dirname(execFileSync("where.exe", ["git.exe"], { encoding: "utf8" }).split(/\r?\n/)[0]);
  const out = run(folder, ["Test-There", "Read-Text", "Get-TreeHash", "Get-TreeDigest", "Get-TextDigest", "Get-Program", "Invoke-Program", "Invoke-Online", "Test-Upstream", "Move-Written", "Save-Upstream", "Write-BridgeCatalog"], String.raw`
$Stamp='test';$CodexHome=Join-Path $PSScriptRoot '.codex'
$BridgeSource=Join-Path $PSScriptRoot 'pinned\bridge'
$item=@{Folder=$BridgeSource;Repo='KeeVeeG/multi-agent-bridge';Tag='v2.1.1';Commit='0000000000000000000000000000000000000000';From='compatibility\native';Plugin='plugins\multi-agent-bridge';Digest='0'}
function Try-Save { try{ Save-Upstream $item; 'saved' }catch{ $_.Exception.Message } }
# Each of its moves is refused once.
$refused=@{}; function Start-Sleep {}
function Move-Item($LiteralPath,$Destination){ if($isStuck -and $LiteralPath -like '*.new-*'){ throw 'held for good' }; if(!$refused["$LiteralPath $Destination"]){ $refused["$LiteralPath $Destination"]=1; throw 'held' }; Microsoft.PowerShell.Management\Move-Item -LiteralPath $LiteralPath -Destination $Destination }
"commit: $(Try-Save) / $(Test-Path -LiteralPath $BridgeSource)"
$item.Commit='${git("rev-parse", "HEAD")}'
"digest: $(Try-Save) / $(Test-Path -LiteralPath $BridgeSource)"
$expected=@{}
$real=(Get-Command Test-Upstream).ScriptBlock
function Test-Upstream($Item,$Folder){ $script:digest=Get-TreeDigest $Folder; $true }
"first: $(Try-Save)"
Set-Item function:Test-Upstream $real
$item.Digest=$digest
"now: $(Test-Upstream $item)"
Set-Content -LiteralPath (Join-Path $BridgeSource 'plugins\multi-agent-bridge\added.mjs') 'x'
"added: $(Test-Upstream $item)"
"again: $(Try-Save) / $(Test-Upstream $item) / $(@(Get-ChildItem -LiteralPath (Split-Path $BridgeSource) -Filter '*.bak-channel-test').Count)"
Remove-Item -LiteralPath (Join-Path $BridgeSource 'LICENSE')
"missing: $(Test-Upstream $item)"
Copy-Item -LiteralPath (Join-Path "$BridgeSource.bak-channel-test" 'LICENSE') $BridgeSource
Remove-Item -Recurse -LiteralPath "$BridgeSource.bak-channel-test"
# What was there still works, and stays when the new one never gets into its place.
Set-Content -LiteralPath (Join-Path $BridgeSource 'plugins\multi-agent-bridge\added.mjs') 'x'; $isStuck=$true
"stuck: $(Try-Save) / $(Test-Path -LiteralPath (Join-Path $BridgeSource 'plugins\multi-agent-bridge\added.mjs'))"
`, {
    PATH: `${gitFolder};${windows}\\System32`, GIT_CONFIG_GLOBAL: "NUL", GIT_CONFIG_COUNT: "3", // The last one is what a newer Git does by itself.
    GIT_CONFIG_KEY_0: `url.${base}.insteadOf`, GIT_CONFIG_VALUE_0: "https://github.com/", GIT_CONFIG_KEY_1: "safe.directory", GIT_CONFIG_VALUE_1: "*",
    GIT_CONFIG_KEY_2: "init.defaultRefFormat", GIT_CONFIG_VALUE_2: "reftable"
  });
  assert.match(out, /commit: .*不是核对过的提交，没有使用 \/ False/);
  assert.match(out, /digest: .*和核对过的不一样，没有使用 \/ False/);
  assert.match(out, /first: saved\r?\nnow: True\r?\nadded: False\r?\nagain: saved \/ True \/ 1\r?\nmissing: False\r?\nstuck: held for good \/ True/);
  assert.deepEqual(readdirSync(join(folder, "pinned")), ["bridge"]);
  assert.deepEqual(readdirSync(join(folder, "pinned/bridge")).sort(), [".agents", ".claude-plugin", "LICENSE", "plugins"]);
  assert.equal(readFileSync(join(folder, "pinned/bridge/plugins/multi-agent-bridge/scripts/mcp.mjs"), "utf8"), "// line\n// line\n");
  const catalogue = path => JSON.parse(readFileSync(join(folder, "pinned/bridge", path), "utf8"));
  assert.deepEqual(catalogue(".agents/plugins/marketplace.json").plugins[0].source, { source: "local", path: "./plugins/multi-agent-bridge" });
  assert.equal(catalogue(".claude-plugin/marketplace.json").plugins[0].source, "./plugins/multi-agent-bridge");
});

test("rules reach both files, keep what is already there and never replace text of the user's own", () => {
  const folder = temporary(), template = readFileSync("rules/collaboration.md", "utf8").replaceAll("\r\n", "\n").trim();
  put(folder, { "rules/collaboration.md": template });
  const mine = "# 我的规则\r\n\r\n- 用中文回答\r\n\r\n## 其他\r\n\r\n- 不要动\r\n", heading = "## Claude 与 Codex 协作";
  const filled = template.replaceAll("{{TOOL}}", folder), [head, tail] = [filled.split("\n")[0], filled.split("\n").at(-1)];
  const edited = filled.replace(`\n${tail}`, `\n- 我加的一条。\n${tail}`), stale = edited.replaceAll(folder, "D:\\old place");
  assert.ok(!filled.includes("{{") && head.startsWith("<!-- codex-claude-channel:start ") && tail === "<!-- codex-claude-channel:end -->" && edited !== filled);
  const A = ".claude/CLAUDE.md", B = ".codex/AGENTS.md", override = ".codex/AGENTS.override.md", saved = ".local/share/codex-review/rules/CLAUDE.md";
  const command = filled.split("\n").find(line => line.startsWith("'@ | node ")), rule = `${heading}\n\n禁止自动送审，每次都要问我。\n`;
  const forbids = `${heading}\n\n不要运行 ${command.slice(5)}\n\n\`\`\`powershell\n${command}\n\`\`\`\n`;
  const refused = "rules-user 异常", missing = "rules 异常", ok = "rules 正常";
  const cases = {
    // name: [before, first result, last result]
    new: [{ [A]: mine }, missing, ok],
    edited: [{ [A]: edited, [B]: "# 只有别的内容\n" }, missing, ok],
    moved: [{ [A]: `# 前面 D:\\old place\\x\n\n${stale}\n紧跟在后面 D:\\old place\\x\n`, [B]: stale }, missing, ok],
    halfway: [{ [A]: edited, [B]: stale }, missing, ok],
    behind: [{ [A]: `${filled}\n这句是我写在后面的。\n` }, missing, ok],
    bom: [{ [A]: `\uFEFF${stale}\n`, [B]: edited }, missing, ok],
    windows: [{ [A]: mine + stale.replaceAll("\n", "\r\n"), [B]: edited }, missing, ok],
    // Spaces and empty lines at the end are the user's too.
    spaces: [{ [A]: "# 我的  \n\n- 最后一行  \n\n \n\n", [B]: "没有换行结尾  " }, missing, ok],
    // Only talks about it, so it is no section of that name.
    mentions: [{ [A]: "看“Claude 与 Codex 协作”一节。\n\nClaude 与 Codex 协作\n\n---\n" }, missing, ok],
    // An open code block in front hides nothing, and a second repair adds nothing.
    open: [{ [A]: "# 我的\n\n```bash\nnpm test\n" }, missing, ok],
    emptied: [{ [A]: "", [saved]: `# 以前的规则\n\n${filled}\n` }, missing, ok],
    capitals: [{ [A]: template.replaceAll("{{TOOL}}", folder.toUpperCase()), [B]: template.replaceAll("{{TOOL}}", folder.toUpperCase()) }, ok, ok],
    same: [{ [A]: `${mine}\n${edited}`, [B]: edited }, ok, ok],
    different: [{ [A]: edited, [B]: filled }, "rules-kept 注意", "rules-kept 注意"],
    // Under the same title, but not between the marks: the user's own, whatever it says about the command.
    theirs: [{ [A]: rule }, refused, refused],
    "theirs-other-level": [{ [B]: `# 开头\n\n#${rule}` }, refused, refused],
    "theirs-moved-in": [{ [A]: "   ## Claude 与 Codex 协作 ##\n\n不要自动送审。\n" }, refused, refused],
    "theirs-bold": [{ [A]: "# **Claude 与 Codex 协作**\r\n\r\n不要自动送审。\r\n" }, refused, refused],
    "theirs-underlined": [{ [A]: "开头\n\nClaude 与 Codex 协作\n---\n\n不要自动送审。\n" }, refused, refused],
    "theirs-underlined-too": [{ [B]: "__Claude 与 Codex 协作__  \r\n===\r\n不要自动送审。\r\n" }, refused, refused],
    "theirs-forbids": [{ [A]: forbids }, refused, refused],
    "theirs-forbids-both": [{ [A]: forbids, [B]: forbids }, refused, refused],
    "theirs-beside-ours": [{ [A]: `${filled}\n\n${rule}`, [B]: filled }, refused, refused],
    "no-command": [{ [A]: filled.replace(command, ""), [B]: filled }, refused, refused],
    "command-off": [{ [A]: filled.replace(command, `# ${command}`), [B]: filled }, refused, refused],
    "no-end": [{ [A]: filled.replace(`\n${tail}`, ""), [B]: filled }, refused, refused],
    "no-start": [{ [A]: filled.replace(`${head}\n`, ""), [B]: filled }, refused, refused],
    twice: [{ [A]: `${filled}\n\n${filled}\n`, [B]: filled }, refused, refused],
    override: [{ [A]: filled, [B]: filled, [override]: "# 临时的规则\n" }, refused, refused],
    "empty-override": [{ [A]: filled, [B]: filled, [override]: "\n" }, ok, ok],
    "read-only": [{ [A]: mine }, missing, missing],
    linked: [{ "rules.md": mine }, missing, ok],
  };
  for (const [name, [before]] of Object.entries(cases)) put(join(folder, name), before);
  chmodSync(join(folder, "read-only", A), 0o444);
  for (const file of [A, B]) { mkdirSync(dirname(join(folder, "linked", file)), { recursive: true }); linkSync(join(folder, "linked/rules.md"), join(folder, "linked", file)); }
  const out = run(folder, [...files, ...rules, ...checks, "Repair-Channel"], String.raw`
$constants={${constants}}
function Get-Program {}
foreach($name in '${Object.keys(cases).join("','")}'){
  $env:USERPROFILE=Join-Path $PSScriptRoot $name; . $constants; $Stamp='test'
  $first=Test-Rules
  # Also when something asks for the step although the check did not, and more than once.
  $said=''
  foreach($again in 1..2){ try{ $said+=Repair-Channel @('rules') *>&1 | Out-String -Width 2000 }catch{ $said+=$_.Exception.Message } }
  $last=Test-Rules
  "$name $($first.Id) $($first.State) $($last.Id) $($last.State)|$($last.Detail)|$($said -replace '\s+',' ')"
}
$held=Open-Held $ClaudeRules; $now=Test-Rules; $held.Dispose()
"busy $($now.Id) $($now.State)|$($now.Detail)|"
`);
  const lines = out.split(/\r?\n/).map(line => line.split("|")), busy = lines.pop(), at = (name, file) => existsSync(join(folder, name, file)) ? readFileSync(join(folder, name, file), "utf8") : null;
  const [detail, said] = [1, 2].map(n => Object.fromEntries(lines.map(line => [line[0].split(" ")[0], line[n]])));
  assert.deepEqual(lines.map(([result]) => result), Object.entries(cases).map(([name, [, first, last]]) => `${name} ${first} ${last}`));
  assert.equal(at("new", B), `${filled}\n`);
  assert.equal(at("new", A), `${mine}\r\n${filled.replaceAll("\n", "\r\n")}\r\n`, "added at the end, in the file's own line endings");
  assert.equal(at("new", `${A}.bak-channel-test`), mine);
  assert.equal(at("edited", A), edited); assert.equal(at("edited", B), `# 只有别的内容\n\n${edited}\n`, "the other side's own additions come along");
  assert.equal(at("moved", A), `# 前面 D:\\old place\\x\n\n${edited}\n紧跟在后面 D:\\old place\\x\n`, "nothing outside the marks follows a move"); assert.equal(at("moved", B), edited);
  assert.equal(at("behind", B), `${filled}\n`, "what stands behind the marks stays on its side"); assert.equal(at("bom", A), `\uFEFF${edited}\n`); assert.equal(at("windows", A), mine + edited.replaceAll("\n", "\r\n"));
  assert.equal(at("open", A), `${cases.open[0][A]}\n${filled}\n`);
  assert.equal(at("spaces", A), `${cases.spaces[0][A]}\n${filled}\n`, "not a byte of the user's is lost"); assert.equal(at("spaces", B), `${cases.spaces[0][B]}\n\n${filled}\n`);
  assert.match(said.emptied, /没有内容，先从备份恢复整份规则/); assert.equal(at("emptied", A), `# 以前的规则\n\n${filled}\n`);
  for (const [name, [before, first, last]] of Object.entries(cases)) {
    // Nothing but a missing or misplaced block of this project is ever written.
    if (first === last) for (const file of name === "read-only" ? [A] : [A, B]) assert.equal(at(name, file), before[file] ?? null, `${name} ${file}`);
    assert.ok(!readdirSync(join(folder, name), { recursive: true }).some(file => file.includes(".new-")), `${name}: a half-finished file stays`);
  }
  for (const name of ["new", "capitals"]) assert.equal(detail[name], "都在，内容相同");
  for (const name of ["edited", "same"]) assert.match(detail[name], /和自带的写法不一样.*只核对了送审命令还在/, "says what it did not judge");
  for (const [name, reason] of [["theirs-forbids", /已经有另一套“Claude 与 Codex 协作”/], ["command-off", /送审命令不见了或者被改过/], ["no-end", /标记对不上/]]) assert.match(detail[name], reason);
  assert.equal(busy[0], refused.replace(/^/, "busy ")); assert.match(busy[1], /CLAUDE\.md .*现在读不出来，没有改动/);
  // One file under three names stays one file, and gets the block once.
  assert.equal(at("linked", "rules.md"), `${mine}\r\n${filled.replaceAll("\n", "\r\n")}\r\n`); assert.equal(at("linked", `${A}.bak-channel-test`), mine);
  assert.equal(new Set(["rules.md", A, B].map(file => statSync(join(folder, "linked", file), { bigint: true }).ino)).size, 1);
  assert.ok(said["read-only"].includes(join(folder, "read-only", A.replace("/", "\\")) + " 写不进去"));
  chmodSync(join(folder, "read-only", A), 0o644);
});

test("a newer version is worth a note, not knowing of one is no fault, and a script that cannot run is", () => {
  const folder = temporary(), digest = text => createHash("sha256").update(text).digest("hex"), both = text => ({ "a.txt": digest(text), "b.txt": digest(text) });
  put(folder, Object.fromEntries([0, 1, 4].map(code => [`${code}/codex-review/scripts/update.mjs`, `console.log("答复 ${code}"); process.exitCode = ${code};`])));
  put(folder, { [manifest]: { version: "1.0.0" }, "pinned/before-update-1-1/a.txt": "old", "cut/codex-review/scripts/update.mjs": "const half = (", "alone/codex-review/scripts/update.mjs": 'import "./update-state.mjs";', "empty/codex-review/scripts/update.mjs": "", "slow/codex-review/scripts/update.mjs": "setTimeout(() => {}, 60000);" });
  // What an update leaves here while it is at work: what every file was and what it will be, and where the original ones are.
  const note = more => ({ from: "1.0.0", to: "1.1.0", head: "", commit: "", kept: "before-update-1-1", before: both("old"), after: both("new"), ...more });
  const mixed = "原来的文件都在 .+\\\\pinned\\\\before-update-1-1 再更新一次，会先换回原来的，再换成新版：双击“更新\\.cmd”", lost = "原来的文件不在了，换不回去 请重新下载整个项目，放到一个新的文件夹，从那里安装，这个文件夹先留着。";
  // Its files, what is written down, and what that comes to. One that is all of one version is fine, whoever put it right.
  const marks = [["new", "old", note(), mixed], ["new", "old", note({ kept: "before-update-gone" }), lost], ["new", "old", note({ kept: undefined }), lost], ["new", "old", "{", lost], ["new", "old", "", lost], ["old", "new", note(), lost], ["new", "new", note()], ["old", "old", note()], ["mine", "old", note({ kept: "before-update-gone" }), lost],
    // Another program keeps what is written down to itself, so nobody can tell yet.
    ["new", "old", note(), "那份记录 pinned\\\\update-unfinished\\.json 现在读不了，多半是有程序正在用它 过一会儿再检查一次。$", "held"]];
  marks.forEach(([, , mark], n) => put(folder, { [`marks/${n}.json`]: mark }));
  const out = run(folder, [...files, "New-Result", ...updating, "Test-Version"], String.raw`
. {${constants}}
${unfinished}
$ask=(Get-Item function:Invoke-Program).ScriptBlock; function Invoke-Program($path,$arguments,$seconds){ & $ask $path $arguments $(if($n -eq 'slow'){2}else{$seconds}) }
foreach($n in '0','1','4','cut','alone','empty','slow'){ $OpenerSource="$PSScriptRoot\$n"; $r=Test-Version ${literal(process.execPath)}; "$($r.Id) $($r.State) $($r.Detail) $($r.Advice)" }
$r=Test-Version ''; "$($r.Id) $($r.State) $($r.Detail) "
$OpenerSource="$PSScriptRoot\0"; $n=0
foreach($line in '${marks.map(([a, b, , , how = ""]) => `${a} ${b} ${how}`).join("','")}'){
  $a,$b,$how=$line -split ' '; [IO.File]::WriteAllText("$Here\a.txt",$a); [IO.File]::WriteAllText("$Here\b.txt",$b); [IO.File]::Copy("$Here\marks\$n.json","$Here\$Unfinished",$true); $n++
  $held=if($how){ Open-Held "$Here\$Unfinished" }; $r=Test-Version ${literal(process.execPath)}; "$($r.Id) $($r.State) $($r.Detail) $($r.Advice)"; if($held){ $held.Dispose() }
}
[IO.File]::WriteAllText("$Here\$Unfinished",'{"before":{"更新.cmd":"","check-channel.ps1":"","a.txt":"","b.txt":""},"after":{"检查通道.cmd":"","c.txt":""}}'); (Get-UpdateNote $Here).Names -join ' '
`).split(/\r?\n/);
  assert.equal(out[0], "version 正常 答复 0 "); assert.match(out[2], /^version 注意 答复 4 双击“更新\.cmd”/);
  // Those of the extension come from the same folder, so nothing is installed from there.
  for (const [n, why] of [[1, /它说的是：答复 1$/], [3, /它说的是：SyntaxError: /], [4, /它说的是：Error \[ERR_MODULE_NOT_FOUND\]: /], [5, /它说的是：$/]]) { assert.match(out[n], /^version-user 异常 \d+\.\d+\.\d+，但是里面的脚本运行不了，文件可能不完整，没有改动 请重新下载/); assert.match(out[n], why); }
  for (const n of [6, 7]) assert.match(out[n], /^version 正常 \d+\.\d+\.\d+。没有查 GitHub 上有没有更新的 *$/);
  // Nothing is installed from a mixture either.
  marks.forEach(([, , mark, said], n) => assert.match(out[8 + n].trim(), said ? new RegExp(`^version-user 异常 \\d+\\.\\d+\\.\\d+，但是上次更新没有换完，里面新旧混在一起，没有改动。${said}`) : /^version 正常 答复 0$/, `${n} ${JSON.stringify(mark)}`));
  // As they go back: last the script that can read what is written down, and right before it what starts it.
  assert.match(out.at(-1), /^([abc]\.txt ){3}((更新|检查通道)\.cmd ){2}check-channel\.ps1$/);
});

test("nothing is installed from a folder with a file missing", () => {
  const from = script.indexOf("$needed = @("), end = script.indexOf("\nif ($needed | ", from), folder = temporary(); assert.ok(from > 0 && end > from);
  const named = run(folder, [], `$Here=$PSScriptRoot; ${constants.slice(constants.indexOf("$OpenerSource = "), constants.indexOf("$Section = "))}\n${script.slice(from, end)}\n$needed`).split(/\r?\n/).map(path => path.slice(folder.length + 1).replaceAll("\\", "/")).sort();
  // Everything that gets installed or run from here.
  const all = ["plugin", "section", "shim", "rules"].flatMap(top => readdirSync(top, { recursive: true, withFileTypes: true }).filter(entry => entry.isFile()).map(entry => `${entry.parentPath}/${entry.name}`.replaceAll("\\", "/"))).filter(name => !/\.test\.|README\.md$/.test(name)).sort();
  assert.deepEqual(named, all);
  // Not from the middle of an update either, and that is what it says then.
  const tool = join(folder, "tool"), home = join(folder, "home"), mark = text => createHash("sha256").update(text).digest("hex"), note = kept => ({ from: "1.0.0", to: "1.1.0", head: "", commit: "", kept, before: { "a.txt": mark("old"), "b.txt": "" }, after: { "a.txt": mark("new"), "b.txt": "x" } });
  put(tool, { "check-channel.ps1": readFileSync("check-channel.ps1"), [manifest]: { version: "1.0.0" }, "a.txt": "new", "pinned/before-update-1/a.txt": "old" }); mkdirSync(home);
  for (const [kept, said] of [["", /^工具文件夹不完整，没有做任何改动。请重新下载整个项目/], ["before-update-1", /^\d+\.\d+\.\d+，但是上次更新没有换完，里面新旧混在一起，没有改动。原来的文件都在 [^]+再更新一次/], ["before-update-2", /^\d+\.\d+\.\d+，但是上次更新没有换完，[^]+请重新下载整个项目，放到一个新的文件夹/]]) {
    if (kept) put(tool, { "pinned/update-unfinished.json": note(kept) });
    const before = contents(tool), { status, stdout, stderr } = program(tool, home, "-Repair"); assert.equal(status, 2, stdout + stderr); assert.match(stdout, said); assert.deepEqual(contents(tool), before);
  }
});

// A place to update from, and folders of every kind that somebody can have. Every step says what is in the way.
const names = ["a.txt", "m.txt", "z.txt", "说明.md", "added.txt", "run.log", "gone.txt"], [OLD, NEW] = ["1.0.0", "1.10.0"];
const release = (version, text = version, later = version === OLD ? "old\n" : "new\n") => ({ [manifest]: { version }, "check-channel.ps1": text, ".gitignore": "*.log\n/pinned/\n", ".gitattributes": "* text=auto eol=lf\n", "same.txt": "same\n", "更新.cmd": text, "both.txt": later, "zz.txt": later, ...version === NEW ? { "later.txt": text } : {}, ...version === OLD ? {} : { "sub/deep.txt": text }, ...Object.fromEntries(names.filter(name => version === OLD ? !/added|run/.test(name) : name !== "gone.txt").map(name => [name, `${text}\n`])) });
function hubs() {
  const folder = temporary(), git = execFileSync("where.exe", ["git.exe"], { encoding: "utf8" }).split(/\r?\n/)[0];
  const at = (place, ...args) => execFileSync(git, ["-c", "user.name=test", "-c", "user.email=test@example.invalid", "-c", "core.safecrlf=false", ...args], { cwd: join(folder, place), env: plain, encoding: "utf8", windowsHide: true }).trim();
  const publish = (version, text, ...tag) => {
    if (version !== OLD) rmSync(join(folder, "hub/gone.txt"), { force: true });
    put(join(folder, "hub"), release(version, text)); at("hub", "add", "--force", "."); at("hub", "commit", "--quiet", "-m", text);
    if (tag.length) at("hub", "tag", ...tag, `v${version}`);
  };
  const clone = (...all) => all.forEach(name => at(".", "clone", "--quiet", "hub", name)), shallow = (...all) => all.forEach(name => at(".", "clone", "--quiet", "--no-local", "--depth", "1", "hub", name));
  mkdirSync(join(folder, "hub")); at("hub", "init", "--quiet", "--initial-branch=main"); publish(OLD, OLD, "--no-sign");
  return { folder, git, at, publish, clone, shallow, text: (...name) => readFileSync(join(folder, ...name), "utf8") };
}
// The two versions that come later. The main branch goes on after them, and not every tag is a release.
function later({ at, publish, clone }) {
  publish("1.9.0", "1.9.0", "--annotate", "--no-sign", "-m", "x"); publish(NEW, NEW, "--no-sign"); clone("released"); publish(NEW, "unreleased"); clone("hub wrong", "hub none");
  for (const odd of ["v1.99.0-beta", "v1.99", "x1.99.0"]) at("hub", "tag", "--no-sign", odd);
  at("hub wrong", "tag", "--no-sign", "v2.0.0"); at("hub none", "tag", "--delete", "v1.0.0", "v1.9.0", "v1.10.0");
}
function play({ folder, git }, steps) {
  // To Git, every folder here but GitHub's belongs to another account of Windows.
  put(folder, { "steps.json": steps.map(([name, how]) => ({ name, ...how })), "git.config": `[user]\n\tname = test\n\temail = test@example.invalid\n[safe]\n${["hub", "hub wrong", "hub none"].flatMap(name => ["", "/.git"].map(end => `\tdirectory = "${join(folder, name).replaceAll("\\", "/")}${end}"\n`)).join("")}` });
  const out = run(folder, [...files, ...updating], String.raw`
. {${constants}}
${unfinished}
$Diff='diff','-z','--name-only','--no-renames'; $WorkMark='made-by-update.txt'
function Get-Program { ${literal(git)} }
# Shorter, but not nothing: a scanner of the computer can have a file open that was just written.
function Start-Sleep { [Threading.Thread]::Sleep(300); if($step['saves'] -and $held[0].CanWrite){ $bytes=[Text.Encoding]::UTF8.GetBytes($step['saves']); $held[0].SetLength(0); $held[0].Write($bytes,0,$bytes.Length); $held[0].Dispose() } }
Set-Alias git ${literal(git)}
$look=(Get-Item function:Get-Digest).ScriptBlock
function Get-Digest($path){ if($step['blind'] -and $path.EndsWith($step['blind'])){ return '?' }; & $look $path; if($slip -and $path -eq $slip){ [IO.File]::WriteAllText($path,'刚改的') } }
$switch=(Get-Item function:Switch-File).ScriptBlock
function Switch-File($from,$to,$keep,$was){
  $isIt={ param($what) $what -and $keep -and $isGoing -and $to.EndsWith($what) }
  if(& $isIt $step['torn']){ [IO.File]::Copy($to,$keep); [IO.File]::WriteAllText($to,'1.1'); if($step['isShut']){ $script:held+=Open-Held $to }; throw 'There is not enough space on the disk.' }
  if(& $isIt $step['before']){ foreach($one in $step['edit']){ [IO.File]::WriteAllText("$Place\$one",'刚改的') } }
  if((& $isIt $step['before']) -and $step['commit']){ $null=& ${literal(git)} -c "safe.directory=$($Place.Replace('\','/'))" -C $Place commit --quiet --allow-empty -m mine }
  $slip=if(& $isIt $step['slip']){ $to } # Saved right after it was looked at, and right before it is replaced.
  & $switch $from $to $keep $was; [IO.File]::AppendAllText("$PSScriptRoot\$(if($isGoing){'moves'}else{'backs'}).txt",$to+[char]10)
  if(& $isIt $step['later']){ $script:held+=Open-Held $to }
  if(& $isIt $step['stop']){ $null=$inner.BeginStop($null,$null); [Threading.Thread]::Sleep(500) }
}
$undo=(Get-Item function:Undo-Update).ScriptBlock
function Undo-Update($place){ $isGoing=$false; & $undo $place }
function Start-Update { $new=if($step['from']){ "$PSScriptRoot\$($step['from'])" }else{ Save-Release $step['to'] }; $script:Here=$new; $script:Stamp+='b'; $isGoing=$true; Update-Place $Place }
$n=0
foreach($step in ConvertFrom-JsonText (Read-Text "$PSScriptRoot\steps.json")){
  $n++; $Stamp='{0:00}' -f $n; $Place=$Here="$PSScriptRoot\$($step['name'])"; $Pinned="$Here\pinned"; $Repository="$PSScriptRoot\$(if($step['hub']){$step['hub']}else{'hub'})"
  $held=@(if($step['held']){ Open-Held "$Here\$($step['held'])" $(if($step['share']){$step['share']}else{'Read'}) 'OpenOrCreate' $(if($step['saves']){'ReadWrite'}else{'Read'}) })
  if($step['lock']){ [IO.File]::WriteAllText("$Here\$($step['lock'])",'') }
  if($step['sealed']){ [IO.File]::SetAttributes("$Here\$($step['sealed'])",'ReadOnly') }
  if($step['write']){ foreach($one in $step['write'].Keys){ $file="$Place\$one"; $null=[IO.Directory]::CreateDirectory((Split-Path $file)); [IO.File]::WriteAllText($file,$step['write'][$one]) } }
  if($step['git']){ $null=& ${literal(git)} -c "safe.directory=$($Place.Replace('\','/'))" -C $Place $step['git'] }
  if($step['aside']){ [IO.File]::WriteAllText("$((Get-ChildItem -LiteralPath $Pinned -Filter 'before-update-*').FullName)\$($step['aside'])",'上次留的') }
  if($step['isLost']){ $lost=(Get-ChildItem -LiteralPath $Pinned -Filter 'before-update-*').FullName; [IO.Directory]::Move($lost,"$Place\aside") }
  if($step['isFound']){ [IO.Directory]::Move("$Place\aside",$lost) }
  '=='; $said=$null
  # Ctrl+C ends a pipeline like this too: what is in a finally still runs, and what is in a catch does not.
  if($step['stop']){ $inner=[powershell]::Create([Management.Automation.RunspaceMode]'CurrentRunspace'); $null=$inner.AddScript('Start-Update'); try{ $null=$inner.Invoke() }catch{ if("$($inner.InvocationStateInfo.State)" -ne 'Stopped'){ $_.Exception.Message } } }
  else{ try{ Start-Update }catch{ $said=$_.Exception.GetBaseException().Message; $said -replace '\s+',' ' } }
  Remove-WorkFolder "$Pinned\update-$('{0:00}' -f $n)-$PID"
  "-- $([bool](Get-Unfinished $Place)) $(@('${names.join("','")}' | ForEach-Object { if(!(Test-Path -LiteralPath "$Place\$_")){'-'}else{ try{ $t=(Read-Text "$Place\$_").Trim(); if($t){ $t }else{ '空' } }catch{'?'} } }) -join ',')"
  # The one of 1.0.0 would install a mixture.
  if((Get-Unfinished $Place) -and ('check-channel.ps1','更新.cmd' | Where-Object { (Read-Text "$Place\$_") -ceq '${OLD}' })){ 'the old script is back in a mixture' }
  $held | ForEach-Object { $_.Dispose() }
  if($step['lock']){ if(!(Test-Path -LiteralPath "$Place\$($step['lock'])")){ 'the lock of another Git is gone' }; [IO.File]::Delete("$Place\$($step['lock'])") }
  # The user agrees, and the command is run as it stands there.
  if($said -match '(?s)：运行 (git .+?)，再来一次'){ $null=Invoke-Expression $Matches[1] }
}
`, { GIT_CONFIG_GLOBAL: join(folder, "git.config"), GIT_TEST_ASSUME_DIFFERENT_OWNER: "1" }, 600).replaceAll("\r\n", "\n").split(/^==\n/m).slice(1);
  assert.equal(out.length, steps.length);
  steps.forEach(([name, how, said, state, isMixed = false], n) => {
    const [text, half, now, rest] = /^([^]*)\n-- (True|False) (.*)\n*([^]*)$/.exec(`\n${out[n]}`).slice(1), of = `${n} ${name} ${JSON.stringify(how)}: ${out[n]}`;
    // One word stands for a folder in which every file is of that version.
    const whole = state.includes(",") ? state : names.map(file => file === "gone.txt" ? (state === OLD ? state : "-") : /added|run/.test(file) && state === OLD ? "-" : state).join();
    assert.match(text.trim(), said, of); assert.equal(now, whole, of); assert.equal(half, isMixed ? "True" : "False", of); assert.equal(rest.trim(), "", of);
    assert.equal(/还没有换完/.test(text), Boolean(how.stop), of);
  });
  return out;
}
const yes = /从 1\.0\.0 更新到了 1\.10\.0，换下来的文件留在 .+\\pinned\\before-update-.+。\nTrue$/, back = /^换文件的时候停下了。.+。已经换过的都换回去了。有程序正在用/, wrong = /标着 2\.0\.0 的那一版，里面写的不是这个版本号，没有使用/, offline = /^从 GitHub 下载没有成功。.*Git 说的是：.*nowhere/, cut = /^ *还没有换完，文件夹里新旧混在一起。原来的文件都在 .+before-update-.+。再更新一次，会先换回原来的，再换成新版。$/;
const gone = /^上次更新没有换完，文件夹里新旧混在一起。后来又用 Git 换过版本，不能自动换回去。原来的文件都在 .+before-update-/, first = / *上次更新没有换完，先换回了原来的 1\.0\.0。/, both = new RegExp(`^${first.source}\n${yes.source}`);
const kept = (folder, name) => existsSync(join(folder, name, "pinned")) ? readdirSync(join(folder, name, "pinned")).filter(entry => /^(before-)?update/.test(entry)).map(entry => entry.replace(/-\d+b?-\d+$/, "")) : [];

test("an update takes a clone to a released version, and leaves alone what the user has in it", () => {
  const all = hubs(), { folder, at, text, clone, shallow } = all;
  clone("clone", "fork", "it's changed", "staged", "index", "ignored", "own", "offline", "busy", "head", "locked", "one", "wrong", "none", "meanwhile", "same", "commit", "stopped", "last", "reset", "blocked", "by hand", "early", "wip", "add", "all", "thin", "flagged", "pulled"); shallow("cut", "cut later", "cut wip");
  // The user may have cloned a fork, or a mirror that is gone by now.
  at("fork", "checkout", "--quiet", "--detach"); at("fork", "remote", "set-url", "origin", join(folder, "gone"));
  put(join(folder, "clone"), { "我的.txt": "mine" }); put(join(folder, "it's changed"), { "说明.md": "我改过\n", "我的.txt": "mine", "a.txt": "也改过" }); rmSync(join(folder, "it's changed/z.txt"));
  put(join(folder, "staged"), { "m.txt": "staged" }); at("staged", "add", "."); put(join(folder, "staged"), { "m.txt": "1.0.0\n" });
  // Set aside for the next commit, and nowhere else any more. The new version has a file of that name.
  put(join(folder, "index"), { "added.txt": "mine" }); at("index", "add", "."); rmSync(join(folder, "index/added.txt"));
  put(join(folder, "ignored"), { "run.log": "我的记录" }); at("own", "commit", "--quiet", "--allow-empty", "-m", "mine");
  put(join(folder, "blocked"), { "added.txt/mine.txt": "mine" });
  // Left out on purpose, and Git is told not to miss it.
  at("thin", "update-index", "--skip-worktree", "gone.txt"); rmSync(join(folder, "thin/gone.txt")); at("flagged", "update-index", "--skip-worktree", "a.txt");
  later(all); clone("ahead"); shallow("cut ahead"); assert.equal(at("cut ahead", "rev-list", "--count", "HEAD"), "1"); const newest = at("hub", "rev-parse", "v1.10.0^{commit}");
  const middle = at("hub", "rev-parse", "v1.9.0^{commit}"), half = "1.10.0,1.10.0,1.0.0,1.0.0,1.10.0,-,-", held = "m.txt", more = /除了 1\.10\.0，后面还有别的提交，所以没有换，也没有接着安装。要装里面现有的内容，双击“安装或修复\.cmd”/;
  play(all, [
    // folder, how it is called and what is in its way, what it says, what the files say afterwards, whether they are a mixture
    ["clone", {}, yes, NEW], ["fork", {}, yes, NEW], ["clone", {}, /^False$/, NEW],
    ["it's changed", {}, /有改动还没有提交，所以没有动：a\.txt、z\.txt、说明\.md。/, "也改过,1.0.0,-,我改过,-,-,1.0.0"], ["it's changed", {}, yes, NEW],
    ["staged", {}, /有改动还没有提交，所以没有动：m\.txt。/, OLD], ["staged", {}, yes, NEW], ["index", {}, /有改动还没有提交，所以没有动：added\.txt。/, OLD], ["index", {}, yes, NEW],
    ["ignored", {}, /已经有你自己的东西了，所以没有动：run\.log。/, "1.0.0,1.0.0,1.0.0,1.0.0,-,我的记录,1.0.0"], ["blocked", {}, /已经有你自己的东西了，所以没有动：added\.txt。/, "1.0.0,1.0.0,1.0.0,1.0.0,空,-,1.0.0"],
    ["own", {}, /和 GitHub 上的 1\.10\.0 接不上，多半是里面有你自己的提交/, OLD], ["ahead", {}, more, "unreleased"], ["ahead", { git: ["commit", "--quiet", "--allow-empty", "-m", "mine"] }, more, "unreleased"], ["cut ahead", {}, more, "unreleased"],
    // Cloned with the last commit alone, as an AI likes to do. Another Git can be at work in it, and its lock is not ours to take away.
    ["cut", { lock: ".git/shallow.lock" }, yes, NEW],
    ["busy", { held }, back, OLD], ["busy", {}, yes, NEW], ["head", { lock: ".git/HEAD.lock" }, back, OLD], ["head", {}, yes, NEW], ["locked", { lock: ".git/index.lock" }, back, OLD], ["locked", {}, yes, NEW],
    ["one", { to: "1.9.0" }, /从 1\.0\.0 更新到了 1\.9\.0/, "1.9.0"], ["released", { to: "1.9.0" }, /已经是更新的 1\.10\.0，所以没有换，也没有接着安装/, NEW], ["one", { to: "1.5.0" }, /^GitHub 上没有发布过 1\.5\.0$/, "1.9.0"],
    ["wrong", { hub: "hub wrong" }, wrong, OLD], ["none", { hub: "hub none" }, /^GitHub 上还没有发布过版本$/, OLD], ["offline", { hub: "nowhere" }, offline, OLD],
    // The user goes on working while it is at it: in a file that is none of its business, in one that is, and with Git.
    ["same", { before: "a.txt", edit: ["same.txt"], held }, back, OLD], ["meanwhile", { before: "a.txt", edit: ["z.txt"] }, /z\.txt：它刚刚又被改过。已经换过的都换回去了/, "1.0.0,1.0.0,刚改的,1.0.0,-,-,1.0.0"], ["commit", { before: "a.txt", commit: true }, back, OLD],
    // Somebody presses Ctrl+C. What was there comes back without a network, and an AI can have put it right with Git as well.
    ["stopped", { stop: "m.txt" }, cut, half, true], ["stopped", { hub: "nowhere" }, new RegExp(`^${first.source}\n${offline.source.slice(1)}`), OLD], ["stopped", {}, yes, NEW],
    // Every file is there already, only Git does not know of it.
    ["last", { stop: "plugin.json" }, cut, NEW], ["last", {}, yes, NEW],
    ["reset", { stop: "m.txt" }, cut, half, true], ["reset", { stop: "m.txt" }, new RegExp(`^${first.source}\n${cut.source.slice(1)}`), half, true], ["reset", { git: ["reset", "--quiet", "--hard", "HEAD"], stop: "m.txt" }, new RegExp(`^${first.source}\n${cut.source.slice(1)}`), half, true],
    ["reset", { git: ["reset", "--quiet", "--soft", middle] }, gone, half, true], ["reset", { git: ["reset", "--quiet", "--hard", middle] }, gone, "1.9.0", true], ["reset", { git: ["clean", "--quiet", "--force", "-d"] }, /^从 1\.9\.0 更新到了 1\.10\.0/, NEW],
    ["pulled", { stop: "m.txt" }, cut, half, true], ["pulled", { git: ["-c", "alias.up=!git fetch --quiet && git reset --quiet --hard origin/main", "up"] }, more, "unreleased"],
    // The same in a clone with the last commit alone, where nothing says what came before it.
    ["cut later", { to: "1.9.0", stop: "m.txt" }, cut, half.replaceAll(NEW, "1.9.0"), true], ["cut later", { git: ["-c", "alias.to=!git fetch --quiet --depth 1 origin v1.10.0 && git reset --quiet --hard FETCH_HEAD", "to"] }, /^False$/, NEW],
    ["cut wip", { stop: "m.txt" }, cut, half, true], ["cut wip", { git: ["-c", "alias.all=!git add --all && git commit --quiet -m wip", "all"] }, gone, half, true],
    // Git does not see what became of a file that it was told to overlook.
    ["flagged", { stop: "m.txt" }, cut, half, true], ["flagged", { git: ["stash", "--quiet", "--include-untracked"] }, both, NEW],
    // To Git a new file is nothing changed. Left behind, it would be in the way of the version after that.
    ["early", { to: "1.9.0", stop: "m.txt" }, cut, half.replaceAll(NEW, "1.9.0"), true], ["early", { git: ["checkout", "--quiet", "--", "."] }, both, NEW],
    // An AI that finds something not yet committed may commit it, or set it aside for that, and what the user did meanwhile with it.
    ["wip", { stop: "m.txt" }, cut, half, true], ["wip", { git: ["commit", "--quiet", "--all", "-m", "wip"] }, gone, half, true], ["wip", { git: ["reset", "--quiet", "--hard", "HEAD~1"] }, both, NEW],
    ["all", { stop: "m.txt" }, cut, half, true], ["all", { git: ["add", "--all"] }, both, NEW],
    ["add", { stop: "m.txt" }, cut, half, true], ["add", { write: { "z.txt": "我的\n" }, git: ["add", "z.txt"] }, new RegExp(`^${first.source}\n这个文件夹里有改动还没有提交，所以没有动：z\\.txt。`), "1.0.0,1.0.0,我的,1.0.0,-,-,1.0.0"], ["add", {}, yes, NEW],
    ["thin", {}, yes, NEW],
    // From a folder of its own, for a version that cannot update itself yet. That folder stays as it is.
    ["by hand", { from: "released" }, yes, NEW], ["by hand", { from: "released" }, /^False$/, NEW], ["one", { from: "it's changed" }, /从 1\.9\.0 更新到了 1\.10\.0/, NEW], ["none", { from: "same" }, /^-Into 要从用 git clone 下载、没有改动过的文件夹里运行$/, OLD],
  ]);
  for (const name of ["clone", "fork", "it's changed", "staged", "index", "cut", "busy", "head", "locked", "stopped", "last", "by hand", "one", "released", "reset", "early", "wip", "add", "all", "thin", "flagged", "cut later"]) { assert.equal(at(name, "rev-parse", "HEAD"), newest, name); assert.equal(at(name, "status", "--porcelain", "--untracked-files=no"), "", name); }
  for (const name of ["offline", "wrong", "none", "own", "ignored"]) { assert.equal(at(name, "status", "--porcelain", "--untracked-files=no"), "", name); assert.deepEqual(kept(folder, name), [], name); }
  assert.equal(at("clone", "rev-parse", "--abbrev-ref", "HEAD"), "main"); assert.equal(text("clone", "我的.txt"), "mine"); assert.equal(text("it's changed", "我的.txt"), "mine");
  // What was put away with the printed command is all there.
  assert.equal(at("it's changed", "show", "stash@{0}:a.txt"), "也改过"); assert.equal(at("it's changed", "show", "stash@{0}:说明.md"), "我改过"); assert.equal(at("staged", "show", "stash@{0}^2:m.txt"), "staged"); assert.equal(at("index", "show", "stash@{0}^2:added.txt"), "mine"); assert.equal(at("add", "show", "stash@{0}^2:z.txt"), "我的");
  assert.match(text("same", "same.txt"), /刚改的/); assert.equal(at("same", "status", "--porcelain", "--untracked-files=no"), "M same.txt"); assert.equal(at("commit", "log", "-1", "--format=%s"), "mine"); assert.equal(at("commit", "status", "--porcelain"), "");
  for (const name of ["busy", "last"]) assert.deepEqual(kept(folder, name), ["before-update"], name); assert.deepEqual(kept(folder, "meanwhile"), []);
});

test("an update takes an unpacked ZIP to a released version, and nothing the user changed is lost", () => {
  const all = hubs(), { folder, text } = all, mine = { "说明.md": "我改过\n", "我的.txt": "mine" }, held = "m.txt";
  for (const name of ["", " busy", " shared", " locked", " full", " torn", " stuck", " sealed", " seal back", " cut", " last", " held", " lost", " edit", " slip", " again", " after", " offline", " wrong", " folder", " link", " file", " left", " none", " late", " blind", " twice", " over", " next", " note", " unread"].map(end => `zip${end}`)) put(join(folder, name), { ...release(OLD), ...mine, "pinned/plugin/a.txt": "kept" });
  put(join(folder, "zip folder"), { "added.txt/mine.txt": "mine" }); put(join(folder, "zip file"), { "sub": "mine" }); mkdirSync(join(folder, "elsewhere")); symlinkSync(join(folder, "elsewhere"), join(folder, "zip link/sub"), "junction");
  // Only what has the mark was made here.
  put(join(folder, "zip left/pinned"), { "update-20260101-000000-1/made-by-update.txt": "", "update-20260101-000000-1/new/x": "", "update-20260101-000000-2/x": "mine" });
  put(join(folder, "zip none"), { [manifest]: "{" }); put(join(folder, "zip unread"), { "check-channel.ps1": NEW, "更新.cmd": NEW, "pinned/update-unfinished.json": "{" });
  later(all); put(join(folder, "zip newer"), release(NEW)); put(join(folder, "zip exact"), { ...release(NEW), ...{ "我的.txt": "mine" } }); put(join(folder, "zip mine"), { ...release(NEW), "a.txt": "也改过" });
  // Nobody can tell whose a file is that the new version no longer has, so it stays.
  const over = "1.10.0,1.10.0,1.10.0,1.10.0,1.10.0,1.10.0,1.0.0", old = "1.0.0,1.0.0,1.0.0,我改过,-,-,1.0.0", half = "1.10.0,1.10.0,1.0.0,我改过,1.10.0,-,1.0.0", now = / *有文件写到一半，或者在这中间又被改过，那一份留在 .+before-update-.+，名字后面多了 \.now。/;
  const taken = what => new RegExp(`^新版的文件要放的地方已经有你自己的东西了，所以没有动：${what}。把它们改个名字或者移到别处`), lost = /^上次更新没有换完，文件夹里新旧混在一起。原来的文件不在了，换不回去：[^。]*a\.txt[^。]*。请重新下载整个项目，放到一个新的文件夹/;
  // The whole of a newer download, unpacked on top of everything. The main branch has gone on a little since that version.
  const download = version => Object.fromEntries(Object.entries(release(version)).filter(([name]) => !name.startsWith(".")).map(([name, what]) => [name, typeof what === "string" ? what : JSON.stringify(what)])), main = { ...download(NEW), "说明.md": "主分支", "run.log": `${NEW}\n` };
  play(all, [
    ["zip", {}, yes, over], ["zip", {}, /^False$/, over], ["zip newer", { to: "1.9.0" }, /已经是更新的 1\.10\.0，所以没有换，也没有接着安装/, NEW], ["zip exact", {}, /^False$/, NEW],
    ["zip mine", {}, /写的是 1\.10\.0，但是有文件和发布的不一样：a\.txt，所以没有换，也没有接着安装/, "也改过,1.10.0,1.10.0,1.10.0,1.10.0,1.10.0,-"], ["zip none", {}, / 里没有协作通道补丁，或者文件不完整，没有动。先看看是不是在有“安装或修复\.cmd”的那个文件夹里运行的，是的话，请重新下载整个项目$/, old],
    ["zip busy", { held }, back, old], ["zip busy", {}, yes, over], ["zip locked", { held, share: "None" }, /^这几个文件现在读不了，多半是有程序正在用，所以没有动：m\.txt。/, "1.0.0,?,1.0.0,我改过,-,-,1.0.0"], ["zip shared", { held, share: "ReadWrite" }, yes, over],
    ["zip sealed", { sealed: "a.txt" }, yes, over], ["zip seal back", { sealed: "a.txt", held }, back, old], ["zip folder", {}, taken("added\\.txt"), "1.0.0,1.0.0,1.0.0,我改过,空,-,1.0.0"], ["zip link", {}, taken("sub"), old], ["zip file", {}, taken("sub"), old],
    // The disk is full by the time the second one is written. The third time nobody can even look at what came of it.
    ["zip full", { torn: held }, new RegExp(`^${now.source}\n${back.source.slice(1)}`), old], ["zip full", {}, yes, over],
    ["zip torn", { torn: held, isShut: true }, /^换文件的时候停下了。m\.txt：.+。这几个文件没能换回去：m\.txt，原来的都在 .+before-update-/, "1.0.0,?,1.0.0,我改过,-,-,1.0.0", true], ["zip torn", {}, new RegExp(`^${now.source}\n${both.source.slice(1)}`), over],
    // One that was replaced is in use by the time it should go back.
    ["zip stuck", { held, later: "a.txt" }, /^换文件的时候停下了。m\.txt：.+。这几个文件没能换回去：a\.txt，原来的都在 .+before-update-/, "?,1.0.0,1.0.0,我改过,-,-,1.0.0", true],
    ["zip stuck", { held }, new RegExp(`^${first.source}\n${back.source.slice(1)}`), old], ["zip stuck", {}, yes, over],
    // Somebody presses Ctrl+C. What was there comes back without a network, and also when the version cannot be read any more.
    ["zip cut", { stop: held }, cut, half, true], ["zip cut", { hub: "nowhere" }, new RegExp(`^${first.source}\n${offline.source.slice(1)}`), old], ["zip cut", { stop: held }, cut, half, true], ["zip cut", {}, both, over],
    // Every file is there already. And one that came with it cannot be looked at, so nobody can say that it is gone again.
    ["zip last", { stop: "plugin.json" }, cut, over], ["zip last", {}, /^False$/, over],
    ["zip held", { stop: held }, cut, half, true], ["zip held", { held: "added.txt", share: "None" }, /^上次更新没有换完，文件夹里新旧混在一起。这几个文件没能换回去：added\.txt，原来的都在 .+before-update-/, "1.0.0,1.0.0,1.0.0,我改过,?,-,1.0.0", true], ["zip held", {}, both, over],
    ["zip lost", { stop: held }, cut, half, true], ["zip lost", { isLost: true, write: { [manifest]: "{" } }, lost, half, true], ["zip lost", { isFound: true, write: { [manifest]: JSON.stringify({ version: OLD }) } }, both, over],
    // A program holds it, saves it and lets go of it, all while it is being tried. And then nobody can look at it, nor at the original.
    ["zip late", { held, saves: "刚存的" }, /^换文件的时候停下了。m\.txt：它刚刚又被改过。已经换过的都换回去了/, "1.0.0,刚存的,1.0.0,我改过,-,-,1.0.0"],
    ["zip blind", { stop: held }, cut, half, true], ["zip blind", { blind: "a.txt" }, /^上次更新没有换完，文件夹里新旧混在一起。这几个文件没能换回去：a\.txt，原来的都在 .+before-update-/, "1.10.0,1.0.0,1.0.0,我改过,-,-,1.0.0", true], ["zip blind", {}, both, over],
    // Changed again, after an earlier change was put beside the original. And the same twice, for nothing may come of it.
    ["zip twice", { stop: held }, cut, half, true], ["zip twice", { aside: "a.txt.now", write: { "a.txt": "又改的" } }, new RegExp(`^${now.source}\n${both.source.slice(1)}`), over],
    ["zip over", { stop: held }, cut, half, true], ...[main, {}].map(write => ["zip over", { write }, /^上次更新没有换完，文件夹里新旧混在一起。原来的文件不在了，换不回去：[^。]*z\.txt[^。]*。请重新下载整个项目，放到一个新的文件夹/, "1.10.0,1.10.0,1.10.0,主分支,1.10.0,1.10.0,1.0.0", true]),
    // Only the last file was missing, and a still newer download came on top. That is all of one version, but nobody can tell.
    ["zip next", { stop: "说明.md" }, cut, over, true], ["zip next", { write: download("1.11.0") }, /^上次更新没有换完，文件夹里新旧混在一起。原来的文件不在了，换不回去：plugin\/codex-review\/\.claude-plugin\/plugin\.json。请重新下载整个项目，放到一个新的文件夹/, over.replaceAll(NEW, "1.11.0"), true],
    ["zip unread", {}, /^上次更新没有换完，文件夹里新旧混在一起。原来的文件不在了，换不回去。请重新下载整个项目，放到一个新的文件夹/, old, true],
    // What is written down cannot be thrown away. Left behind, it would say later that the originals are lost.
    ["zip note", { stop: held }, cut, half, true], ["zip note", { held: "pinned/update-unfinished.json", share: "None" }, /^上次更新没有换完，文件夹里新旧混在一起。那份记录 pinned\\update-unfinished\.json 现在读不了，多半是有程序正在用它$/, half, true], ["zip note", { held: "pinned/update-unfinished.json" }, /^上次更新没有换完。文件已经没有问题，但是里面的 pinned\\update-unfinished\.json 删不掉，多半是有程序正在用它$/, old], ["zip note", {}, yes, over],
    // What the user changes meanwhile, before its turn or after it, and after an update that was cut off.
    ["zip edit", { before: "a.txt", edit: ["z.txt"] }, /z\.txt：它刚刚又被改过。已经换过的都换回去了/, "1.0.0,1.0.0,刚改的,我改过,-,-,1.0.0"],
    ["zip slip", { slip: "z.txt" }, /z\.txt：它刚刚又被改过。已经换过的都换回去了/, "1.0.0,1.0.0,刚改的,我改过,-,-,1.0.0"],
    ["zip again", { before: "z.txt", edit: ["a.txt"] }, new RegExp(`^${now.source}\n换文件的时候停下了。换好以后又不一样了：a\\.txt。已经换过的都换回去了`), old],
    ["zip after", { stop: held }, cut, half, true], ["zip after", { write: { "a.txt": "后改的", "z.txt": "后改的", "run.log": "后加的" }, hub: "nowhere" }, new RegExp(`^${now.source}\n${first.source}\n${offline.source.slice(1)}`), "1.0.0,1.0.0,后改的,我改过,-,后加的,1.0.0"],
    ["zip wrong", { hub: "hub wrong" }, wrong, old], ["zip wrong", { from: "zip exact" }, /^-Into 要从用 git clone 下载、没有改动过的文件夹里运行$/, old], ["zip offline", { hub: "nowhere" }, offline, old], ["zip left", { hub: "nowhere" }, offline, old],
  ]);
  const inKept = (name, file) => readdirSync(join(folder, name, "pinned")).filter(entry => entry.startsWith("before-update-")).map(entry => existsSync(join(folder, name, "pinned", entry, file)) ? text(name, "pinned", entry, file).trim() : "-");
  for (const name of ["zip", "zip busy", "zip shared", "zip sealed", "zip stuck", "zip cut", "zip last", "zip held", "zip lost", "zip blind", "zip note"]) {
    assert.deepEqual(kept(folder, name), ["before-update"], name); assert.deepEqual([inKept(name, "说明.md"), inKept(name, "a.txt"), inKept(name, "gone.txt"), inKept(name, "same.txt")], [["我改过"], ["1.0.0"], ["-"], ["-"]], name);
    assert.deepEqual([text(name, "我的.txt"), text(name, "pinned/plugin/a.txt"), text(name, "sub/deep.txt"), JSON.parse(text(name, manifest)).version], ["mine", "kept", NEW, NEW], name);
  }
  for (const name of ["zip locked", "zip seal back", "zip folder", "zip link", "zip file", "zip edit", "zip slip", "zip late", "zip wrong", "zip offline", "zip newer", "zip exact", "zip mine", "zip none"]) assert.deepEqual(kept(folder, name), [], name);
  assert.deepEqual([kept(folder, "zip full"), inKept("zip full", "m.txt.now"), inKept("zip full", "m.txt")], [["before-update", "before-update"], ["1.1", "-"], ["-", "1.0.0"]]); for (const [name, what] of [["zip after", "后改的"], ["zip again", "刚改的"]]) assert.deepEqual([kept(folder, name), inKept(name, "a.txt.now"), inKept(name, "a.txt")], [["before-update"], [what], ["-"]], name);
  assert.deepEqual([kept(folder, "zip twice"), inKept("zip twice", "a.txt.now"), inKept("zip twice", "a.txt.now2"), inKept("zip twice", "a.txt")], [["before-update", "before-update"], ["上次留的", "-"], ["又改的", "-"], ["-", "1.0.0"]]); for (const name of ["zip over", "zip next"]) assert.deepEqual([kept(folder, name), inKept(name, "a.txt")], [["before-update", "update-unfinished.json"], ["1.0.0"]], name);
  assert.deepEqual(kept(folder, "zip left"), ["update-20260101"]); assert.equal(text("zip left/pinned/update-20260101-000000-2/x"), "mine"); assert.deepEqual(readdirSync(join(folder, "elsewhere")), []); assert.equal(text("zip folder/added.txt/mine.txt"), "mine");
  for (const name of ["zip sealed", "zip seal back"]) { assert.equal(statSync(join(folder, name, "a.txt")).mode & 0o200, 0, name); chmodSync(join(folder, name, "a.txt"), 0o644); }
  // The script comes first and goes back last, for an old one would install a mixture. The version comes last.
  const moved = (file, name) => text(file).split("\n").filter(path => path.startsWith(join(folder, `${name}\\`))).map(path => path.slice(join(folder, `${name}\\`).length).replaceAll("\\", "/")), moves = moved("moves.txt", "zip");
  assert.deepEqual([...moves.slice(0, 2), moves.at(-1)], ["check-channel.ps1", "更新.cmd", manifest]); assert.ok(moves.length > names.length); assert.deepEqual([moved("backs.txt", "zip busy").length, moved("backs.txt", "zip busy").at(-1)], [4, "check-channel.ps1"]); assert.equal(moved("backs.txt", "zip busy").at(-2), "更新.cmd");
});

test("an update says how far it came: nothing changed, only the folder, or all of it", () => {
  const from = script.indexOf("if ($Into) {"), block = script.slice(from, script.indexOf("\n$needed = ", from)).replace(/\bexit (?=[$\d])/g, "return ");
  assert.equal(block.match(/\breturn [$\d]/g).length, 6); assert.ok(!/\bexit\s/i.test(block));
  const mixed = "文件夹里新旧混在一起，没有接着安装。再更新一次，会先换回原来的，再换成新版。", stopped = "更新中途停下了，没有接着安装。再更新一次试试。", cases = [
    // The new version, putting itself into a folder. These numbers never change, for older versions go by them.
    ["new", 0, 0, 0, "", "D:\\x"], ["same", 0, 0, 3, "这个文件夹里已经正好是 1.2.0，没有换文件。", "D:\\x"], ["failed", 0, 0, 2, "没有更新。x。", "D:\\x"], ["half", 0, 0, 1, "没有更新。x。", "D:\\x"],
    // The old version. What the folder is like, what the new one said, what the installation said, what comes of it and what it says.
    ["new", 0, 0, 0], ["new", 0, 1, 1, "安装没有全部完成，有的部分可能已经换了，以上面最后的检查结果为准"], ["new", 0, 2, 1, "还没有开始安装，两个应用用的还是以前装的"], ["new", 3, 0, 0], ["new", 3, 1, 1], ["new", 3, 2, 2],
    // Nothing is installed when the folder is not what it should be, whatever the new version said.
    ["new", 2, 0, 2], ["half", 1, 0, 1, mixed], ["half", 0, 0, 1, mixed], ["half", 2, 0, 1], ["offline", 0, 0, 2, "没有更新。x。"],
    // Something ended the new version from outside, and it could not say anything.
    ["half", -1, 0, 1, mixed], ["new", -1, 0, 2, stopped], ["new", 1, 0, 2, stopped],
    // What was cut off is undone, and that was a version that cannot update itself.
    ["old", 2, 0, 2, "文件夹里现在是原来的 1.0.0，它自己不会更新。再来的时候，照 https://github.com/JiPaiFan1109/codex-claude-channel-patch 上“更新”里写给 1.0.0 的三条命令做。"],
  ];
  const out = run(temporary(), [], String.raw`
$Here='D:\here'; $Pinned='D:\here\pinned'; $Stamp='x'; $Repository='https://github.com/JiPaiFan1109/codex-claude-channel-patch.git'; $ClaudePlugins=@{opener=@{Version='1.2.0'}}
function Get-RealPath($path){ "really $path" }
function Enter-Turn { Write-Host 'turn' }
function Exit-Turn { Write-Host 'over' }
function Get-Unfinished($place){ $folder -eq 'half' }
function Read-Text($path){ if($folder -eq 'old'){ 'function Update-RulePlace' } else { '[switch]$Update,' } }
function Remove-WorkFolder($path){ Write-Host "cleared $($path.Replace([string]$PID,'1'))" }
function Save-Release($wanted){ Write-Host "wanted [$wanted]"; if($folder -eq 'offline'){ throw 'x。' }; 'D:\new' }
function Update-Place($place){ Write-Host "placed in $place"; if($folder -in 'half','failed'){ throw 'x。' }; $folder -eq 'new' }
function powershell.exe { Write-Host "started $($args[4..9])"; $global:LASTEXITCODE=[int]$(if($args -contains '-Repair'){$last}else{$first}) }
function Start-It { ${block}
'went on' }
foreach($line in '${cases.map(([folder, first, last, , , into = ""]) => [folder, first, last, into, first ? "" : "v1.2.0"].join()).join("','")}'){ $folder,$first,$last,$Into,$To=$line -split ','; $Update=!$Into; (Start-It 6>&1) -join ' / ' }
`).split(/\r?\n/);
  cases.forEach(([folder, first, last, expected, said = "", into], n) => {
    const at = `${folder} ${first} ${last}: ${out[n]}`;
    if (into) { assert.equal(out[n], ["turn", `placed in really ${into}`, "over", ...said ? [said] : [], expected].join(" / "), at); return; }
    const isOffline = folder === "offline", isPlaced = folder === "new" && [0, 3].includes(first), warning = expected === 1 && isPlaced && first === 0;
    const steps = ["从 GitHub 取协作通道补丁的新版…", "turn", `wanted [${first ? "" : "1.2.0"}]`, "over", isOffline ? said : "started D:\\new\\check-channel.ps1 -Into D:\\here", "cleared D:\\here\\pinned\\update-x-1"];
    if (isPlaced) steps.push("started D:\\here\\check-channel.ps1 -Repair"); else if (said && !isOffline) steps.push(said); if (warning) steps.push("", `这个文件夹里已经换成新版，但是${said}。照上面的说明处理好，再双击“安装或修复.cmd”，会接着装。`);
    assert.equal(out[n], [...steps, expected].join(" / "), at);
  });
});

test("the whole program brings a clone and an unpacked ZIP of this project to a newer version", () => {
  const folder = temporary(), home = join(folder, "home"), hub = join(folder, "hub", `${new URL(REPOSITORY).pathname}.git`), at = (place, ...args) => execFileSync("git", ["-c", "user.name=test", "-c", "user.email=test@example.invalid", "-c", "core.safecrlf=false", "-c", "core.longpaths=true", ...args], { cwd: place, env: plain, encoding: "utf8", windowsHide: true }).trim();
  // GitHub is a folder here, by a rule of the user's own. There this project comes out twice, with two numbers it does not have yet.
  put(home, { ".codex/config.toml": "", ".gitconfig": `[url "${join(folder, "hub").replaceAll("\\", "/")}/"]\n\tinsteadOf = https://github.com/\n` }); mkdirSync(hub, { recursive: true });
  for (const top of readdirSync(".", { withFileTypes: true }).filter(({ name }) => ![".git", "work", "pinned"].includes(name))) {
    const all = top.isFile() ? [top.name] : readdirSync(top.name, { recursive: true, withFileTypes: true }).filter(entry => entry.isFile()).map(entry => join(entry.parentPath, entry.name));
    put(hub, Object.fromEntries(all.map(name => [name, readFileSync(name)])));
  }
  at(hub, "init", "--quiet", "--initial-branch=main");
  for (const version of ["9.1.0", "9.2.0"]) {
    for (const name of [manifest, "check-channel.ps1", "plugin/codex-review/scripts/update-state.mjs"]) writeFileSync(join(hub, name), readFileSync(name, "utf8").replaceAll(VERSION, version));
    at(hub, "add", "--all"); at(hub, "commit", "--quiet", "-m", version); at(hub, "tag", "--no-sign", `v${version}`);
  }
  const zip = "zip [1] it's";
  for (const [name, version] of [["clone", "9.1.0"], [zip, "9.1.0"], ["new", "9.2.0"]]) at(folder, "clone", "--quiet", "--branch", `v${version}`, hub, name);
  rmSync(join(folder, zip, ".git"), { recursive: true, force: true }); put(join(folder, zip), { "我的.txt": "mine" });
  const isNew = name => { for (const file of at(hub, "ls-files", "-z").split("\0").filter(Boolean)) assert.ok(readFileSync(join(folder, name, file)).equals(readFileSync(join(hub, file))), `${name}: ${file}`); return JSON.parse(readFileSync(join(folder, name, manifest), "utf8")).version; };
  const start = (name, code, ...args) => { const { status, stdout, stderr } = program(join(folder, name), home, ...args); assert.equal(status, code, stdout + stderr); return stdout; };
  // The apps are missing here, so that is as far as it gets.
  const door = /还不能安装，没有做任何改动。先处理好：[^]*Claude 桌面版/, placed = /从 9\.1\.0 更新到了 9\.2\.0，换下来的文件留在 /;
  const first = start("clone", 1, "-Update"); assert.match(first, placed); assert.match(first, door); assert.match(first, /这个文件夹里已经换成新版，但是还没有开始安装，两个应用用的还是以前装的。/);
  assert.equal(isNew("clone"), "9.2.0"); assert.equal(at(join(folder, "clone"), "rev-parse", "HEAD"), at(hub, "rev-parse", "HEAD")); assert.equal(at(join(folder, "clone"), "status", "--porcelain"), "");
  // It asked the same place whether there is something newer.
  assert.match(first, /协作通道补丁：9\.2\.0，是最新的/);
  // By the new version alone, for one that cannot do it itself. Nothing is installed then.
  const second = start("new", 0, "-Into", join(folder, zip)); assert.match(second, placed); assert.ok(!door.test(second)); assert.equal(isNew(zip), "9.2.0"); assert.equal(readFileSync(join(folder, zip, "我的.txt"), "utf8"), "mine");
  // Where PowerShell ends up when it is opened in that folder.
  assert.match(start("new", 2, "-Into", dirname(powershell)), /里没有协作通道补丁，或者文件不完整，没有动。文件夹的名字或路径里有方括号的，把 -Into 后面的点换成它的完整路径/);
  assert.match(start("new", 3, "-Into", join(folder, zip)), /已经正好是 9\.2\.0/); assert.equal(at(join(folder, "new"), "status", "--porcelain"), "");
  assert.match(start(zip, 2, "-Update", "-To", "v9.1.0"), /没有更新。这个文件夹里已经是更新的 9\.2\.0，所以没有换/);
  for (const name of ["clone", zip]) assert.deepEqual(readdirSync(join(folder, name, "pinned")).map(entry => entry.replace(/-\d.*/, "")), ["before-update"], name);
});

test("plugins that the user added to a downloaded folder are not moved away with it", () => {
  const folder = temporary(), bridge = "pinned/multi-agent-bridge-2.1.1", market = (...names) => ({ plugins: names.map(name => ({ name, source: `./plugins/${name}` })) }), own = "multi-agent-bridge";
  const cases = {
    none: {}, whole: { [`${bridge}/plugins/${own}/x`]: "", [`${bridge}/plugins/mine/x`]: "" }, changed: { [`${bridge}/plugins/${own}/more/x`]: "", [`${bridge}/.claude-plugin/marketplace.json`]: market(own), "pinned/codex-plugin-cc-1.0.6/plugins/codex/x": "" },
    folder: { [`${bridge}/plugins/${own}/x`]: "", [`${bridge}/plugins/mine/x`]: "" }, listed: { [`${bridge}/.claude-plugin/marketplace.json`]: market(own, "mine") },
    "listed for Codex": { [`${bridge}/.agents/plugins/marketplace.json`]: market("mine") }, official: { "pinned/codex-plugin-cc-1.0.6/plugins/mine/x": "" }
  };
  for (const [name, entries] of Object.entries(cases)) put(join(folder, name), { "here.txt": "", ...entries });
  const out = run(folder, [...files, "New-Result", "Get-Added", "Test-Channel", "Save-AllUpstream"], String.raw`
function Test-Upstream { $name -eq 'whole' }
function Test-Damaged { $true }
foreach($one in 'Get-Program','Get-CodexSettings','Test-Version','Test-Rules','Test-OldData'){ Set-Item "function:$one" { } }
function Write-Host {}
function Save-Upstream($Item){ $script:saved+=Split-Path $Item.Folder -Leaf }
foreach($name in '${Object.keys(cases).join("','")}'){
  . {${constants.replace("$Here=$PSScriptRoot", '$Here="$PSScriptRoot\\$name"')}}
  $r=Test-Channel | Where-Object Id -like 'pinned*'; $saved=@(); $said=''; try{ Save-AllUpstream }catch{ $said=$_.Exception.Message }
  "$name|$($r.Id) $($r.State)|$($r.Detail)|$saved|$said|$($r.Advice)"
}
`).split(/\r?\n/).map(line => line.split("|"));
  const both = "multi-agent-bridge-2.1.1 codex-plugin-cc-1.0.6";
  assert.deepEqual(out.map(([name, result, , saved]) => [name, result, saved]), [["none", "pinned 异常", both], ["whole", "pinned 正常", ""], ["changed", "pinned 异常", both], ...["folder", "listed", "listed for Codex", "official"].map(name => [name, "pinned-user 异常", ""])]);
  for (const [name, , detail, , said, advice] of out.slice(3)) { assert.match(advice, /两份 marketplace\.json 里也去掉它/); assert.match(detail, /另外加了别的插件（mine），.*没有改动$/, name); assert.match(said, /另外加了别的插件（mine），.*没有动。先把它们移到别的文件夹$/, name); }
});

test("every place names the same version, and a change of what gets installed comes with a new one", () => {
  const market = JSON.parse(readFileSync("plugin/.claude-plugin/marketplace.json", "utf8")), { version } = JSON.parse(readFileSync("plugin/codex-review/.claude-plugin/plugin.json", "utf8"));
  assert.ok(script.includes(`$Opener = '${market.plugins[0].name}@${market.name}'`));
  assert.ok(script.includes(`Key = $Opener; Version = '${version}'`));
  assert.equal(VERSION, version); assert.equal(/^## (\S+)/m.exec(readFileSync("CHANGELOG.md", "utf8"))?.[1], version);
  assert.ok(readFileSync("RESTORE.md", "utf8").includes(`Claude 复核扩展 ${version}，`));
  assert.ok(script.includes(`$Repository = '${REPOSITORY}.git'`)); assert.ok(readFileSync("README.md", "utf8").includes(REPOSITORY));
  // Others only hear of a change that has a version of its own.
  const git = (...args) => spawnSync("git", args, { encoding: "utf8", windowsHide: true }).stdout?.trim();
  if (git("tag", "--list", `v${version}`)) assert.equal(git("diff", "--name-only", `v${version}`, "--", "check-channel.ps1", "*.cmd", "plugin", "rules", "section", "shim", ":!*.test.*"), "", `these changed after ${version} was published, so a new version is due`);
  assert.ok(!/marketplace', 'remove'(?!, '(?:openai-codex', '--scope', 'user|keeveeg)')/.test(script), "no other source is ever removed");
});

test("the rules point at the files this project installs", () => {
  const rules = readFileSync("rules/collaboration.md", "utf8").replaceAll("\r\n", "\n");
  assert.ok(rules.includes("$HOME\\.claude\\codex-claude-channel\\codex-review\\scripts\\ask-claude.mjs"));
  assert.ok(script.includes("Join-Path $ClaudeHome 'codex-claude-channel'"));
  assert.match(rules, /^<!-- codex-claude-channel:start .+-->\n## Claude 与 Codex 协作\n[^]*\n<!-- codex-claude-channel:end -->\n$/m);
  for (const [, name] of rules.matchAll(/\{\{TOOL\}\}\\([^`]+)`/g)) assert.ok(existsSync(name), name);
});

// No disk is full here, but a locked part of the new file stops the copying halfway as well.
test("a file that an update could not replace is as it was, or the original one is kept", () => {
  const folder = temporary();
  const out = run(folder, ["Get-Digest", "Switch-File"], String.raw`
function Start-Sleep { [Threading.Thread]::Sleep(50) }
foreach($share in 'ReadWrite','Read'){
  $here="$PSScriptRoot\$share"; $null=[IO.Directory]::CreateDirectory($here); [IO.File]::WriteAllText("$here\old",'the original one'); [IO.File]::WriteAllText("$here\new",'what comes instead'); $was=Get-Digest "$here\old"
  $held=Open-Held "$here\old" $share; $lock=Open-Held "$here\new" 'ReadWrite, Delete' 'Open' 'ReadWrite'; $lock.Lock(0,4)
  $said=try{ Switch-File "$here\new" "$here\old" "$here\kept" $was; 'done' }catch{ 'stopped' }
  $lock.Unlock(0,4); $lock.Dispose(); $held.Dispose()
  "$said, as it was: $((Get-Digest "$here\old") -ceq $was), kept: $(if([IO.File]::Exists("$here\kept")){ [IO.File]::ReadAllText("$here\kept") }else{ 'no' })"
}
`);
  assert.deepEqual(out.split(/\r?\n/), ["stopped, as it was: False, kept: the original one", "stopped, as it was: True, kept: no"]);
});
