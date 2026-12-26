// Runs parts of check-channel.ps1 in Windows PowerShell 5.1 with a profile folder of their own.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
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
const files = ["Test-There", "Read-Text", "ConvertFrom-JsonText", "Read-Json", "Get-Value", "Get-Keys", "Test-SamePath", "Get-TreeHash", "Test-SameTree", "Get-TreeDigest", "Backup-Beside"];
const rules = ["Get-RuleBlock", "Test-SendCommand", "Set-RuleBlock", "Update-RulePlace", "Get-ReadFault", "Restore-Rule", "Test-Rules"];
const checks = ["New-Result", "Test-OwnFolder", "Test-OwnSource", "Get-Shared", "Get-CodexShared", "Get-ProjectNote", "Get-ReplaceAdvice", "Get-PatchState", "Test-Source", "Test-Loads", "Test-Stranger", "Test-ClaudePlugin", "Get-ClaudeList", "Confirm-Loaded", "Test-Loaded", "Test-CodexFiles", "Test-CodexBridge", "Get-WindowsVariable", "Test-OldData", "Assert-Works"];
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

// Git without the user's own settings, which may ask for a signature under every commit.
const plain = { ...process.env, GIT_CONFIG_GLOBAL: "NUL" };

// The time only has to end what hangs. On a computer that is busy with something else, everything here takes several times as long.
function run(folder, names, body, env = {}, seconds = 180) {
  const file = join(folder, "test.ps1");
  writeFileSync(file, `\uFEFF$ErrorActionPreference='Stop'\n[Console]::OutputEncoding=[Text.Encoding]::UTF8\n${names.map(part).join("\n")}\n${body}`);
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
  const out = run(folder, ["New-Result", "Get-Value", "Get-PatchState", "Test-ClaudeSection", "Test-Adapter", "Test-CodexSection", "Test-Due", "Get-WindowsVariable", "Test-OldData", "Assert-Works", "Confirm-Loaded", "Test-Loaded", "Repair-Channel"], String.raw`
$ClaudeHome=$CodexHome=$PSScriptRoot;$ClaudePlugins=@{}
$LocalPlugins=$PSScriptRoot;$Desk=Join-Path $PSScriptRoot 'desk'
$Adapter='adapter';$Sidebar='sidebar';$OldData=@()
function Get-Program($name){return 'simulated'}
function Read-Json {return @{entrypoint='claude-desktop';pid=1}}
function Save-AllUpstream {}
function Get-ClaudeList {}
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
function Test-ClaudePlugin($id,$node){ if($id -ne 'claude-official'){throw $id}; New-Result $plugin[0] 'x' $plugin[1] '' '' $false (Get-PatchState $node) }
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
      if($step -eq 'claude-official'){ function Install-Official {}; function Backup-Beside {}; $ClaudePlugins=@{'claude-official'=1} }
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
  if($v.Id -ne 'adapter-unknown' -or $v.State -ne '注意' -or $v.CanReplace -or $v.Advice -match 'Replace'){throw "Exit code $($odd[0]) was taken for an answer"}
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
    // id, what is there, expected id, state, whether -Replace may change it, and what it says. A source is registered in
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
  "$($r.Id) $($r.State) $($r.CanReplace)|$($r.Detail)|$($r.Advice)"
}
`);
  const lines = out.split(/\r?\n/);
  cases.forEach(([id, now, name, state, can, said], n) => {
    assert.equal(lines[n].split("|")[0], `${name} ${state} ${can ? "True" : "False"}`, `${id} ${JSON.stringify(now)}`);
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
0..${cases.length - 1} | ForEach-Object { $env:USERPROFILE=Join-Path $PSScriptRoot "$_"; . $constants; $r=Test-CodexBridge (Read-Json "$PSScriptRoot\$_\settings.json"); "$($r.Id) $($r.State) $($r.CanReplace)" }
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
  const from = script.indexOf("$swap = @(if"), choose = script.slice(from, script.indexOf("$failure = ''", from));
  assert.ok(choose.includes("$Agreed = @{}") && choose.includes("$todo = "));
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
function Get-ClaudeList { if($fails){ , @($ClaudePlugins.Values | ForEach-Object { @{id=$_.Key;scope='user';enabled=$true;errors=@('no good')} }) } }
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
    $runs=foreach($Replace in $false,$true){
      $results=@($r); ${"$"}{0}
      if("$todo" -cne $last){ $last="$todo"; $log=@(); if($todo){ Repair-Channel $todo }; $did=$log -join ',' }
      $did
    }
    # The first download, or a patch that is due, asks for this step whatever the plugin is like.
    $log=@(); if($id -eq 'claude-official'){ Repair-Channel @('pinned') }
    "$n $fails|$($r.Id) $($r.State) $($r.CanReplace)|$($runs[0])|$($runs[1])|$($log -join ',')|$([bool]$r.Advice)"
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
    // The yes was for another version than the one that is there by now, and then for that one.
    { ...old, whole: true, seen: "1.0.4" }, { ...old, whole: true },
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
    foreach($r in $shown){ if($r.CanReplace){ if($case['seen']){ $r.Detail=$r.Detail.Replace('1.0.5',$case['seen']) }; $Agreed[($r.Id -replace '-(kept|user)$')]=$r } }
  }
  $caught=''
  try{ Repair-Channel @('codex-bridge','claude-bridge','opener','claude-official','rules') }catch{ $caught=$_.Exception.Message }
  "$caught|$([bool](Test-Path -LiteralPath $ClaudeRules))|$([bool](Test-Path -LiteralPath $CodexRules))"
}
`);
  const lines = out.split(/\r?\n/).filter(line => line.includes("|")), log = n => existsSync(join(folder, `${n}.log`)) ? readFileSync(join(folder, `${n}.log`), "utf8").replace(/^\uFEFF/, "").trim().split(/\r?\n/) : [];
  for (const n of [0, 1, 12, 16]) assert.equal(lines[n], "|True|True", `${n}`);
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
  assert.match(lines[15], /用的是你原来装的 1\.0\.5，没有改动.*\|False\|False$/); assert.ok(!/uninstall|openai/.test(log(15).join()), log(15).join());
  assert.ok(readdirSync(join(folder, "1/.claude/plugins")).some(name => name.startsWith("installed_plugins.json.bak-channel-")));
});

test("nothing is changed while something only the user can settle is open", () => {
  const folder = temporary(), good = { ".codex/config.toml": "", ".claude/CLAUDE.md": "# 我的\n" };
  const cases = [
    [{ ...good, ".claude/settings.json": "{ broken", ".claude/plugins/installed_plugins.json": "[]" }, /settings\.json、installed_plugins\.json 的内容坏了/],
    [{ ...good, ".claude/CLAUDE.md": "## Claude 与 Codex 协作\n\n禁止自动送审。\n" }, /已经有另一套“Claude 与 Codex 协作”/],
    [{ ...good, ".codex/AGENTS.md": Buffer.from([0xd6, 0xd0, 0xce, 0xc4]), ".claude/settings.json": { enabledPlugins: { "bridge-claude-codex@claude-codex-local": true } }, ".local/share/claude-codex-bridge/receipt": "x" },
      /桥接插件：装着旧版 bridge-claude-codex@claude-codex-local，两版不能同时用[^]*不是 UTF-8 编码/],
    [{ ...good, ".claude/settings.json": { enabledPlugins: { "multi-agent-bridge@keeveeg": false } } }, /桥接插件：装过，但被关掉了/],
  ];
  const list = root => readdirSync(root, { recursive: true, withFileTypes: true }).filter(entry => entry.isFile()).map(entry => join(entry.parentPath, entry.name)).sort();
  for (const [n, [entries, reason]] of cases.entries()) {
    const home = join(folder, `${n}`); put(home, entries);
    const before = list(home).map(name => [name, readFileSync(name, "latin1")]);
    const result = spawnSync(powershell, ["-NonInteractive", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", resolve("check-channel.ps1"), "-Repair", ...(n % 2 ? ["-Replace"] : [])], {
      cwd: home, encoding: "utf8", windowsHide: true, timeout: 180_000,
      env: { SystemRoot: windows, PATH: `${dirname(process.execPath)};${windows}\\System32`, PATHEXT: ".COM;.EXE;.BAT;.CMD", USERPROFILE: home, TEMP: folder, TMP: folder, LOCALAPPDATA: home, APPDATA: home, PSModulePath: join(windows, "System32/WindowsPowerShell/v1.0/Modules") }
    });
    assert.equal(result.status, 2, result.stdout + result.stderr);
    const said = result.stdout.slice(result.stdout.indexOf("还不能安装，没有做任何改动"));
    assert.match(said, reason); assert.match(said, /Claude 桌面版/);
    assert.deepEqual(list(home).filter(name => !/PowerShell|ModuleAnalysisCache/.test(name)).map(name => [name, readFileSync(name, "latin1")]), before, `${n}`);
  }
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
    "settings-old-name": [{ ".claude/settings.json": { env: { CLAUDE_CODEX_BRIDGE_STATE_DIR: join(folder, "settings-old-name", now).replaceAll("\\", "/") } } }, {}, "", [], "old 正常", "old 正常"],
    "settings-empty": [{ ".claude/settings.json": { env: { MULTI_AGENT_BRIDGE_STATE_DIR: "" } } }, {}, "", [], "old 正常", "old 正常"],
    "settings-both": [{ ".claude/settings.json": { env: { MULTI_AGENT_BRIDGE_STATE_DIR: join(folder, "settings-both", "mine") } } }, {}, "mine", [], "old 正常", "old 正常"],
    "settings-apart": [{ ".claude/settings.json": { env: { MULTI_AGENT_BRIDGE_STATE_DIR: "D:\\mine" } } }, {}, "", [], "old-user 异常", "old-user 异常"],
    "settings-old-apart": [{ ".claude/settings.json": { env: { CLAUDE_CODEX_BRIDGE_STATE_DIR: "D:\\mine" } } }, {}, "", [], "old-user 异常", "old-user 异常"],
    "settings-other": [{ ".claude/settings.json": { env: { MULTI_AGENT_BRIDGE_STATE_DIR: "D:\\mine" } } }, {}, "mine", [], "old-user 异常", "old-user 异常"],
    "settings-hides": [{ ".claude/settings.json": { env: { MULTI_AGENT_BRIDGE_STATE_DIR: "" } } }, {}, "mine", [], "old-user 异常", "old-user 异常"],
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
function Test-Loaded { New-Result 'claude-official' 'x' '异常' 'y' }
function Get-WindowsVariable($one){ if($place -and $one -eq $variable){ Join-Path $env:USERPROFILE $place } }
function Get-CimInstance { if($name -eq 'in-use'){ @{CommandLine='"node.exe" "C:\x\plugins\cache\claude-codex-local\bridge-claude-codex\1.4.0\scripts\mcp.mjs"'} } }
$variables='${Object.entries(cases).map(([name, [, , place, , , , variable = "MULTI_AGENT_BRIDGE_STATE_DIR"]]) => `${name}=${variable}=${place}`).join(",")}' -split ','
foreach($line in $variables){
  $name,$variable,$place=$line -split '='; $env:USERPROFILE=Join-Path $PSScriptRoot $name; . $constants; $Stamp='test'
  # The bridge's own code decides, so this is the real one.
  $BridgePlugin=${literal(resolve("pinned/multi-agent-bridge-2.1.1/plugins/multi-agent-bridge"))}
  $loaded=$name -notlike 'early-*'
  # Whoever runs it, the answer is the same: Claude hands the variables in its settings on to what it starts, Windows its own.
  $own=Get-Value (Read-Json $ClaudeSettings) 'env'
  $by=foreach($who in 'Claude','a terminal opened before','the user'){
    foreach($one in 'MULTI_AGENT_BRIDGE_STATE_DIR','CLAUDE_CODEX_BRIDGE_STATE_DIR','CODEX_CLAUDE_BRIDGE_STATE_DIR'){
      [Environment]::SetEnvironmentVariable($one,$(if($who -eq 'Claude' -and $null -ne (Get-Value $own $one)){ Get-Value $own $one }elseif($who -notlike '*before'){ Get-WindowsVariable $one }))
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

test("a folder that this account may not look into is of no use and stops nothing", t => {
  const folder = temporary(), theirs = join(folder, "theirs/tool/pinned/multi-agent-bridge-2.1.1");
  put(folder, { "mine/x": "", "theirs/tool/pinned/multi-agent-bridge-2.1.1/x": "", "theirs/tool/check-channel.ps1": "", ".claude/plugins/known_marketplaces.json": Object.fromEntries([["seen", join(folder, "mine")], ["hidden", theirs]].map(([name, path]) => [name, { source: { source: "directory", path }, installLocation: path }])),
    ".claude/plugins/installed_plugins.json": { plugins: Object.fromEntries([["a@seen", join(folder, "mine")], ["b@seen", theirs], ["c@hidden", join(folder, "mine")]].map(([key, installPath]) => [key, [{ scope: "user", installPath }]])) } });
  // Like the profile of another Windows account: only the system itself may look inside.
  const access = (...how) => execFileSync("icacls.exe", [join(folder, "theirs"), ...how], { stdio: "ignore", windowsHide: true });
  access("/inheritance:r", "/grant:r", "*S-1-5-18:(OI)(CI)F"); t.after(() => access("/reset", "/T", "/C"));
  const out = run(folder, [...files, ...checks], String.raw`
. {${constants}}
$theirs=${literal(theirs)}
"$(Test-OwnFolder $theirs $BridgeSource '\pinned\multi-agent-bridge-2.1.1') $(Test-OwnFolder $theirs.Replace('theirs','gone') $BridgeSource '\pinned\multi-agent-bridge-2.1.1')"
"$(Test-Source 'seen') $(Test-Source 'hidden')"
"$(Test-Loads 'a@seen') $(Test-Loads 'b@seen') $(Test-Loads 'c@hidden')"
"$((Get-TreeHash $theirs).Count) $((Get-TreeHash "$PSScriptRoot\mine").Count)"
$r=Test-CodexBridge @{ isOff=$false; plugins=@{ 'multi-agent-bridge@keeveeg'=$true }; marketplaces=@{ keeveeg=@{ type='local'; source=$theirs } } }
"$($r.Id) $($r.State)"
`);
  assert.deepEqual(out.split(/\r?\n/), ["False True", "True False", "True False False", "0 1", "codex-bridge-user 异常"]);
});

test("it stops at the door when the folder or the settings are where the channel cannot work", () => {
  const folder = temporary(), from = script.indexOf("if ($Replace -and !$Repair)"), guard = script.slice(from, script.indexOf("\nif ($Update) {", from)).replaceAll("exit 2", "return 'stopped'");
  assert.equal(guard.match(/'stopped'/g).length, 4);
  put(folder, { "plain/.claude/settings.json": { env: { OTHER: "D:\\x" } }, "same/.claude/settings.json": { env: { CLAUDE_CONFIG_DIR: join(folder, "same/.claude").replaceAll("\\", "/") } },
    "moved/.claude/settings.json": { env: { CLAUDE_CONFIG_DIR: "D:\\work" } }, "cache/.claude/settings.json": { env: { CLAUDE_CODE_PLUGIN_CACHE_DIR: "D:\\cache" } }, "codex/.claude/settings.json": { env: { CODEX_HOME: "D:\\codex" } } });
  const out = run(folder, files, String.raw`
$constants={${constants}}
function Enter { ${guard}
'entered' }
foreach($line in 'plain||','same||','moved||','cache||','codex||','plain|CLAUDE_CONFIG_DIR|D:\work','plain|CLAUDE_CODE_PLUGIN_CACHE_DIR|D:\cache','plain|CLAUDE_CODE_PLUGIN_CACHE_DIR|own','plain|CODEX_HOME|D:\codex','network||'){
  $name,$variable,$place=$line -split '\|'; $env:USERPROFILE=Join-Path $PSScriptRoot $(if($name -eq 'network'){'plain'}else{$name}); . $constants
  if($name -eq 'network'){ $Here='\\server\share\tool' }
  if($place -eq 'own'){ $place="$env:USERPROFILE\.claude\plugins\" }
  if($variable){ [Environment]::SetEnvironmentVariable($variable,$place) }
  "$line $(Enter 6>&1)"
  if($variable){ [Environment]::SetEnvironmentVariable($variable,$null) }
}
$env:USERPROFILE=Join-Path $PSScriptRoot 'plain'; . $constants
foreach($line in '-Update','-Update -To 1.2.0','-Update -To v1.2.0','-Update -To 1.2','-Update -To main','-To 1.2.0','-Repair -To 1.2.0','-Repair -Replace','-Replace'){
  $Repair=$line.Contains('-Repair'); $Replace=$line.Contains('-Replace'); $Update=$line.Contains('-Update'); $To=if($line -match '-To (.+)'){$Matches[1]}
  "$line $(Enter 6>&1)"
}
`).split(/\r?\n/);
  assert.deepEqual(out.splice(10).map(line => line.split(" ").at(-1)), ["entered", "entered", "entered", "stopped", "stopped", "stopped", "stopped", "entered", "stopped"]);
  assert.deepEqual(out.map(line => line.split(" ").at(-1)), ["entered", "entered", "stopped", "stopped", "stopped", "stopped", "stopped", "entered", "stopped", "stopped"], out.join("\n"));
  for (const n of [2, 3, 4, 5, 6, 8]) assert.match(out[n], /改到了 D:\\(work|cache|codex)。.*没有做任何改动/);
  assert.match(out[9], /网络位置.*没有做任何改动/);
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
function Test-ClaudePlugin($id){ New-Result $id 'x' '正常' 'y' '' $false 'stock' }
function Invoke-Program($path,$arguments){ if($arguments[1] -eq 'apply'){ $script:done+='patched'; return @{Code=0;Text='enabled'} }; @{Code=$answer[0];Text=$answer[1]} }
foreach($step in 'adapter','pinned'){ foreach($name in 'good','off','failed'){ $answer=$answers[$name]; $done=@(); $null=Repair-Channel @($step) *>&1; "$step $name $done" } }
`).split(/\r?\n/);
  const fine = "claude-bridge 正常 claude-official 正常 opener 正常", bad = "claude-bridge-user 异常 claude-official-user 注意 opener-user 异常", unread = ["claude-bridge", "claude-official", "opener"].map(id => `${id} 异常 node Marketplace not found`).join(" ");
  assert.deepEqual(out.slice(0, 11), Object.keys(answers).map(name => `${name} ${["off", "project", "nothing"].includes(name) ? bad : name === "errors" ? unread : fine}`));
  const kept = (name, why, advice) => [["bridge", ids[0]], ["official", ids[1]]].map(([id, key]) => `${name} claude-${id}-kept 注意 mine${why && `，但 Claude 说 ${key} 有错（${why}），可能用不了`} ${advice}`), whole = "没有核对过，一般也能用。";
  assert.deepEqual(out.splice(11, 8), [...kept("good", "", whole), ...kept("errors", "Marketplace not found", "没有核对过。"), ...kept("off", "", whole),
    "with codex@else，但 Claude 说 codex@else 有错（cache-miss），可能用不了", "with codex@other"]);
  assert.match(out[11], /^审核不受影响.*settings\.json.*known_marketplaces\.json/); assert.equal(out[12], "opener");
  assert.deepEqual(out.splice(-6), ["adapter", "pinned"].flatMap(step => [`${step} good patched`, `${step} off `, `${step} failed patched`]));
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
  // An update, a download and a repair: whatever changes something waits for its turn, and lets the next one in.
  assert.equal(script.match(/^ +Enter-Turn$/gm).length, 3); assert.equal(script.match(/finally \{ Exit-Turn \}/g).length, 3);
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
  const trap = script.slice(script.indexOf("\ntrap {"), script.indexOf("$needed = @("));
  writeFileSync(join(folder, "trap.ps1"), `\uFEFF$ErrorActionPreference='Stop'\n[Console]::OutputEncoding=[Text.Encoding]::UTF8\nfunction Read-It { [IO.File]::ReadAllText("$PSScriptRoot\\none\\x") }\n${trap}\nRead-It\n'went on'\n`);
  const result = spawnSync(powershell, ["-NonInteractive", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", join(folder, "trap.ps1")], { encoding: "utf8", windowsHide: true, timeout: 180_000 });
  assert.equal(result.status, 1); assert.match(result.stdout, /^中途出错，没有做完：[^\n]+。再来一次试试。\s*$/);
});

test("programs that cannot read their settings stop the repair, and their own words stay hidden", () => {
  const out = run(temporary(), ["New-Result", "Get-Blocker"], String.raw`
function Get-Program($name){ if($name -notin $absent){$name} }
function Invoke-Program($path){ if($path -in $dead){throw 'not a program'}; @{Code=[int]($path -in $failing);Text='bad line: secret'}}
$ok=New-Result 'rules' 'x' '异常' 'y'; $user=New-Result 'claude-bridge-user' 'a' '异常' 'b' 'c' $true; $note=New-Result 'claude-official-user' 'a' '注意' 'b' 'c'; $unread=New-Result 'codex-files' 'd' '异常' 'e' 'f'
foreach($case in @(@(),@()),@(@('claude'),@()),@(@(),@('claude','git'))){ $failing,$absent=$case; "$(@(Get-Blocker @($ok,$note) $false) -join '|')" + '.' }
$failing=$absent=@(); foreach($all in $false,$true){ "$(@(Get-Blocker @($ok,$user,$unread) $all) -join '|')." }
$dead=@('claude'); Get-Blocker @($ok) $false
`).split(/\r?\n/);
  assert.equal(out[0], "."); assert.match(out[1], /^Claude 读不出自己的设置[^|]*settings\.json[^|]*known_marketplaces\.json\.$/); assert.match(out[2], /^Git：[^|]*\|Claude 桌面版：[^|]*等它准备好\.$/);
  assert.ok(!out.join("").includes("secret"));
  assert.deepEqual(out.slice(3, 5), ["a：b。c|d：e。f.", "d：e。f."]);
  assert.match(out[5], /^Claude 桌面版：[^|]*等它准备好。[^|]*就是 claude 坏了[^|]*$/); assert.equal(out.length, 6);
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
$held=[IO.File]::Open("$from\deep\file.txt",'Open','Read','None'); $waited=0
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
  const out = run(folder, ["Test-There", "Read-Text", "Get-TreeHash", "Get-TreeDigest", "Get-Program", "Invoke-Program", "Invoke-Online", "Test-Upstream", "Move-Written", "Save-Upstream", "Write-BridgeCatalog"], String.raw`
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
$held=[IO.File]::Open($ClaudeRules,'Open','Read','None'); $now=Test-Rules; $held.Dispose()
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
  const folder = temporary();
  put(folder, Object.fromEntries([0, 1, 4].map(code => [`${code}/codex-review/scripts/update.mjs`, `console.log("答复 ${code}"); process.exitCode = ${code};`])));
  put(folder, { [manifest]: { version: "1.0.0" }, "pinned/before-update-1-1/x": "", "cut/codex-review/scripts/update.mjs": "const half = (", "alone/codex-review/scripts/update.mjs": 'import "./update-state.mjs";', "empty/codex-review/scripts/update.mjs": "", "slow/codex-review/scripts/update.mjs": "setTimeout(() => {}, 60000);" });
  const out = run(folder, [...files, "New-Result", "Invoke-Program", "Get-Unfinished", "Test-Version"], String.raw`
. {${constants}}
$ask=(Get-Item function:Invoke-Program).ScriptBlock; function Invoke-Program($path,$arguments,$seconds){ & $ask $path $arguments $(if($n -eq 'slow'){2}else{$seconds}) }
foreach($n in '0','1','4','cut','alone','empty','slow'){ $OpenerSource="$PSScriptRoot\$n"; $r=Test-Version ${literal(process.execPath)}; "$($r.Id) $($r.State) $($r.Detail) $($r.Advice)" }
$r=Test-Version ''; "$($r.Id) $($r.State) $($r.Detail) "
# What an update of an unpacked ZIP leaves here while it is at work: which version it began with, and where the original files are.
$OpenerSource="$PSScriptRoot\0"
foreach($mark in "1.0.0${"`"}nbefore-update-1-1","1.1.0${"`"}nbefore-update-1-1","1.0.0${"`"}nbefore-update-gone","1.0.0",""){ [IO.File]::WriteAllText("$PSScriptRoot\pinned\update-unfinished.txt",$mark); $r=Test-Version ${literal(process.execPath)}; "$($r.Id) $($r.State) $($r.Detail) $($r.Advice)" }
`).split(/\r?\n/);
  assert.equal(out[0], "version 正常 答复 0 "); assert.match(out[2], /^version 注意 答复 4 双击“更新\.cmd”/);
  // Those of the extension come from the same folder, so nothing is installed from there.
  for (const [n, why] of [[1, /它说的是：答复 1$/], [3, /它说的是：SyntaxError: /], [4, /它说的是：Error \[ERR_MODULE_NOT_FOUND\]: /], [5, /它说的是：$/]]) { assert.match(out[n], /^version-user 异常 \d+\.\d+\.\d+，但是里面的脚本运行不了，文件可能不完整，没有改动 请重新下载/); assert.match(out[n], why); }
  for (const n of [6, 7]) assert.match(out[n], /^version 正常 \d+\.\d+\.\d+。没有查 GitHub 上有没有更新的 *$/);
  // Nothing is installed from a mixture either. Somebody may have put it right by hand, and an update that was cut off before it changed anything takes its copy away.
  assert.match(out[8], /^version-user 异常 \d+\.\d+\.\d+，但是上次更新没有换完，里面新旧混在一起，没有改动。原来的文件都在 .+\\pinned\\before-update-1-1 再更新一次就会换完：双击“更新\.cmd”/); assert.deepEqual(out.slice(9).map(line => line.trim()), Array(4).fill("version 正常 答复 0"));
});

test("nothing is installed from a folder with a file missing", () => {
  const from = script.indexOf("$needed = @("), end = script.indexOf("\nif ($needed | ", from), folder = temporary(); assert.ok(from > 0 && end > from);
  const named = run(folder, [], `$Here=$PSScriptRoot; ${constants.slice(constants.indexOf("$OpenerSource = "), constants.indexOf("$Section = "))}\n${script.slice(from, end)}\n$needed`).split(/\r?\n/).map(path => path.slice(folder.length + 1).replaceAll("\\", "/")).sort();
  // Everything that gets installed or run from here.
  const all = ["plugin", "section", "shim", "rules"].flatMap(top => readdirSync(top, { recursive: true, withFileTypes: true }).filter(entry => entry.isFile()).map(entry => `${entry.parentPath}/${entry.name}`.replaceAll("\\", "/"))).filter(name => !/\.test\.|README\.md$/.test(name)).sort();
  assert.deepEqual(named, all);
});

test("an update takes a clone and an unpacked ZIP to a released version, and nothing the user changed is lost", () => {
  const folder = temporary(), hub = join(folder, "hub"), git = execFileSync("where.exe", ["git.exe"], { encoding: "utf8" }).split(/\r?\n/)[0];
  const at = (place, ...args) => execFileSync(git, ["-c", "user.name=test", "-c", "user.email=test@example.invalid", ...args], { cwd: join(folder, place), env: plain, encoding: "utf8", windowsHide: true }).trim();
  const names = ["a.txt", "m.txt", "z.txt", "说明.md", "added.txt", "run.log", "gone.txt"];
  const release = (version, text = version) => ({ [manifest]: { version }, "check-channel.ps1": text, ".gitignore": "*.log\n", ...Object.fromEntries(names.filter(name => version === "1.0.0" ? !/added|run/.test(name) : name !== "gone.txt").map(name => [name, `${text}\n`])) });
  const publish = (version, text, ...tag) => {
    if (version !== "1.0.0") rmSync(join(hub, "gone.txt"), { force: true });
    put(hub, release(version, text)); at("hub", "add", "--force", "."); at("hub", "commit", "--quiet", "-m", text);
    if (tag.length) at("hub", "tag", ...tag, `v${version}`);
  };
  const clone = (...all) => all.forEach(name => at(".", "clone", "--quiet", hub, name)), cut = name => at(".", "clone", "--quiet", "--no-local", "--depth", "1", hub, name);
  mkdirSync(hub); at("hub", "init", "--quiet", "--initial-branch=main"); publish("1.0.0", "1.0.0", "--no-sign");
  clone("clone", "fork", "it's changed", "staged", "ignored", "own", "offline", "busy", "head", "one", "wrong", "none"); cut("cut");
  // The user may have cloned a fork, or a mirror that is gone by now.
  at("fork", "checkout", "--quiet", "--detach"); at("fork", "remote", "set-url", "origin", join(folder, "gone"));
  // What the user did to a clone and to an unpacked ZIP, which has no records of Git.
  const mine = { "说明.md": "我改过\n", "我的.txt": "mine" };
  put(join(folder, "clone"), { "我加的.txt": "mine" }); at("clone", "add", ".");
  put(join(folder, "it's changed"), { ...mine, "a.txt": "也改过" }); rmSync(join(folder, "it's changed/z.txt"));
  put(join(folder, "staged"), { "m.txt": "staged" }); at("staged", "add", "."); put(join(folder, "staged"), { "m.txt": "1.0.0\n" });
  put(join(folder, "ignored"), { "run.log": "我的记录" }); at("own", "commit", "--quiet", "--allow-empty", "-m", "mine");
  for (const name of ["zip", "zip busy", "zip shared", "zip locked", "zip full", "zip stuck", "zip sealed", "zip cut", "zip offline", "zip wrong"]) put(join(folder, name), { ...release("1.0.0"), ...mine, "pinned/plugin/a.txt": "kept" });
  put(join(folder, "zip sealed/pinned"), { "update-20260101-000000-1/x": "", "update-2026/x": "mine" });
  publish("1.9.0", "1.9.0", "--annotate", "--no-sign", "-m", "x"); publish("1.10.0", "1.10.0", "--no-sign"); clone("released"); const newest = at("hub", "rev-parse", "HEAD");
  put(join(folder, "zip newer"), release("1.10.0"));
  // On its way to the next version. Whoever cloned it at that moment has it, and nobody else gets it.
  publish("1.10.0", "unreleased"); clone("ahead", "hub wrong", "hub none"); cut("cut ahead"); assert.equal(at("cut ahead", "rev-list", "--count", "HEAD"), "1"); for (const odd of ["v1.99.0-beta", "v1.99", "x1.99.0"]) at("hub", "tag", "--no-sign", odd);
  at("hub wrong", "tag", "--no-sign", "v2.0.0"); at("hub none", "tag", "--delete", "v1.0.0", "v1.9.0", "v1.10.0");
  // In an unpacked ZIP nobody can tell whose a file is that the new version no longer has, so it stays.
  const over = "1.10.0,1.10.0,1.10.0,1.10.0,1.10.0,1.10.0,1.0.0";
  const old = "1.0.0", held = "m.txt", yes = /从 1\.0\.0 更新到了 1\.10\.0，接着安装。\nTrue$/, back = /^换文件的时候停下了：.+已经换过的都换回去了/, mixed = /^换文件的时候停下了：.+这次换过的都换回去了，但是上次没有换完，文件夹里还是新旧混在一起，原来的都在 .+before-update-/, wrong = /标着 2\.0\.0 的那一版，里面写的不是这个版本号，没有使用/;
  const steps = [
    // folder, how it is called and what is in its way, what it says, what the files say afterwards
    ["clone", {}, yes, "1.10.0"], ["fork", {}, yes, "1.10.0"], ["clone", {}, /已经是 1\.10\.0，没有换文件。[^\n]*\nFalse$/, "1.10.0"],
    ["it's changed", {}, /有文件被改过，更新会盖掉它们，所以没有动：a\.txt、z\.txt、说明\.md。/, "也改过,1.0.0,-,我改过,-,-,1.0.0"], ["it's changed", {}, yes, "1.10.0"],
    ["staged", {}, /有文件被改过，更新会盖掉它们，所以没有动：m\.txt。/, old], ["staged", {}, yes, "1.10.0"],
    ["ignored", {}, /新版里也有同名的文件，更新会盖掉你的，所以没有动：run\.log。/, "1.0.0,1.0.0,1.0.0,1.0.0,-,我的记录,1.0.0"],
    ["own", {}, /和 GitHub 上的 1\.10\.0 接不上，多半是里面有你自己的提交/, old], ["ahead", {}, /除了 1\.10\.0，后面还有别的提交，都没有动[^]*已经是 1\.10\.0[^\n]*\nFalse$/, "unreleased"],
    // Cloned with the last commit alone, as an AI likes to do. Git locks only such a clone, and was cut off the last time.
    ["cut", { lock: ".git/shallow.lock" }, yes, "1.10.0"], ["cut ahead", {}, /除了 1\.10\.0，后面还有别的提交，都没有动[^]*已经是 1\.10\.0[^\n]*\nFalse$/, "unreleased"],
    ["busy", { held }, back, old], ["busy", {}, yes, "1.10.0"],
    // Git finds out last of all that it cannot say which commit this is now.
    ["head", { lock: ".git/HEAD.lock" }, back, old], ["head", {}, yes, "1.10.0"],
    ["one", { to: "1.9.0", held: ".git/shallow.lock" }, /从 1\.0\.0 更新到了 1\.9\.0/, "1.9.0"], ["released", { to: "1.9.0" }, /这个文件夹里是 1\.10\.0，不用换成 1\.9\.0。[^\n]*\nFalse$/, "1.10.0"], ["one", { to: "1.5.0" }, /^GitHub 上没有发布过 1\.5\.0$/, "1.9.0"],
    ["wrong", { hub: "hub wrong" }, wrong, old], ["none", { hub: "hub none" }, /^GitHub 上还没有发布过版本$/, old], ["offline", { hub: "nowhere" }, /^从 GitHub 查版本没有查成。.*Git 说的是：.*nowhere/, old],
    ["zip", {}, /原来的文件留在 [^]*从 1\.0\.0 更新到了 1\.10\.0，接着安装。\nTrue$/, over], ["zip", {}, /已经是 1\.10\.0/, over], ["zip newer", { to: "1.9.0" }, /这个文件夹里是 1\.10\.0，不用换成 1\.9\.0。[^\n]*\nFalse$/, "1.10.0"],
    ["zip busy", { held }, /^换文件的时候停下了：m\.txt：.+已经换过的都换回去了/, "1.0.0,1.0.0,1.0.0,我改过,-,-,1.0.0"], ["zip busy", {}, /原来的文件留在 [^]*从 1\.0\.0 更新到了 1\.10\.0/, over], ["zip locked", { held, share: "None" }, /m\.txt/, "1.0.0,?,1.0.0,我改过,-,-,1.0.0"],
    // The disk is full by the time the second one is written.
    ["zip full", { torn: "m.txt" }, back, "1.0.0,1.0.0,1.0.0,我改过,-,-,1.0.0"], ["zip shared", { held, share: "ReadWrite" }, yes, over], ["zip sealed", { sealed: "a.txt" }, yes, over],
    // One that was replaced is in use by the time it should go back. From then on the folder is a mixture, also when the next update puts back what it changed.
    ["zip stuck", { held, later: "a.txt", isMixed: true }, /^换文件的时候停下了：.+这几个文件没能换回去：a\.txt，原来的都在 .+before-update-/, "?,1.0.0,1.0.0,我改过,-,-,1.0.0"],
    ["zip stuck", { held, isMixed: true }, mixed, "1.10.0,1.0.0,1.0.0,我改过,-,-,1.0.0"],
    // Somebody presses Ctrl+C, and tries again before the file is free.
    ["zip cut", { stop: "m.txt" }, /^ *还没有换完，文件夹里新旧混在一起。原来的文件都在 .+before-update-.+。再更新一次就会换完$/, "1.10.0,1.10.0,1.0.0,我改过,1.10.0,-,1.0.0"],
    ["zip cut", { held: "z.txt", isMixed: true }, mixed, "1.10.0,1.10.0,1.0.0,我改过,1.10.0,-,1.0.0"],
    ["zip cut", {}, /原来的文件留在 .+before-update-.+。上次没有换完，这次更新之前的样子留在 .+before-update-[^]*从 1\.0\.0 更新到了 1\.10\.0，接着安装。\nTrue$/, over],
    ["zip wrong", { hub: "hub wrong" }, wrong, "1.0.0,1.0.0,1.0.0,我改过,-,-,1.0.0"], ["zip offline", { hub: "nowhere" }, /^从 GitHub 查版本没有查成/, "1.0.0,1.0.0,1.0.0,我改过,-,-,1.0.0"],
  ];
  // To Git, every folder here but GitHub's belongs to another account of Windows.
  put(folder, { "steps.json": steps.map(([name, how]) => ({ name, ...how })), "git.config": `[safe]\n${["hub", "hub wrong", "hub none"].flatMap(name => ["", "/.git"].map(end => `\tdirectory = "${join(folder, name).replaceAll("\\", "/")}${end}"\n`)).join("")}` });
  const out = run(folder, [...files, "Invoke-Program", "Invoke-Online", "Move-Written", "Get-Unfinished", "Get-Release", "Update-Folder", "Update-Clone", "Update-Unpacked", "Assert-PutBack"], String.raw`
. {${constants}}
function Get-Program { ${literal(git)} }
# Shorter, but not nothing: a scanner of the computer can have a file open that was just written.
function Start-Sleep { [Threading.Thread]::Sleep(300) }
Set-Alias git ${literal(git)}
$move=(Get-Item function:Move-Written).ScriptBlock
function Move-Written($from,$to){ if($step['torn'] -and $to.EndsWith($step['torn'])){ [IO.File]::WriteAllText($to,'1.1'); throw 'There is not enough space on the disk.' }
  & $move $from $to; [IO.File]::AppendAllText("$PSScriptRoot\moves.txt",$to+[char]10); if($step['later'] -and $to.EndsWith($step['later'])){ $script:held+=[IO.File]::Open($to,'Open','Read','None') }
  if($step['stop'] -and $to.EndsWith($step['stop'])){ $null=$inner.BeginStop($null,$null); [Threading.Thread]::Sleep(500) } }
$n=0
foreach($step in ConvertFrom-JsonText (Read-Text "$PSScriptRoot\steps.json")){
  $n++; $Stamp='{0:00}' -f $n; $Here="$PSScriptRoot\$($step['name'])"; $Pinned="$Here\pinned"; $Repository="$PSScriptRoot\$(if($step['hub']){$step['hub']}else{'hub'})"; $IsHalf=$false
  $held=@(if($step['held']){ [IO.File]::Open("$Here\$($step['held'])",'OpenOrCreate','Read',$(if($step['share']){$step['share']}else{'Read'})) })
  if($step['lock']){ [IO.File]::WriteAllText("$Here\$($step['lock'])",'') }
  if($step['sealed']){ [IO.File]::SetAttributes("$Here\$($step['sealed'])",'ReadOnly') }
  '=='; $said=$null
  # Ctrl+C ends a pipeline like this too: what is in a finally still runs, and what is in a catch does not.
  if($step['stop']){ $inner=[powershell]::Create([Management.Automation.RunspaceMode]'CurrentRunspace'); $null=$inner.AddScript('Update-Folder'); try{ $null=$inner.Invoke() }catch{ if("$($inner.InvocationStateInfo.State)" -ne 'Stopped'){ $_.Exception.Message } } }
  else{ try{ Update-Folder $step['to'] }catch{ $said=$_.Exception.Message; $said -replace '\s+',' ' } }
  "-- $IsHalf $(@('${[...names.slice(0, 6), "gone.txt"].join("','")}' | ForEach-Object { if(!(Test-Path -LiteralPath "$Here\$_")){'-'}else{ try{ (Read-Text "$Here\$_").Trim() }catch{'?'} } }) -join ',')"
  $held | ForEach-Object { $_.Dispose() }
  if($step['lock']){ [IO.File]::Delete("$Here\$($step['lock'])") }
  # The user agrees, and the command is run as it stands there.
  if($said -match '(?s)，运行 (.+) 还原，'){ Invoke-Expression $Matches[1] }
}
`, { GIT_CONFIG_GLOBAL: join(folder, "git.config"), GIT_TEST_ASSUME_DIFFERENT_OWNER: "1" }, 400).replaceAll("\r\n", "\n").split(/^==\n/m).slice(1);
  assert.equal(out.length, steps.length);
  steps.forEach(([name, how, said, state], n) => {
    const [text, half, now] = /^([^]*)\n-- (True|False) (.*)\n*$/.exec(out[n]).slice(1), of = `${n} ${name} ${JSON.stringify(how)}: ${out[n]}`;
    // One word stands for a folder in which every file is of that version.
    const whole = state.includes(",") ? state : names.map(file => file === "gone.txt" ? (state === "1.0.0" ? state : "-") : /added|run/.test(file) && state === "1.0.0" ? "-" : state).join();
    assert.match(text, said, of); assert.equal(now, whole, of); assert.equal(half, how.isMixed ? "True" : "False", of);
    assert.equal(/还没有换完/.test(text), Boolean(how.stop), of);
  });
  const text = (...name) => readFileSync(join(folder, ...name), "utf8"), version = name => JSON.parse(text(name, manifest)).version;
  assert.equal(text("clone", "我加的.txt"), "mine"); assert.equal(text("it's changed", "我的.txt"), "mine");
  for (const name of ["clone", "fork", "it's changed", "staged", "busy", "head", "cut", "zip", "zip busy", "zip shared", "zip sealed", "zip cut"]) { assert.equal(at(name, "rev-parse", "HEAD"), newest, name); assert.equal(at(name, "diff", "--name-only", "--diff-filter=a", "HEAD"), "", name); assert.equal(version(name), "1.10.0"); }
  for (const name of ["ignored", "own", "offline", "wrong", "none", "zip locked", "zip full", "zip stuck", "zip wrong", "zip offline"]) assert.equal(version(name), "1.0.0", name);
  // The ZIP is a clone from now on. What it was before stays next to the downloaded plugins, and nothing else does.
  const left = name => readdirSync(join(folder, name, "pinned")).map(entry => entry.replace(/-\d+-\d+$/, ""));
  for (const name of ["zip", "zip busy", "zip stuck"]) {
    const kept = readdirSync(join(folder, name, "pinned")).find(entry => entry.startsWith("before-update-"));
    assert.deepEqual(left(name), ["before-update", "plugin", ...name === "zip stuck" ? ["update-unfinished.txt"] : []]); assert.deepEqual([text(name, "pinned", kept, "说明.md"), text(name, "pinned", kept, "我的.txt"), text(name, "pinned", kept, "gone.txt"), text(name, "我的.txt"), text(name, "pinned/plugin/a.txt")], ["我改过\n", "mine", "1.0.0\n", "mine", "kept"]);
    assert.ok(!existsSync(join(folder, name, "pinned", kept, "pinned")));
  }
  for (const name of ["zip locked", "zip full", "zip wrong", "zip offline"]) assert.deepEqual(left(name), ["plugin"], name);
  assert.deepEqual(readdirSync(join(folder, "zip sealed/pinned")).filter(entry => entry.startsWith("update")), ["update-2026"]);
  // Cut off once, there are two of them in the end. What the user had is in the first, and that is the one it names every time.
  assert.deepEqual(left("zip cut"), ["before-update", "before-update", "plugin"]);
  assert.deepEqual(readdirSync(join(folder, "zip cut/pinned")).filter(entry => entry.startsWith("before")).map(entry => text("zip cut/pinned", entry, "a.txt").trim()), ["1.0.0", "1.10.0"]);
  const named = steps.flatMap(([name], n) => name === "zip cut" ? /before-update-\d+-\d+/.exec(out[n])[0] : []); assert.deepEqual(named, Array(3).fill(readdirSync(join(folder, "zip cut/pinned"))[0]));
  assert.equal(at("zip", "rev-parse", "--abbrev-ref", "HEAD"), "main");
  // If the power goes in the middle, the folder still says that it is the old version, and is not yet a clone.
  const moves = text("moves.txt").split("\n").filter(path => path.startsWith(join(folder, "zip\\"))).map(path => path.slice(join(folder, "zip\\").length).replaceAll("\\", "/"));
  assert.deepEqual(moves.slice(-3), ["check-channel.ps1", manifest, ".git"]); assert.ok(moves.length > names.length);
});

test("an update says how far it came: nothing changed, only the folder, or all of it", () => {
  const folder = temporary(), from = script.indexOf("if ($Update) {"), block = script.slice(from, script.indexOf("\nif ($DownloadOnly)", from));
  writeFileSync(join(folder, "main.ps1"), `\uFEFF$ErrorActionPreference='Stop'\n[Console]::OutputEncoding=[Text.Encoding]::UTF8\n$Here=$PSScriptRoot; $Update=$true; $To=$env:To\nfunction Enter-Turn { 'turn' | Out-Host }\nfunction Exit-Turn { 'over' | Out-Host }\n` +
    `function Update-Folder($Wanted){ "wanted [$Wanted]" | Out-Host; if($env:Folder -eq 'half'){ $script:IsHalf=$true }; if($env:Folder -in 'half','failed'){ throw 'x。' }; $env:Folder -eq 'new' }\n${block}\n`);
  writeFileSync(join(folder, "check-channel.ps1"), "param([switch]$Repair)\n\"installing $Repair\"; exit [int]$env:Code\n");
  const cases = [["new", 0, 0], ["new", 1, 1], ["new", 2, 1], ["same", 0, 0], ["same", 2, 2], ["failed", 0, 2], ["half", 0, 1]];
  for (const [Folder, Code, expected] of cases) {
    const { status, stdout } = spawnSync(powershell, ["-NonInteractive", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", join(folder, "main.ps1")], { encoding: "utf8", windowsHide: true, timeout: 180_000, env: { ...process.env, Folder, Code: `${Code}`, To: Folder === "new" ? "v1.2.0" : "" } });
    const at = `${Folder} ${Code}: ${stdout}`, isFailed = ["failed", "half"].includes(Folder);
    assert.equal(status, expected, at); assert.match(stdout, new RegExp(`turn\\s+wanted \\[${Folder === "new" ? "1.2.0" : ""}\\]\\s+over`), at);
    assert.equal(/没有更新成功。x。/.test(stdout), isFailed, at); assert.equal(/over[^]*installing True/.test(stdout), !isFailed, at);
    assert.equal(/已经换成新版，但是还没有装好/.test(stdout), Folder === "new" && Code > 0, at);
  }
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
