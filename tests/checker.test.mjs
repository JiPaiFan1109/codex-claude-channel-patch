// Runs parts of check-channel.ps1 in Windows PowerShell 5.1 with a profile folder of their own.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

const raw = readFileSync("check-channel.ps1");
const script = raw.toString("utf8").replaceAll("\r\n", "\n");
const windows = process.env.SystemRoot;
const powershell = join(windows, "System32/WindowsPowerShell/v1.0/powershell.exe");
mkdirSync("work/tmp", { recursive: true });
const temporary = () => mkdtempSync(resolve("work/tmp", "checker-"));
// Every folder and plugin the script knows, for the profile named in USERPROFILE at that moment.
const constants = script.slice(script.indexOf("$Pinned = "), script.indexOf("#region Files"));
const files = ["Read-Text", "ConvertFrom-JsonText", "Read-Json", "Get-Value", "Get-Keys", "Test-SamePath", "Get-TreeHash", "Test-SameTree", "Get-TreeDigest", "Backup-Beside"];
const rules = ["Get-RuleBlock", "Test-SendCommand", "Set-RuleBlock", "Update-RulePlace", "Get-ReadFault", "Restore-Rule", "Test-Rules"];
const checks = ["New-Result", "Test-OwnSource", "Get-Shared", "Get-CodexShared", "Get-ReplaceAdvice", "Get-PatchState", "Test-Loads", "Test-ClaudePlugin", "Test-CodexFiles", "Test-CodexBridge", "Test-OldData", "Assert-Works"];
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

