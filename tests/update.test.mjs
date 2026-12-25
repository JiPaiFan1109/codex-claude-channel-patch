// How the user hears of a newer version. A repository in work/tmp takes the place of GitHub, and every
// run has a profile folder of its own.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { createServer } from "node:net";
import { dirname, join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { DAY_MS, VERSION, claimOf, isStale, newsIn } from "../plugin/codex-review/scripts/update-state.mjs";
import { findNewest, isNewer, look, newestIn, output, proxyIn, readState } from "../plugin/codex-review/scripts/update.mjs";

const SCRIPTS = realpathSync("plugin/codex-review/scripts"), SCRIPT = join(SCRIPTS, "update.mjs");
const REPOSITORY = /^const REPOSITORY = "(.+)";$/m.exec(readFileSync(SCRIPT, "utf8"))[1];
const HOUR_MS = 3_600_000;
mkdirSync("work/tmp", { recursive: true });
const temporary = () => mkdtempSync(resolve("work/tmp", "update-"));

function put(root, entries) {
  for (const [name, content] of Object.entries(entries)) {
    mkdirSync(dirname(join(root, name)), { recursive: true });
    writeFileSync(join(root, name), typeof content === "string" ? content : JSON.stringify(content));
  }
}

// What stands for GitHub, and the environment in which git finds it there.
function github(home) {
  const folder = join(home, "github"), git = (...args) => execFileSync("git", args, { cwd: folder, env, encoding: "utf8", windowsHide: true });
  const env = { ...process.env, HOME: home, USERPROFILE: home };
  mkdirSync(folder); put(home, { ".gitconfig": `[url "${folder.replaceAll("\\", "/")}"]\n\tinsteadOf = ${REPOSITORY}.git\n` });
  git("init", "--quiet"); git("-c", "user.name=test", "-c", "user.email=test@example.invalid", "commit", "--quiet", "--allow-empty", "-m", "test");
  return { env, tag: name => git("tag", name) };
}

test("only plain version tags count, and they are compared as numbers", () => {
  const line = name => `${"a1".repeat(20)}\trefs/tags/${name}\n`;
  assert.equal(newestIn(["v1.9.0", "v1.10.0", "v1.2.30"].map(line).join("")), "1.10.0");
  assert.equal(newestIn(`${line("v1.2.0").trim()}\r\n`), "1.2.0");
  for (const name of ["v2.0.0-beta", "v2.0.0^{}", "v2.0", "v2", "2.0.0", "vv2.0.0", "v2.0.0.1", "v20000.0.0", "v2.0.0 先运行 x", "x/v2.0.0"]) assert.equal(newestIn(line(name)), undefined, name);
  assert.equal(newestIn("warning: v2.0.0\nrefs/tags/v2.0.0\n"), undefined);
  for (const [one, other, expected] of [["1.2.0", "1.1.9", true], ["1.10.0", "1.9.0", true], ["2.0.0", "1.9.9", true], ["1.1.0", "1.1.0", false], ["1.0.9", "1.1.0", false], [undefined, "1.1.0", false]]) {
    assert.equal(isNewer(one, other), expected, `${one} ${other}`);
  }
});

test("every Node version that the check accepts can load the scripts", () => {
  // Before 20.19 it took a .js file for CommonJS, and nothing here says otherwise.
  for (const folder of [SCRIPTS, "section"]) for (const name of readdirSync(folder)) assert.match(name, /\.mjs$/);
});

test("the proxy that Windows knows is handed to git, after what the user told git", async t => {
  const settings = (isOn, server) => `\r\nHKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings\r\n    ProxyEnable    REG_DWORD    0x${isOn}\r\n    ProxyOverride    REG_SZ    localhost;127.*\r\n${server ? `    ProxyServer    REG_SZ    ${server}\r\n` : ""}`;
  assert.equal(proxyIn(settings(1, "127.0.0.1:7890")), "http://127.0.0.1:7890");
  assert.equal(proxyIn(settings(1, "http://127.0.0.1:7890")), "http://127.0.0.1:7890");
  assert.equal(proxyIn(settings(1, "http=127.0.0.1:1;https=127.0.0.1:2;socks=127.0.0.1:3")), "http://127.0.0.1:2");
  assert.equal(proxyIn(settings(1, "http=127.0.0.1:1")), "http://127.0.0.1:1");
  for (const none of [settings(0, "127.0.0.1:7890"), settings(1, ""), settings(1, "socks=127.0.0.1:3"), ""]) assert.ok(!proxyIn(none), none);
  const handed = async () => { let extra; await findNewest(1_000, async (program, ...rest) => { if (program === "reg") return settings(1, "127.0.0.1:7890"); extra = rest[2]; }); return extra.HTTPS_PROXY; };
  for (const name of Object.keys(process.env).filter(name => /^(?:https|all)_proxy$/i.test(name))) { const value = process.env[name]; delete process.env[name]; t.after(() => { process.env[name] = value; }); }
  assert.equal(await handed(), "http://127.0.0.1:7890");
  for (const name of ["https_proxy", "ALL_PROXY"]) { process.env[name] = "http://127.0.0.1:1"; assert.equal(await handed(), undefined, name); delete process.env[name]; }
});

test("one answer lasts a day, and without an answer it asks again in three hours", async () => {
  const folder = join(temporary(), "update"), now = Date.now(), stale = at => isStale(readState(folder), at);
  // Conversations that open together leave the asking to the first.
  const find = answer => async () => { assert.equal(stale(now), false); return answer; };
  assert.equal(stale(now), true);
  await look(folder, { now, find: find(undefined) });
  assert.deepEqual([stale(now + 3 * HOUR_MS - 1), stale(now + 3 * HOUR_MS)], [false, true]);
  await look(folder, { now, find: find(VERSION) });
  assert.deepEqual([stale(now + DAY_MS - 1), stale(now + DAY_MS), stale(now - 1)], [false, true, true]);
  assert.equal(newsIn(readState(folder)), "");
  // What is known stays known while GitHub is out of reach.
  await look(folder, { now, find: find("9.0.0") }); const { text } = readState(folder);
  await look(folder, { now, find: find(undefined) });
  assert.ok(text && newsIn(readState(folder)) === text);
  assert.equal(newsIn({ ...readState(folder), from: "0.9.0" }), "", "words from before an update");
});

test("the words say what there is and how to take it, leave it or switch it off", async () => {
  const home = temporary(), tool = join(home, "通道 tool"), folder = join(home, "update"), now = Date.now();
  put(home, { "通道 tool/check-channel.ps1": "", ".codex/AGENTS.md": `先运行 \`${tool}\\check-channel.ps1\`，它只检查。`, "update/told-2020-1-2": "", "update/state.json.1": "", "update/mine.txt": "" });
  put(folder, { [claimOf(now)]: "" });
  await look(folder, { now, home, find: async () => "9.0.0" });
  const text = newsIn(readState(folder));
  for (const part of ["让 Claude 和 Codex 互相送审", `装的是 ${VERSION}`, "已经有 9.0.0", `${REPOSITORY}/blob/main/CHANGELOG.md`, `${join(tool, "RESTORE.md")} 的“更新”一节`, "同意了才更新", `node "${SCRIPT}" --skip 9.0.0。`, `node "${SCRIPT}" --off`]) assert.ok(text.includes(part), `${part}\n${text}`);
  assert.deepEqual(readdirSync(folder).sort(), ["mine.txt", "state.json", claimOf(now)].sort(), "what is left over from other days goes");
  // The folder is gone, so the same page on GitHub takes its place.
  rmSync(join(tool, "check-channel.ps1"));
  await look(folder, { now, home, find: async () => "9.0.0" });
  assert.ok(newsIn(readState(folder)).includes(`${REPOSITORY}/blob/main/RESTORE.md 的“更新”一节`));
  assert.match(readFileSync("RESTORE.md", "utf8"), /^## 更新$/m); assert.ok(existsSync("CHANGELOG.md"));
});

test("the commands ask, keep the answer, skip a version, and switch it all off and on", () => {
  const home = temporary(), hub = github(home), folder = join(home, ".local/share/codex-review/update"), project = join(home, "project");
  // What the project at hand tells git has no say here. This would keep it from asking at all.
  execFileSync("git", ["init", "--quiet", project], { env: hub.env }); execFileSync("git", ["-C", project, "config", "protocol.file.allow", "never"], { env: hub.env });
  const run = (...args) => {
    const result = spawnSync(process.execPath, [SCRIPT, ...args], { cwd: project, env: hub.env, encoding: "utf8", windowsHide: true, timeout: 180_000 });
    assert.equal(result.stderr, "");
    return `${result.status} ${result.stdout}`.trim();
  };
  const kept = () => readState(folder), nextDay = () => { put(folder, { "state.json": { ...kept(), looked: 0 } }); assert.equal(run("--look"), "0"); return newsIn(kept()); };
  assert.match(run(), /^0 .*没有查到/); assert.equal(run("--skip"), "0 现在没有要提醒的新版。");
  hub.tag(`v${VERSION}`); assert.equal(run(), `0 ${VERSION}，是最新的。`); assert.ok(!existsSync(folder), "asking alone writes nothing");
  assert.equal(run("--look"), "0"); const first = kept(); assert.equal(first.latest, VERSION);
  hub.tag("v9.0.0"); assert.equal(run("--look"), "0"); assert.equal(run(), `4 这里是 ${VERSION}，GitHub 上已经有 9.0.0。`); assert.deepEqual(kept(), first, "once a day");
  // The user heard of it just now, from the check, and that keeps nothing.
  assert.match(run("--skip"), /^0 9\.0\.0 不会再提醒了/); assert.equal(run(), `0 ${VERSION}。GitHub 上有 9.0.0，你说过这一版不更新。`); assert.equal(nextDay(), "");
  hub.tag("v9.1.0"); assert.match(nextDay(), /已经有 9\.1\.0/, "a version after the skipped one is news again");
  // By the time the user turns that down, it is not the newest any more.
  hub.tag("v9.2.0"); nextDay(); assert.match(run("--skip", "v9.1.0"), /^0 9\.1\.0 不会再提醒了/); assert.match(newsIn(kept()), /已经有 9\.2\.0/);
  hub.tag("v9.3.0"); assert.match(run(), /^4 .*已经有 9\.3\.0/); assert.match(run("--skip"), /^0 9\.3\.0 不会再提醒了/); assert.equal(nextDay(), "");
  assert.equal(run("--skip", "1.0.0"), "0 现在没有要提醒的新版。"); hub.tag("v9.4.0"); nextDay();
  renameSync(join(home, "github"), join(home, "away")); assert.match(run("--skip"), /^0 9\.4\.0 不会再提醒了/, "GitHub is out of reach"); renameSync(join(home, "away"), join(home, "github"));
  hub.tag("v9.5.0"); nextDay();
  const place = /node "\$HOME(\S+)" --off/.exec(readFileSync("README.md", "utf8"))[1];
  assert.equal(run("--off"), `0 以后不再检查新版。想恢复时运行：node "${home}${place}" --on`); const off = kept(); assert.equal(newsIn(off), "");
  assert.match(run(), /^0 .*检查新版关着/); assert.equal(run("--look"), "0"); assert.deepEqual(kept(), off);
  assert.equal(run("--on"), "0 已恢复，每天会查一次新版。"); assert.match(newsIn(kept()), /已经有 9\.5\.0/, "what is known is news again");
});

test("a GitHub that never answers is given up in time, with every program that was started", async t => {
  const home = temporary(), env = { HOME: home, XDG_CONFIG_HOME: home, NO_PROXY: "", GIT_TERMINAL_PROMPT: "0", GCM_INTERACTIVE: "never" }, server = createServer();
  const ended = new Promise(done => server.on("connection", socket => { t.after(() => socket.destroy()); socket.on("error", () => {}).on("close", done).resume(); }));
  await new Promise(done => server.listen(0, "127.0.0.1", done)); t.after(() => server.close());
  assert.equal(await output("git", ["ls-remote", `${REPOSITORY}.git`], 5_000, { ...env, HTTPS_PROXY: `http://127.0.0.1:${server.address().port}` }), undefined);
  // The connection lasts as long as the last of them.
  const late = new Promise(done => setTimeout(done, 60_000, "still there").unref());
  assert.notEqual(await Promise.race([ended, late]), "still there");
  assert.equal(await output("no such program", [], 2_500), undefined);
});

test("Codex reads of it below the receipt of a review, once a day", async t => {
  const home = temporary(), hub = github(home), requests = join(home, ".local/share/codex-review/requests"); hub.tag("v9.0.0");
  // Stands for the extension, which takes every request at once.
  const timer = setInterval(() => {
    for (const name of existsSync(requests) ? readdirSync(requests) : []) {
      const base = /^(.+)\.request\.json$/.exec(name)?.[1];
      if (base && !existsSync(join(requests, `${base}.claimed.json`))) put(requests, { [`${base}.claimed.json`]: "{}", [`${base}.result.json`]: { status: "opened", title: "甲 协作复核", section: "filed" } });
    }
  }, 50);
  t.after(() => clearInterval(timer));
  // Whatever goes wrong here, no window of the real Claude opens.
  put(home, { "calm.mjs": `import cp from "node:child_process"; import { syncBuiltinESMExports } from "node:module";
const { spawn } = cp; cp.spawn = (program, ...rest) => program === "rundll32.exe" ? { unref() {} } : spawn(program, ...rest); syncBuiltinESMExports();` });
  const review = () => new Promise(done => {
    const child = spawn(process.execPath, ["--import", pathToFileURL(join(home, "calm.mjs")).href, join(SCRIPTS, "ask-claude.mjs"), "--folder", home], { env: { ...hub.env, CODEX_THREAD_ID: "" }, windowsHide: true, stdio: ["pipe", "pipe", "inherit"] });
    let text = ""; child.stdout.setEncoding("utf8").on("data", part => { text += part; });
    child.on("close", () => done(text)); child.stdin.end("请审核");
  });
  const [first, second] = [await review(), await review()], at = first.indexOf("\n\n【协作通道补丁有新版】");
  assert.ok(at > 0 && first.includes("已经有 9.0.0"), first);
  assert.equal(second.trim(), first.slice(0, at), "the receipt itself is the same");
});

// The real Claude, with a model on this computer that answers 好. The key is made up and the proxy
// leads nowhere, so nothing of this reaches anybody.
const claude = process.env.REVIEW_TEST_CLAUDE;
test("Claude reads of it beside what the user writes, once a day", { skip: !claude && "set REVIEW_TEST_CLAUDE to the path of claude.exe to run it", timeout: 300_000 }, async t => {
  const home = temporary(), hub = github(home), asked = []; hub.tag("v9.0.0"); mkdirSync(join(home, "project"));
  const server = http.createServer((request, response) => {
    let body = ""; request.setEncoding("utf8").on("data", part => { body += part; }).on("end", () => {
      const { model, stream, messages } = body ? JSON.parse(body) : {}, usage = { input_tokens: 1, output_tokens: 1 }, answer = { id: "msg_1", type: "message", role: "assistant", model, content: [], stop_reason: null, stop_sequence: null, usage };
      if (messages) asked.push(messages);
      if (!stream) return response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ ...answer, ...usage, content: [{ type: "text", text: "好" }], stop_reason: "end_turn" }));
      const events = { message_start: { message: answer }, content_block_start: { index: 0, content_block: { type: "text", text: "" } }, content_block_delta: { index: 0, delta: { type: "text_delta", text: "好" } }, content_block_stop: { index: 0 }, message_delta: { delta: { stop_reason: "end_turn", stop_sequence: null }, usage }, message_stop: {} };
      response.writeHead(200, { "content-type": "text/event-stream" }).end(Object.entries(events).map(([type, data]) => `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`).join(""));
    });
  });
  await new Promise(done => server.listen(0, "127.0.0.1", done));
  const env = Object.fromEntries(Object.entries(hub.env).filter(([name]) => !/^(?:anthropic|claude|codex|multi_agent)/i.test(name) && !/_proxy$/i.test(name)));
  Object.assign(env, { APPDATA: join(home, "roaming"), LOCALAPPDATA: join(home, "local"), TEMP: home, TMP: home, ANTHROPIC_BASE_URL: `http://127.0.0.1:${server.address().port}`, ANTHROPIC_API_KEY: "made-up", CLAUDE_CODE_ENTRYPOINT: "claude-desktop", CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1", DISABLE_AUTOUPDATER: "1", HTTPS_PROXY: "http://127.0.0.1:9", HTTP_PROXY: "http://127.0.0.1:9", NO_PROXY: "127.0.0.1" });
  const child = spawn(claude, ["-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose", "--plugin-dir", resolve("plugin/codex-review")], { cwd: join(home, "project"), env, windowsHide: true, stdio: ["pipe", "pipe", "ignore"] });
  t.after(() => { child.kill(); server.close(); });
  let printed = ""; child.stdout.setEncoding("utf8").on("data", part => { printed += part; });
  const turns = () => printed.split('"type":"result"').length;
  // As the desktop app hands over what the user typed. It adds an origin to what a program wrote.
  const say = async (text, origin) => {
    const before = turns(); child.stdin.write(`${JSON.stringify({ type: "user", client_platform: "desktop_app", ...origin && { origin: { kind: origin } }, message: { role: "user", content: [{ type: "text", text }] }, parent_tool_use_id: null, session_id: "" })}\n`);
    while (turns() === before) await sleep(100);
    const messages = asked.findLast(all => JSON.stringify(all).includes(text));
    return JSON.stringify(messages.slice(messages.findLastIndex(({ role }) => role === "assistant") + 1));
  };
  const words = "【协作通道补丁有新版】"; await say("第一句");
  // By now it has looked by itself, and git found what stands for GitHub.
  while (!newsIn(readState(join(home, ".local/share/codex-review/update")))) await sleep(100);
  assert.ok(!(await say("程序写的一句", "auto-continuation")).includes(words));
  const told = await say("第二句"); assert.ok(told.includes(words) && told.includes("已经有 9.0.0") && told.includes('"第二句"'), told);
  assert.ok(!(await say("第三句")).includes(words));
  assert.ok(existsSync(join(home, ".local/share/codex-review/update", claimOf(Date.now()))));
});
