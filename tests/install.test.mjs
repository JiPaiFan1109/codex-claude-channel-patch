// Installs the whole channel for real into an empty profile folder and checks the result.
// It uses the Claude and Codex programs of this computer and downloads from GitHub, but not
// your settings: every program is told another profile and another CODEX_HOME.
//   powershell -NoProfile -ExecutionPolicy Bypass -File tests\verify.ps1 -Install
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmdirSync, statSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, delimiter, dirname, join, resolve } from "node:path";
import { VERSION } from "../plugin/codex-review/scripts/update-state.mjs";

const cli = process.env.REVIEW_TEST_CLI, claudeCli = process.env.REVIEW_TEST_INSTALL, windows = process.env.SystemRoot;
const skip = !claudeCli && "set REVIEW_TEST_INSTALL to the path of claude.exe to run it";
const read = path => existsSync(path) ? readFileSync(path, "utf8") : "";
const real = [".claude/settings.json", ".claude/CLAUDE.md", ".claude/plugins/installed_plugins.json", ".claude/plugins/known_marketplaces.json", ".codex/config.toml", ".codex/AGENTS.md"].map(name => join(homedir(), name));
// The apps write settings of their own there whenever they are open. An install that went astray would leave the
// name of its folder, or change how often these plugins and their sources are named.
const traces = run => real.map(path => [read(path).includes(basename(run)), (read(path).match(/codex-claude-channel|keeveeg|openai-codex/g) ?? []).length]);

// Node 22 can exit in a recursive cpSync on Windows.
function copy(from, to) {
  mkdirSync(to, { recursive: true });
  for (const name of readdirSync(from)) statSync(join(from, name)).isDirectory() ? copy(join(from, name), join(to, name)) : cpSync(join(from, name), join(to, name));
}