function run(folder, names, body, env = {}, seconds = 40) {
  const file = join(folder, "test.ps1");
  writeFileSync(file, `\uFEFF$ErrorActionPreference='Stop'\n[Console]::OutputEncoding=[Text.Encoding]::UTF8\n${names.map(part).join("\n")}\n${body}`);
  const result = spawnSync(powershell, ["-NonInteractive", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", file], {
    cwd: folder, encoding: "utf8", windowsHide: true, timeout: seconds * 1000,
    env: {
      SystemRoot: windows, PATH: `${windows}\\System32`, USERPROFILE: folder, TEMP: folder, TMP: folder, LOCALAPPDATA: folder, APPDATA: folder,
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
foreach($file in '${resolve("check-channel.ps1")}','${resolve("tests/verify.ps1")}'){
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
  const out = run(folder, ["New-Result", "Get-Value", "Get-PatchState", "Test-ClaudeSection", "Test-Adapter", "Test-CodexSection", "Test-Due", "Test-OldData", "Assert-Works", "Repair-Channel"], String.raw`
$ClaudeHome=$CodexHome=$PSScriptRoot;$ClaudePlugins=@{}
$LocalPlugins=$PSScriptRoot;$Desk=Join-Path $PSScriptRoot 'desk'
$Adapter='adapter';$Sidebar='sidebar';$OldData=@()
function Get-Program($name){return 'simulated'}
function Read-Json {return @{entrypoint='claude-desktop';pid=1}}
function Save-AllUpstream {}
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
  // A drive that is not there any more must not end the check.
  const gone = "QXWVUJ".split("").find(letter => !existsSync(`${letter}:/`));
  const cases = [
    // id, what is there, expected id, state, whether -Replace may change it. A source is registered in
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
    ["claude-official", { source: pin, version: "1.0.6", lost: true, scopes: ["user", "project"] }, "claude-official-user", note, false],
    ["claude-official", { source: pin, version: "1.0.6", patch: "incomplete", beside: "other@openai-codex" }, "claude-official-user", note, false],
    ["claude-official", { source: pin, version: "1.0.6", patch: "different", beside: "other@openai-codex" }, "claude-official-kept", note, false],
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
    ["claude-official", { twin: "codex@elsewhere" }, "claude-official-kept", note, false],
    ["claude-official", { ghost: "codex@elsewhere" }, "claude-official-user", note, false],
    ["claude-official", { ghost: "codex@elsewhere", seen: true }, "claude-official-user", note, false],
    ["claude-official", { twin: "bridge-claude-codex@claude-codex-local" }, "claude-official", bad, false],
    ["claude-official", { near: "codex@elsewhere" }, "claude-official-user", note, false],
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
    ["claude-bridge", {}, "claude-bridge", bad, false],
    ["claude-bridge", { source: own, version: "2.1.1" }, "claude-bridge", ok, false],
    ["claude-bridge", { source: elsewhere("D"), version: "2.1.1" }, "claude-bridge", bad, false],
    ["claude-bridge", { source: elsewhere(gone), version: "2.1.1" }, "claude-bridge", bad, false],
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
    ["claude-bridge", { ghost: "multi-agent-bridge@first", twin: "multi-agent-bridge@multi-agent-local" }, "claude-bridge-kept", note, false],
    // Under a name it had before. One that is switched off does no harm.
    ["claude-bridge", { twin: "bridge-claude-codex@claude-codex-local" }, "claude-bridge-user", bad, false],
    ["claude-bridge", { source: own, version: "2.1.1", ghost: "codex-claude-desktop-bridge@codex-claude-desktop-local" }, "claude-bridge-user", bad, false],
    ["claude-bridge", { near: "bridge-claude-codex@claude-codex-local" }, "claude-bridge-user", bad, false],
    ["claude-bridge", { beside: "bridge-claude-codex@claude-codex-local" }, "claude-bridge", bad, false],
    ["opener", {}, "opener", bad, false],
    ["opener", { source: { source: "directory" }, version: "1.0.0", content: "opener" }, "opener", ok, false],
    ["opener", { source: { source: "directory" }, version: "1.0.0", content: "older" }, "opener", bad, false],
    ["opener", { twin: "codex-review@elsewhere" }, "opener-user", bad, false],
    ["opener", { near: "codex-review@elsewhere" }, "opener-user", bad, false],
    ["opener", { ghost: "codex-review@elsewhere" }, "opener-user", bad, false],
    ["opener", { source: { source: "directory" }, version: "1.0.0", content: "opener", near: "codex-review@elsewhere" }, "opener-user", bad, false],
  ];
  cases.forEach(([id, now, ...expected], n) => {
    const home = join(folder, `${n}`), name = key[id], market = name.split("@")[1], path = join(home, "installed"), channel = join(home, ".claude/codex-claude-channel");
    const source = id === "opener" && now.source ? { ...now.source, path: channel } : now.source;
    const known = now.known === undefined ? source : now.known, declared = now.declared === undefined ? source : now.declared;
    const records = now.version ? (now.scopes ?? ["user"]).map(scope => ({ scope, version: now.version, installPath: path })) : [];
    const on = now.on === undefined ? now.version && { [name]: true } : now.on === null ? {} : { [name]: now.on };
    put(home, {
      ".claude/settings.json": { enabledPlugins: { ...on, ...(now.ghost && { [now.ghost]: true }), ...(now.twin && { [now.twin]: true }) }, ...(declared && { extraKnownMarketplaces: { [market]: { source: declared } } }) },
      ".claude/plugins/installed_plugins.json": { plugins: { ...(records.length && { [name]: records }), ...(now.beside && { [now.beside]: [{ scope: "user" }] }), ...(now.near && { [now.near]: [{ scope: "project", projectPath: "D:\\x" }] }), ...(now.twin && { [now.twin]: [{ scope: "user", version: "9.9.9", installPath: join(home, "twin") }] }) } },
      ".claude/plugins/known_marketplaces.json": { ...(known && { [market]: { source: known } }), ...(now.seen && { [now.ghost.split("@")[1]]: { source: git } }), ...(now.twin && { [now.twin.split("@")[1]]: { source: now.from ?? git } }) },
      "twin/x": "",
      "patch.txt": now.patch ?? "enabled", ...(!now.before && { "downloaded.txt": "" }), ...(now.lost === "partly" && { "installed/x.txt": "x" }),
      ...(now.version && !now.lost && { [`installed/${needed[id]}`]: now.content ?? "x", "installed/.in_use/1": "", "installed/.orphaned_at": "1" }),
      ...(id === "opener" && now.content && { [`.claude/codex-claude-channel/codex-review/${needed.opener}`]: now.content }),
    });
  });
  const out = run(folder, [...files, ...checks], String.raw`
$constants={${constants}}
function Get-PatchState { Read-Text (Join-Path $env:USERPROFILE 'patch.txt') }
function Test-Upstream { Test-Path (Join-Path $env:USERPROFILE 'downloaded.txt') }
'${cases.map(([id]) => id).join(",")}' -split ',' | ForEach-Object -Begin {$n=0} {
  $env:USERPROFILE=Join-Path $PSScriptRoot "$n";$n++
  . $constants
  $r=Test-ClaudePlugin $_ 'node'
  "$($r.Id) $($r.State) $($r.CanReplace)"
}
`);
  const lines = out.split(/\r?\n/);
  cases.forEach(([id, now, name, state, can], n) => assert.equal(lines[n], `${name} ${state} ${can ? "True" : "False"}`, `${id} ${JSON.stringify(now)}`));
});

test("the same holds for the bridge in Codex", () => {
  const folder = temporary(), source = join(folder, "pinned/multi-agent-bridge-2.1.1"), name = "multi-agent-bridge@keeveeg", on = { [name]: true };
  put(source, { "plugins/multi-agent-bridge/scripts/mcp.mjs": "bridge" });
  const own = { type: "local", source: `\\\\?\\${source}` }, git = { type: "git", source: "https://example.invalid/bridge.git" }, moved = { type: "local", source: "D:\\old\\pinned\\multi-agent-bridge-2.1.1" };
  const there = { ".codex/plugins/cache/elsewhere/multi-agent-bridge/9.9.9/scripts/mcp.mjs": "x" };
  const cases = [
    // plugins, the registered source, the installed content, expected, more files
    [{}, null, "", "codex-bridge 异常 False"], [on, own, "bridge", "codex-bridge 正常 False"], [on, own, "changed", "codex-bridge 异常 False"], [on, own, "", "codex-bridge 异常 False"],
    [on, moved, "bridge", "codex-bridge 异常 False"], [on, null, "bridge", "codex-bridge 异常 False"], [on, null, "changed", "codex-bridge-kept 注意 True"], [on, null, "", "codex-bridge-user 异常 True"],
    [{ [name]: false }, own, "bridge", "codex-bridge-user 异常 False"], [on, git, "bridge", "codex-bridge-kept 注意 True"], [on, git, "", "codex-bridge-user 异常 True"],
    [{ ...on, "other@keeveeg": true }, git, "bridge", "codex-bridge-kept 注意 False"], [{ ...on, "other@keeveeg": false }, moved, "bridge", "codex-bridge-user 异常 False"], [{ "other@keeveeg": true }, null, "", "codex-bridge-user 异常 False"],
    [{ "multi-agent-bridge@elsewhere": true }, null, "", "codex-bridge-kept 注意 False", there], [{ ...on, "multi-agent-bridge@elsewhere": true }, own, "bridge", "codex-bridge-kept 注意 False", there],
    [{ "multi-agent-bridge@elsewhere": false }, null, "", "codex-bridge 异常 False", there],
    // Named in the settings, but not there; and under a name it had before.
    [{ "multi-agent-bridge@elsewhere": true }, null, "", "codex-bridge-user 异常 False"], [{ ...on, "multi-agent-bridge@elsewhere": true }, own, "bridge", "codex-bridge-user 异常 False"],
    [{ "bridge-claude-codex@claude-codex-local": true }, null, "", "codex-bridge-user 异常 False"], [{ ...on, "codex-claude-desktop-bridge@personal": true }, own, "bridge", "codex-bridge-user 异常 False"],
    [{ "codex-claude-desktop-bridge@personal": false }, null, "", "codex-bridge 异常 False"],
  ];
  cases.forEach(([plugins, market, content, , more], n) => put(join(folder, `${n}`), { ...more, "settings.json": { plugins, marketplaces: market ? { keeveeg: market } : {} }, ...(content && { ".codex/plugins/cache/keeveeg/multi-agent-bridge/2.1.1/scripts/mcp.mjs": content }) }));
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
  const choose = script.slice(script.indexOf("$swap = @(if"), script.indexOf("$failure = ''"));
  assert.ok(choose.includes("$todo = "));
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
function Test-CodexFiles($key){ if($key -ceq $Bridge){ Test-Path "$CodexBridge\scripts\mcp.mjs" }else{ $key -like '*@elsewhere' } }
function Assert-Works {}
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
function Test-ClaudePlugin($id,$node){ if($id -ne $asked){ $script:asked=$id; $script:answer=& $ask $id $node }; $answer }
$same=@{}
function Test-SameTree($left,$right){ if($null -eq $same["$left|$right"]){ $a=Get-TreeHash $left; $b=Get-TreeHash $right; $name=@($a.Keys)[0]; $same["$left|$right"]=[bool]($a.Count -and $b[$name] -eq $a[$name]) }; $same["$left|$right"] }
function Invoke-Program($path,$arguments){
  if($path -eq 'git'){ return @{Code=0;Text="$($Upstream[1].Commit)$([char]9)refs/tags/v1.0.6"} }
  if($path -eq 'node'){ $script:log+='patch'; return @{Code=0;Text='enabled'} }
  $script:log+=($arguments | Where-Object { $_ -in 'add','remove','install','uninstall','update' -or $_ -match '^[\w-]+@|^(keeveeg|openai-codex|codex-claude-channel)$' }) -join ':'; @{Code=0;Text=''}
}
$text=foreach($line in [IO.File]::ReadAllLines("$PSScriptRoot\cases.txt")){
  $id,$known,$declared,$scopes,$content,$more=$line -split ' '; $asked=$last=$null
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
  $runs=foreach($Replace in $false,$true){
    $results=@($r); ${"$"}{0}
    if("$todo" -cne $last){ $last="$todo"; $log=@(); if($todo){ Repair-Channel $todo }; $did=$log -join ',' }
    $did
  }
  # The first download, or a patch that is due, asks for this step whatever the plugin is like.
  $log=@(); if($id -eq 'claude-official'){ Repair-Channel @('pinned') }
  "$($r.Id) $($r.State) $($r.CanReplace)|$($runs[0])|$($runs[1])|$($log -join ',')|$([bool]$r.Advice)"
}
$text -join [char]10
`.replace("${0}", () => choose), {}, 110);
  const lines = out.split(/\r?\n/);
  assert.equal(lines.length, cases.length);
  const counts = { touched: 0, replaced: 0, patched: 0 };
  cases.forEach(([id, known, declared, scopes, content, more], n) => {
    const [result, plain, replace, later, advice] = lines[n].split("|"), [name, state, can] = result.split(" "), at = `${cases[n].join(" ")} → ${lines[n]}`;
    const official = id === "claude-official", codex = id === "codex-bridge", mine = ["user", "both"].includes(scopes) && !(codex && more === "unset"), foreign = [known, declared].includes("other");
    const version = !content.startsWith("1.0.5"), changed = content.endsWith("different"), registered = [known, declared].some(place => !["none", "-"].includes(place));
    // Switched off, from somewhere else, under an old name, only in a project, or with company at its source: not even with a yes.
    const locked = ["off", "twin", "ghost", "old"].includes(more) || (more === "near" && (id === "opener" || !mine)) || scopes === "project" || scopes === "both" || more === "beside";
    // Claude runs the bridge out of the registered folder, which is a good one here, and Codex its own copy.
    const files = official ? !/lost|incomplete/.test(content) : id === "claude-bridge" && known === "own" ? true : codex || known === "own" ? content === "whole" : content !== "lost";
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
  });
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
  "$line"|Out-File -Append -Encoding utf8 $log
  @{Code=[int]($broken -and $line -like "* $broken*");Text='token=abc failed'}
}
function Test-Upstream {$true}
function Start-Sleep {}
foreach($n in 0..${cases.length - 1}){
  $env:USERPROFILE=Join-Path $PSScriptRoot "$n"; $log=Join-Path $PSScriptRoot "$n.log"
  . $constants
  $case=Read-Json (Join-Path $env:USERPROFILE 'case.json'); $broken=$case['fails']; $Replace=[bool]$case['yes']
  $caught=''
  try{ Repair-Channel @('codex-bridge','claude-bridge','opener','claude-official','rules') }catch{ $caught=$_.Exception.Message }
  "$caught|$([bool](Test-Path $ClaudeRules))|$([bool](Test-Path $CodexRules))"
}
`);
  const lines = out.split(/\r?\n/).filter(line => line.includes("|")), log = n => existsSync(join(folder, `${n}.log`)) ? readFileSync(join(folder, `${n}.log`), "utf8").replace(/^\uFEFF/, "").trim().split(/\r?\n/) : [];
  for (const n of [0, 1, 12]) assert.equal(lines[n], "|True|True", `${n}`);
  for (const line of lines.slice(2, 5)) assert.match(line, /^[^|]+：token=… failed\|False\|False$/, "no rules without a channel, and no secret in the message");
  assert.match(lines[5], /连不上 GitHub[^|]*\|False\|False$/); assert.match(lines[6], /v1\.0\.6 已经不是核对过的提交，没有使用\|False\|False$/);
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
  assert.match(lines[13], /桥接插件：装过了，但没有安装\|False\|False$/); assert.deepEqual(log(13), codex);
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
      cwd: home, encoding: "utf8", windowsHide: true, timeout: 60_000,
      env: { SystemRoot: windows, PATH: `${dirname(process.execPath)};${windows}\\System32`, USERPROFILE: home, TEMP: folder, TMP: folder, LOCALAPPDATA: home, APPDATA: home, PSModulePath: join(windows, "System32/WindowsPowerShell/v1.0/Modules") }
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
    // Still running, under a name it had before.
    "in-use": [{ [`${old}/receipt`]: "old" }, {}, "", [`${old}/receipt`], "old 异常", "old 异常"],
  };
  for (const [name, [entries, links]] of Object.entries(cases)) {
    put(join(folder, name), entries);
    for (const [link, target] of Object.entries(links)) { mkdirSync(dirname(join(folder, name, link)), { recursive: true }); symlinkSync(join(folder, name, target), join(folder, name, link), "junction"); }
  }
  const out = run(folder, [...files, "New-Result", "Invoke-Program", "Test-OldData", "Repair-Channel"], String.raw`
$constants={${constants}}
function Get-Program($name){ if($name -eq 'node'){'${process.execPath}'} }
function Test-Upstream { $loaded }
function Save-AllUpstream { $script:loaded=$true }
function Test-ClaudePlugin { New-Result 'claude-official' 'x' '异常' 'y' }
function Get-CimInstance { if($name -eq 'in-use'){ @{CommandLine='"node.exe" "C:\x\plugins\cache\claude-codex-local\bridge-claude-codex\1.4.0\scripts\mcp.mjs"'} } }
$variables='${Object.entries(cases).map(([name, [, , variable]]) => `${name}=${variable}`).join(",")}' -split ','
foreach($line in $variables){
  $name,$variable=$line -split '='; $env:USERPROFILE=Join-Path $PSScriptRoot $name; . $constants; $Stamp='test'
  # The bridge's own code decides, so this is the real one.
  $BridgePlugin='${resolve("pinned/multi-agent-bridge-2.1.1/plugins/multi-agent-bridge")}'
  $env:MULTI_AGENT_BRIDGE_STATE_DIR=if($variable){Join-Path $env:USERPROFILE $variable}else{''}
  $loaded=$name -notlike 'early-*'; $first=Test-OldData (Get-Program 'node'); $said=''
  try{ Repair-Channel @(if(!$loaded){'pinned'};if($first.State -eq '异常'){'old'}) *>$null }catch{ $said=$_.Exception.Message }
  $last=Test-OldData (Get-Program 'node')
  "$name|$($first.Id) $($first.State)|$($last.Id) $($last.State)|$said"
}
`);
  const lines = out.split(/\r?\n/).map(line => line.split("|"));
  assert.deepEqual(lines.map(line => line.slice(0, 3)), Object.entries(cases).map(([name, row]) => [name, ...row.slice(4)]));
  for (const [name, , last, said] of lines) {
    assert.match(said, last === "old-user 异常" ? /^旧版残留：.*新版会拒绝收发，没有改动/ : name === "in-use" ? /正在使用。请完全退出 Claude 和 Codex/ : /^$/, name);
    const [entries, links, , after] = cases[name], share = join(folder, name, ".local/share");
    for (const file of after) assert.ok(existsSync(join(folder, name, file)), `${name}: ${file}`);
    const kept = new Set(after.map(file => file.split("/").at(-2)));
    if (existsSync(share)) assert.deepEqual(readdirSync(share).filter(entry => entry.includes("bridge") && !kept.has(entry)), [], name);
    if (name === "beside") assert.deepEqual(after.map(file => readFileSync(join(folder, name, file), "utf8")), ["new", "old"]);
  }
});

test("a second window waits for the first, and an unexpected error ends in one plain sentence", () => {
  const folder = temporary(), from = script.indexOf("  $lock = "), end = script.indexOf("  Write-Host ''; Write-Host '开始安装或修复：'");
  assert.ok(from > 0 && end > from);
  const name = "Local\\" + folder.split("-").at(-1);
  const guard = script.slice(from, end).replace("Local\\codex-claude-channel", name).replace("exit 2", "return 'stopped'");
  assert.ok(guard.includes("'stopped'") && !guard.includes("codex-claude-channel"));
  const out = run(folder, [], String.raw`
function Enter { ${guard}
'entered'; $lock.ReleaseMutex(); $lock.Dispose() }
$other=[PowerShell]::Create().AddScript({ param($name,$ready,$leave) $m=[Threading.Mutex]::new($false,$name); $null=$m.WaitOne(); $null=$ready.Set(); $null=$leave.WaitOne(20000); $m.ReleaseMutex() })
$ready,$leave=[Threading.ManualResetEvent]::new($false),[Threading.ManualResetEvent]::new($false)
$null=$other.AddArgument('${name}').AddArgument($ready).AddArgument($leave)
"$(Enter)"; $running=$other.BeginInvoke(); $null=$ready.WaitOne(20000)
"$(Enter)"; $null=$leave.Set(); $null=$other.EndInvoke($running)
"$(Enter)"
`);
  assert.deepEqual(out.split(/\r?\n/).filter(line => /^(entered|stopped)$/.test(line)), ["entered", "stopped", "entered"]);
  assert.match(out, /另一个安装窗口正在安装，这边没有做任何改动/);
  const trap = script.slice(script.indexOf("\ntrap {"), script.indexOf("$needed = (Join-Path"));
  writeFileSync(join(folder, "trap.ps1"), `\uFEFF$ErrorActionPreference='Stop'\n[Console]::OutputEncoding=[Text.Encoding]::UTF8\nfunction Read-It { [IO.File]::ReadAllText("$PSScriptRoot\\none\\x") }\n${trap}\nRead-It\n'went on'\n`);
  const result = spawnSync(powershell, ["-NonInteractive", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", join(folder, "trap.ps1")], { encoding: "utf8", windowsHide: true, timeout: 30_000 });
  assert.equal(result.status, 1); assert.match(result.stdout, /^中途出错，没有做完：[^\n]+。再来一次试试。\s*$/);
});

test("programs that cannot read their settings stop the repair, and their own words stay hidden", () => {
  const out = run(temporary(), ["New-Result", "Get-Blocker"], String.raw`
function Get-Program($name){ if($name -notin $absent){$name} }
function Invoke-Program($path){@{Code=[int]($path -in $failing);Text='bad line: secret'}}
$ok=New-Result 'rules' 'x' '异常' 'y'; $user=New-Result 'claude-bridge-user' 'a' '异常' 'b' 'c' $true; $note=New-Result 'claude-official-user' 'a' '注意' 'b' 'c'; $unread=New-Result 'codex-files' 'd' '异常' 'e' 'f'
foreach($case in @(@(),@()),@(@('claude'),@()),@(@(),@('claude','git'))){ $failing,$absent=$case; "$(@(Get-Blocker @($ok,$note) $false) -join '|')" + '.' }
$failing=$absent=@(); foreach($all in $false,$true){ "$(@(Get-Blocker @($ok,$user,$unread) $all) -join '|')." }
`).split(/\r?\n/);
  assert.equal(out[0], "."); assert.match(out[1], /^Claude 读不出自己的设置[^|]*settings\.json\.$/); assert.match(out[2], /^Git：[^|]*\|Claude 桌面版：[^|]*\.$/);
  assert.ok(!out.join("").includes("secret"));
  assert.deepEqual(out.slice(3), ["a：b。c|d：e。f.", "d：e。f."]);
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
  const git = (...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "core.autocrlf=false", ...args], { cwd: remote, encoding: "utf8" }).trim();
  git("init", "-q"); git("add", "."); git("commit", "-qm", "x"); git("tag", "v2.1.1");
  const base = `file:///${join(folder, "remote").replaceAll("\\", "/")}/`;
  const gitFolder = dirname(execFileSync("where.exe", ["git.exe"], { encoding: "utf8" }).split(/\r?\n/)[0]);
  const out = run(folder, ["Read-Text", "Get-TreeHash", "Get-TreeDigest", "Get-Program", "Invoke-Program", "Invoke-Online", "Test-Upstream", "Save-Upstream", "Write-BridgeCatalog"], String.raw`
$Stamp='test';$CodexHome=Join-Path $PSScriptRoot '.codex'
$BridgeSource=Join-Path $PSScriptRoot 'pinned\bridge'
$item=@{Folder=$BridgeSource;Repo='KeeVeeG/multi-agent-bridge';Tag='v2.1.1';Commit='0000000000000000000000000000000000000000';From='compatibility\native';Plugin='plugins\multi-agent-bridge';Digest='0'}
function Try-Save { try{ Save-Upstream $item; 'saved' }catch{ $_.Exception.Message } }
"commit: $(Try-Save) / $(Test-Path $BridgeSource)"
$item.Commit='${git("rev-parse", "HEAD")}'
"digest: $(Try-Save) / $(Test-Path $BridgeSource)"
$expected=@{}
$real=(Get-Command Test-Upstream).ScriptBlock
function Test-Upstream($Item,$Folder){ $script:digest=Get-TreeDigest $Folder; $true }
"first: $(Try-Save)"
Set-Item function:Test-Upstream $real
$item.Digest=$digest
"now: $(Test-Upstream $item)"
Set-Content (Join-Path $BridgeSource 'plugins\multi-agent-bridge\added.mjs') 'x'
"added: $(Test-Upstream $item)"
"again: $(Try-Save) / $(Test-Upstream $item) / $(@(Get-ChildItem (Split-Path $BridgeSource) -Filter '*.bak-channel-test').Count)"
Remove-Item (Join-Path $BridgeSource 'LICENSE')
"missing: $(Test-Upstream $item)"
Copy-Item (Join-Path "$BridgeSource.bak-channel-test" 'LICENSE') $BridgeSource
Remove-Item -Recurse "$BridgeSource.bak-channel-test"
`, {
    PATH: `${gitFolder};${windows}\\System32`, GIT_CONFIG_GLOBAL: "NUL", GIT_CONFIG_COUNT: "3", // The last one is what a newer Git does by itself.
    GIT_CONFIG_KEY_0: `url.${base}.insteadOf`, GIT_CONFIG_VALUE_0: "https://github.com/", GIT_CONFIG_KEY_1: "safe.directory", GIT_CONFIG_VALUE_1: "*",
    GIT_CONFIG_KEY_2: "init.defaultRefFormat", GIT_CONFIG_VALUE_2: "reftable"
  });
  assert.match(out, /commit: .*不是核对过的提交，没有使用 \/ False/);
  assert.match(out, /digest: .*和核对过的不一样，没有使用 \/ False/);
  assert.match(out, /first: saved\r?\nnow: True\r?\nadded: False\r?\nagain: saved \/ True \/ 1\r?\nmissing: False/);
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
    // An open code block in front hides nothing, and a second repair adds nothing.
    open: [{ [A]: "# 我的\n\n```bash\nnpm test\n" }, missing, ok],
    emptied: [{ [A]: "", [saved]: `# 以前的规则\n\n${filled}\n` }, missing, ok],
    capitals: [{ [A]: template.replaceAll("{{TOOL}}", folder.toUpperCase()), [B]: template.replaceAll("{{TOOL}}", folder.toUpperCase()) }, ok, ok],
    same: [{ [A]: `${mine}\n${edited}`, [B]: edited }, ok, ok],
    different: [{ [A]: edited, [B]: filled }, "rules-kept 注意", "rules-kept 注意"],
    // Under the same title, but not between the marks: the user's own, whatever it says about the command.
    theirs: [{ [A]: rule }, refused, refused],
    "theirs-other-level": [{ [B]: `# 开头\n\n#${rule}` }, refused, refused],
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
  foreach($again in 1..2){ try{ $said+=Repair-Channel @('rules') *>&1 | Out-String }catch{ $said+=$_.Exception.Message } }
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

test("the names and versions in the script are the ones of the files", () => {
  const market = JSON.parse(readFileSync("plugin/.claude-plugin/marketplace.json", "utf8")), manifest = JSON.parse(readFileSync("plugin/codex-review/.claude-plugin/plugin.json", "utf8"));
  assert.ok(script.includes(`$Opener = '${market.plugins[0].name}@${market.name}'`));
  assert.ok(script.includes(`Key = $Opener; Version = '${manifest.version}'`));
  assert.ok(!/marketplace', 'remove'(?!, '(?:openai-codex', '--scope', 'user|keeveeg)')/.test(script), "no other source is ever removed");
});

test("the rules point at the files this project installs", () => {
  const rules = readFileSync("rules/collaboration.md", "utf8").replaceAll("\r\n", "\n");
  assert.ok(rules.includes("$HOME\\.claude\\codex-claude-channel\\codex-review\\scripts\\ask-claude.mjs"));
  assert.ok(script.includes("Join-Path $ClaudeHome 'codex-claude-channel'"));
  assert.match(rules, /^<!-- codex-claude-channel:start .+-->\n## Claude 与 Codex 协作\n[^]*\n<!-- codex-claude-channel:end -->\n$/m);
  for (const [, name] of rules.matchAll(/\{\{TOOL\}\}\\([^`]+)`/g)) assert.ok(existsSync(name), name);
});