test("an empty profile ends up with the whole channel, and later runs respect what the user changed", { skip, timeout: 1_200_000 }, () => {
  assert.ok(cli && existsSync(cli), "set REVIEW_TEST_CLI to the codex.exe of the Codex desktop app");
  mkdirSync("work/tmp", { recursive: true });
  const run = mkdtempSync(resolve("work/tmp", "install-")), home = join(run, "some one"), tool = join(run, "通道 tool");
  for (const name of [".gitattributes", "check-channel.ps1", "RESTORE.md", "plugin", "section", "shim", "rules"]) {
    if (existsSync(name)) statSync(name).isDirectory() ? copy(name, join(tool, name)) : (mkdirSync(tool, { recursive: true }), cpSync(name, join(tool, name)));
  }
  // The profile of the test has no desktop app, so this stands for the Codex it bundles.
  const bundled = join(home, "AppData/Local/OpenAI/Codex/bin/test");
  mkdirSync(bundled, { recursive: true });
  const code = readFileSync("shim/codex-shim.cs", "utf8"), from = code.indexOf("        string root ="), to = code.indexOf("        if (exe == null)");
  writeFileSync(join(run, "stand-in.cs"), `\uFEFF${code.slice(0, from)}        string root = "", exe = @"${cli}";\n${code.slice(to)}`);
  execFileSync(join(windows, "Microsoft.NET/Framework64/v4.0.30319/csc.exe"), ["-nologo", `-out:${join(bundled, "codex.exe")}`, join(run, "stand-in.cs")]);
  mkdirSync(join(home, ".claude")); mkdirSync(join(home, ".codex"));
  writeFileSync(join(home, ".claude/CLAUDE.md"), "# 我原来的规则\n");
  // What stands for this project on GitHub, where nothing newer is out yet. The rest comes from GitHub itself.
  const hub = join(run, "hub"), git = (...args) => execFileSync("git", ["-c", "user.name=test", "-c", "user.email=test@example.invalid", ...args], { cwd: hub, env: { ...process.env, GIT_CONFIG_GLOBAL: "NUL" }, stdio: "ignore", windowsHide: true });
  const publish = version => { git("add", "."); git("commit", "--quiet", "-m", version); git("tag", `v${version}`); };
  copy(tool, hub); git("init", "--quiet", "--initial-branch=main"); publish(VERSION);
  writeFileSync(join(home, ".gitconfig"), `[url "${hub.replaceAll("\\", "/")}"]\n\tinsteadOf = https://github.com/JiPaiFan1109/codex-claude-channel-patch.git\n`);

  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(?:anthropic|claude|codex|openai|multi_agent)/i.test(name)));
  const path = Object.keys(env).find(name => name.toLowerCase() === "path");
  const own = join(home, ".local/bin");
  Object.assign(env, { USERPROFILE: home, HOME: home, CODEX_HOME: join(home, ".codex"), [path]: env[path].split(delimiter).filter(folder => folder && !existsSync(join(folder, "codex.exe")) && !existsSync(join(folder, "codex.cmd"))).join(delimiter) });
  // As if Codex ran it: that puts the programs it brings along on the PATH, and Claude has none of them.
  const usual = env[path]; env[path] = bundled + delimiter + usual;
  const runFrom = (place, ...args) => spawnSync(join(windows, "System32/WindowsPowerShell/v1.0/powershell.exe"),
    ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", join(place, "check-channel.ps1"), ...args], { cwd: run, env, encoding: "utf8", windowsHide: true, timeout: 300_000 });
  const channel = (...args) => runFrom(tool, ...args);
  const before = traces(run);
  const settingsFile = join(home, ".claude/settings.json");

  // Two copies of the extension would open every review twice, so it installs nothing next to another one.
  const occupied = JSON.stringify({ theme: "dark", enabledPlugins: { "codex-review@elsewhere": true } });
  writeFileSync(settingsFile, occupied);
  const refused = channel("-Repair");
  assert.equal(refused.status, 2, refused.stdout + refused.stderr);
  assert.match(refused.stdout, /没有做任何改动[^]*codex-review@elsewhere/);
  assert.equal(read(settingsFile), occupied);
  assert.equal(read(join(home, ".claude/CLAUDE.md")), "# 我原来的规则\n");
  for (const name of [".codex/AGENTS.md", ".codex/config.toml", ".claude/codex-claude-channel", ".local"]) assert.ok(!existsSync(join(home, name)), name);
  writeFileSync(settingsFile, JSON.stringify({ theme: "dark" }));

  // Opened through a link. What is written down is where the folder really is.
  const link = join(run, "link"); symlinkSync(tool, link, "junction");
  const first = runFrom(link, "-Repair"); rmdirSync(link);
  assert.equal(first.status, 0, first.stdout + first.stderr);
  const result = first.stdout.slice(first.stdout.indexOf("现在的结果"));
  assert.equal(result.match(/\[正常\]/g)?.length, 13, result);
  assert.doesNotMatch(result, /\[异常\]/);
  // What only the user can do is left, and only that: no Claude window belongs to this profile.
  assert.deepEqual(result.match(/\[注意\].*/g).map(line => /：(.+)/.exec(line)[1]), ["现在没有打开的 Claude 对话，没有检查", "还没有被 Claude 信任，审核新项目时会停在提示上"], result);
  const desk = join(home, ".local/share/codex-review/desk");
  assert.ok(existsSync(desk));

  const settings = JSON.parse(read(settingsFile));
  const installedResend = join(home, ".claude/codex-claude-channel/codex-review/hooks/resend.mjs");
  assert.equal(read(installedResend), read("plugin/codex-review/hooks/resend.mjs"));
  assert.match(read(installedResend), /export function watchOutbox/);
  assert.equal(settings.theme, "dark");
  assert.deepEqual(settings.enabledPlugins, { "multi-agent-bridge@keeveeg": true, "codex-review@codex-claude-channel": true, "codex@openai-codex": true });
  assert.ok(read(join(home, ".claude/CLAUDE.md")).startsWith("# 我原来的规则\n\n<!-- codex-claude-channel:start "));
  assert.ok(read(join(home, ".codex/AGENTS.md")).includes(join(tool, "check-channel.ps1")));
  assert.match(read(join(home, ".claude/plugins/cache/openai-codex/codex/1.0.6/scripts/lib/codex.mjs")), /fileNewCompanionTask/);
  assert.match(read(join(home, ".codex/config.toml")), /\[marketplaces\.keeveeg\]\s+source_type = "local"/);
  assert.equal(spawnSync(join(own, "codex.exe"), ["--version"], { env, encoding: "utf8" }).stdout, spawnSync(cli, ["--version"], { encoding: "utf8" }).stdout);

  // The user opens the folder in Claude and accepts it.
  writeFileSync(join(home, ".claude.json"), JSON.stringify({ ...JSON.parse(read(join(home, ".claude.json")) || "{}"), projects: { [desk.replaceAll("\\", "/")]: { hasTrustDialogAccepted: true } } }));
  env[path] = usual + delimiter + own;
  const kept = [".claude/settings.json", ".claude/CLAUDE.md", ".codex/config.toml", ".codex/AGENTS.md", ".claude/plugins/installed_plugins.json"].map(name => join(home, name)), after = kept.map(read);
  const second = channel("-Repair");
  assert.equal(second.status, 0, second.stdout + second.stderr);
  assert.match(second.stdout, /没有异常，有 1 处要留意/);
  assert.doesNotMatch(second.stdout, /开始安装/);
  assert.deepEqual(kept.map(read), after);

  // The user goes back to another version of the official plugin and switches incoming messages off.
  const claude = (...args) => {
    let result;
    // GitHub is often out of reach for a moment.
    for (let n = 0; n < 4 && result?.status !== 0; n++) result = spawnSync(claudeCli, ["plugin", ...args], { cwd: run, env, encoding: "utf8", windowsHide: true, timeout: 120_000 });
    assert.equal(result.status, 0, `${args.join(" ")}: ${result.stdout}${result.stderr}`);
  };
  claude("uninstall", "codex@openai-codex", "--scope", "user", "--keep-data");
  claude("marketplace", "remove", "openai-codex");
  claude("marketplace", "add", "openai/codex-plugin-cc#v1.0.5");
  claude("install", "codex@openai-codex", "--scope", "user");
  const options = () => JSON.parse(read(settingsFile)).pluginConfigs?.["multi-agent-bridge@keeveeg"]?.options;
  writeFileSync(settingsFile, JSON.stringify({ ...JSON.parse(read(settingsFile)), pluginConfigs: { "multi-agent-bridge@keeveeg": { options: { receivePeerMessages: false } } } }));
  const notes = ["codex-openai-codex", "multi-agent-bridge-keeveeg"].map(name => join(home, ".claude/plugins/data", name, "note.txt"));
  for (const note of notes) { mkdirSync(dirname(note), { recursive: true }); writeFileSync(note, "mine"); }
  const version = () => JSON.parse(read(join(home, ".claude/plugins/installed_plugins.json"))).plugins["codex@openai-codex"].map(record => record.version);
  const chosen = kept.map(read), third = channel("-Repair");
  assert.equal(third.status, 0, third.stdout + third.stderr);
  assert.match(third.stdout, /用的是你原来装的 1\.0\.5，没有改动/);
  assert.doesNotMatch(third.stdout, /开始安装/);
  assert.deepEqual(kept.map(read), chosen);

  // Only with -Replace and what the check names for it. The data of both plugins and the option stay.
  const markIn = seen => / -Repair -Replace (p[0-9a-f]{8})。/.exec(seen.stdout)[1];
  const swapped = channel("-Repair", "-Replace", markIn(third));
  assert.equal(swapped.status, 0, swapped.stdout + swapped.stderr);
  assert.match(swapped.stdout, /会换成核对过的固定版：Claude 里的 Codex 官方插件（现在用的是你原来装的 1\.0\.5）/);
  assert.match(swapped.stdout.slice(swapped.stdout.indexOf("现在的结果")), /官方插件 1\.0\.6 已打好补丁/);
  assert.deepEqual(version(), ["1.0.6"]); assert.deepEqual(options(), { receivePeerMessages: false }); assert.deepEqual(notes.map(read), ["mine", "mine"]);

  // A changed copy is left alone too, and -Replace brings back the plain one.
  const cache = join(home, ".claude/plugins/cache/openai-codex/codex/1.0.6");
  appendFileSync(join(cache, "scripts/lib/git.mjs"), "\n// mine\n"); writeFileSync(join(cache, "scripts/extra.mjs"), "");
  const left = channel("-Repair");
  assert.equal(left.status, 0, left.stdout + left.stderr);
  assert.match(left.stdout, /和核对过的 1\.0\.6 不一样，没有改动/); assert.ok(existsSync(join(cache, "scripts/extra.mjs")));
  // Also when Claude does not load it any more, because it lost track of the source.
  const known = join(home, ".claude/plugins/known_marketplaces.json"), { "openai-codex": source, ...others } = JSON.parse(read(known));
  assert.ok(source); writeFileSync(known, JSON.stringify(others));
  const untracked = channel("-Repair");
  assert.equal(untracked.status, 0, untracked.stdout + untracked.stderr);
  assert.match(untracked.stdout, /没有装好，里面又有改过的内容，没有改动/); assert.doesNotMatch(untracked.stdout, /开始安装/); assert.ok(existsSync(join(cache, "scripts/extra.mjs")));
  // What the user said yes to is that copy, and not one that was changed once more.
  const extra = join(cache, "scripts/extra.mjs"), late = kept.map(read); writeFileSync(extra, "// more\n");
  const changed = channel("-Repair", "-Replace", markIn(untracked));
  assert.equal(changed.status, 2, changed.stdout + changed.stderr); assert.match(changed.stdout, /没有编号 p[0-9a-f]{8}，没有做任何改动/);
  assert.equal(read(extra), "// more\n"); assert.deepEqual(kept.map(read), late);
  const fresh = channel("-Repair", "-Replace", markIn(changed));
  assert.match(fresh.stdout.slice(fresh.stdout.indexOf("现在的结果")), /官方插件 1\.0\.6 已打好补丁/);
  assert.ok(!existsSync(join(cache, "scripts/extra.mjs")) && !read(join(cache, "scripts/lib/git.mjs")).includes("// mine")); assert.deepEqual(notes.map(read), ["mine", "mine"]);

  // A lost file comes back by itself, because nothing else in the plugin differs.
  unlinkSync(join(cache, "scripts/lib/git.mjs"));
  assert.match(channel().stdout, /\[异常\] Claude 里的 Codex 官方插件：少了一些文件/);
  const whole = channel("-Repair");
  assert.equal(whole.status, 0, whole.stdout + whole.stderr); assert.ok(existsSync(join(cache, "scripts/lib/git.mjs")));
  assert.match(whole.stdout.slice(whole.stdout.indexOf("现在的结果")), /官方插件 1\.0\.6 已打好补丁/); assert.deepEqual(notes.map(read), ["mine", "mine"]);

  // The folder of this project moves, and a file of the plugin gets lost. An update was cut off there, and the user brought it to its end by hand.
  const moved = join(run, "moved tool"), note = join(moved, "pinned/update-unfinished.json"), mark = createHash("sha256").update(readFileSync(join(tool, "RESTORE.md"))).digest("hex");
  renameSync(tool, moved); writeFileSync(note, JSON.stringify({ from: "1.0.0", to: VERSION, head: "", commit: "", kept: "before-update-1", before: { "RESTORE.md": "x" }, after: { "RESTORE.md": mark } })); unlinkSync(join(cache, "scripts/codex-companion.mjs"));
  const lost = runFrom(moved);
  assert.equal(lost.status, 1, lost.stdout + lost.stderr);
  assert.equal(lost.stdout.match(/\[异常\]/g)?.length, 4, lost.stdout);
  const mended = runFrom(moved, "-Repair");
  assert.equal(mended.status, 0, mended.stdout + mended.stderr); assert.ok(!existsSync(note));
  assert.doesNotMatch(mended.stdout.slice(mended.stdout.indexOf("现在的结果")), /\[异常\]/);
  assert.ok(read(join(home, ".codex/config.toml")).includes(join(moved, "pinned")) && !read(join(home, ".codex/config.toml")).includes(tool));
  for (const name of [".claude/CLAUDE.md", ".codex/AGENTS.md"]) assert.ok(read(join(home, name)).includes(join(moved, "check-channel.ps1")) && !read(join(home, name)).includes(tool), name);
  assert.deepEqual(options(), { receivePeerMessages: false }); assert.deepEqual(notes.map(read), ["mine", "mine"]);

  // A newer version comes out. The check says so, and the folder takes it, though it came as a ZIP and Git knows nothing of it.
  for (const name of ["check-channel.ps1", "plugin/codex-review/.claude-plugin/plugin.json", "plugin/codex-review/scripts/update-state.mjs"]) writeFileSync(join(hub, name), read(join(hub, name)).replaceAll(VERSION, "9.9.9"));
  publish("9.9.9");
  assert.ok(runFrom(moved).stdout.includes(`[注意] 这个文件夹里的协作通道补丁：这里是 ${VERSION}，GitHub 上已经有 9.9.9。`));
  // The extension asks, and its words lead to this folder and to the very command that is run next.
  const updater = join(home, ".claude/codex-claude-channel/codex-review/scripts/update.mjs"), update = (...args) => spawnSync("node", [updater, ...args], { cwd: run, env, encoding: "utf8", windowsHide: true, timeout: 120_000 });
  assert.equal(update("--look").status, 0); assert.deepEqual(JSON.parse(read(join(home, ".local/share/codex-review/update/state.json"))).guide, join(moved, "RESTORE.md"));
  const example = / (-Update -To) (\d+\.\d+\.\d+)$/m.exec(read(join(moved, "RESTORE.md")).split(/^## 更新$/m)[1]);
  assert.equal(example?.[2], VERSION, "the guide should name the current release");
  const wanted = example[1].split(" ");
  // The user said yes to one version. What is on its way after it stays out.
  writeFileSync(join(hub, "half-done.txt"), ""); git("add", "."); git("commit", "--quiet", "-m", "next");
  const rulesNow = [".claude/CLAUDE.md", ".codex/AGENTS.md"].map(name => read(join(home, name))), script = read(join(moved, "check-channel.ps1")), updated = runFrom(moved, ...wanted, "9.9.9"), now = updated.stdout.slice(updated.stdout.indexOf("现在的结果"));
  assert.equal(updated.status, 0, updated.stdout + updated.stderr);
  assert.ok(updated.stdout.includes(`从 ${VERSION} 更新到了 9.9.9`), updated.stdout); assert.match(now, /\[正常\] 这个文件夹里的协作通道补丁：9\.9\.9，是最新的。/); assert.doesNotMatch(now, /\[异常\]/); assert.ok(!existsSync(join(moved, "half-done.txt")));
  assert.match(read(join(home, ".claude/codex-claude-channel/codex-review/scripts/update-state.mjs")), /VERSION = "9\.9\.9"/);
  assert.equal(read(installedResend), read("plugin/codex-review/hooks/resend.mjs"));
  assert.equal(JSON.parse(read(join(home, ".claude/plugins/installed_plugins.json"))).plugins["codex-review@codex-claude-channel"][0].version, "9.9.9");
  assert.deepEqual([".claude/CLAUDE.md", ".codex/AGENTS.md"].map(name => read(join(home, name))), rulesNow);
  // What was there before is kept, for nobody can tell what the user changed in it. Nothing else is left of the update.
  const extras = readdirSync(join(moved, "pinned")).filter(name => name.includes("update")), [origin] = extras;
  assert.equal(extras.length, 1, extras.join()); assert.match(origin, /^before-update-/); assert.equal(read(join(moved, "pinned", origin, "check-channel.ps1")), script);
  assert.deepEqual(options(), { receivePeerMessages: false }); assert.deepEqual(notes.map(read), ["mine", "mine"]);

  // The commands in RESTORE.md take it all out again, and nothing else.
  const theirs = join(home, ".codex/config.toml"); appendFileSync(theirs, '\n[plugins."mine@elsewhere"]\nenabled = false\n');
  const steps = read("RESTORE.md").split(/^## 卸载$/m)[1].split(/^## /m)[0], blocks = [...steps.matchAll(/^```powershell\r?\n([^]*?)^```/gm)].map(match => match[1]), official = /& \$claude plugin uninstall codex@openai-codex [^`]+/.exec(steps)[0];
  assert.equal(blocks.length, 3); assert.ok(blocks[0].includes("'本项目的文件夹'"));
  const removal = join(run, "remove.ps1"), sign = "--- installed in Codex";
  writeFileSync(removal, "\uFEFF[Console]::OutputEncoding=[Text.Encoding]::UTF8\n" + [blocks[0].replace("本项目的文件夹", () => moved.replaceAll("'", "''")), blocks[1], official, `'${sign}'`, "& $codex plugin list --json", blocks[2]].join("\n"));
  const removed = spawnSync(join(windows, "System32/WindowsPowerShell/v1.0/powershell.exe"), ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", removal], { cwd: run, env, encoding: "utf8", windowsHide: true, timeout: 180_000 }), said = removed.stdout + removed.stderr;
  assert.ok(removed.stdout.includes(join(moved, "pinned")), said); assert.match(removed.stdout, /^stock\r?$/m);
  assert.deepEqual(JSON.parse(/\{[^]*?^\}/m.exec(removed.stdout.split(sign)[1])[0]).installed, [], said);
  // Both apps forget a source that is a folder on this computer, and leave the folder itself alone.
  for (const [place, name] of [[moved, "pinned/multi-agent-bridge-2.1.1/plugins/multi-agent-bridge/scripts/mcp.mjs"], [home, ".claude/codex-claude-channel/codex-review/scripts/update.mjs"]]) assert.ok(existsSync(join(place, name)), name);
  for (const name of ["scripts/lib/codex.mjs", "scripts/app-server-broker.mjs", "scripts/lib/broker-lifecycle.mjs", "scripts/codex-companion.mjs"]) assert.equal(read(join(cache, name)).replaceAll("\r\n", "\n"), read(join(moved, "pinned/codex-plugin-cc-1.0.6/plugins/codex", name)).replaceAll("\r\n", "\n"), name);
  assert.deepEqual(JSON.parse(read(join(home, ".claude/plugins/installed_plugins.json"))).plugins, {}, said); assert.deepEqual(Object.keys(JSON.parse(read(known))), [], said);
  assert.doesNotMatch(read(settingsFile), /keeveeg|openai-codex|codex-claude-channel/); assert.equal(JSON.parse(read(settingsFile)).theme, "dark");
  assert.doesNotMatch(read(theirs), /keeveeg/); assert.match(read(theirs), /mine@elsewhere/);
  assert.deepEqual(notes.map(read), ["mine", "mine"]);
  assert.deepEqual(traces(run), before, "the real settings changed");
});
