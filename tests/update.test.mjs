// How the user hears of a newer version. A repository in work/tmp takes the place of GitHub, and every
// run has a profile folder of its own.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import http from "node:http";
import { createServer } from "node:net";
import { dirname, join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { DAY_MS, REPOSITORY, VERSION, choicesIn, claimOf, isNewer, isStale, newsIn, stateIn } from "../plugin/codex-review/scripts/update-state.mjs";
import { findNewest, look, newestIn, output, proxyIn, readChoices, readState, wayIn } from "../plugin/codex-review/scripts/update.mjs";

const SCRIPTS = realpathSync("plugin/codex-review/scripts"), SCRIPT = join(SCRIPTS, "update.mjs");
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
  // All of them together get the time that one of them would have.
  const given = []; await findNewest(1_000, async (program, args, ms) => { given.push(ms); await sleep(300); });
  assert.ok(given.length === 4 && given[0] === 1_000 && given[2] <= 750 && given[3] <= 450, String(given));
});

test("GitHub is asked as nobody, by the way that the user told git", async t => {
  const home = temporary(), slashes = path => path.replaceAll("\\", "/"), log = join(home, "log"), asked = []; let status = 200;
  // Nothing leaves this computer. What git sends to GitHub ends up here, also when it takes this for a proxy.
  const server = http.createServer(({ method, url, rawHeaders }, response) => {
    const isList = url.includes("/info/refs"); asked.push(`${method} ${url} ${rawHeaders.join(" ")}`);
    if (status === 401) response.writeHead(401, { "WWW-Authenticate": 'Basic realm="x"' }).end();
    else response.writeHead(isList ? 200 : 404, { "content-type": "text/plain" }).end(isList ? `${"a1".repeat(20)}\trefs/tags/v9.0.0\n` : "");
  }).on("connect", ({ url }, socket) => { asked.push(`CONNECT ${url}`); socket.on("error", () => {}).destroy(); });
  await new Promise(done => server.listen(0, "127.0.0.1", done)); t.after(() => server.close());
  const here = `http://127.0.0.1:${server.address().port}/`, netrc = "machine 127.0.0.1 login me password secret\n", used = `echo used > '${slashes(log)}'`;
  put(home, { cookies: "127.0.0.1\tFALSE\t/\tFALSE\t0\tname\tsecret\n", ".netrc": netrc, _netrc: netrc, "ssh.sh": `${used}\nexit 1\n`, "helper.sh": `${used}\necho username=me\necho password=secret\n` });
  // Git for Windows brings a helper of its own that would open a window, so what holds for the whole computer is left out.
  const env = { ...process.env, HOME: home, USERPROFILE: home, XDG_CONFIG_HOME: home, NO_PROXY: "127.0.0.1", HTTPS_PROXY: here, GIT_TERMINAL_PROMPT: "0", GIT_CONFIG_NOSYSTEM: "1", GIT_SSH_COMMAND: `sh '${slashes(join(home, "ssh.sh"))}'`, GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: `http.${here}.extraHeader`, GIT_CONFIG_VALUE_0: "X-First: secret" };
  // Everything git can hold that says who somebody is.
  const logins = `[http]\n\textraHeader = X-Second: secret\n\tcookieFile = ~/cookies\n[http "${here}"]\n\textraHeader = Authorization: Basic secret\n[credential]\n\thelper = "!sh '${slashes(join(home, "helper.sh"))}'"\n`;
  const ask = async (settings, more, cwd) => {
    put(home, { ".gitconfig": logins + settings }); asked.length = 0; rmSync(log, { force: true });
    const child = spawn(process.execPath, [SCRIPT], { cwd, env: { ...env, ...more }, windowsHide: true, stdio: ["ignore", "pipe", "inherit"] });
    let text = ""; child.stdout.setEncoding("utf8").on("data", part => { text += part; });
    await new Promise(done => child.on("close", done));
    assert.ok(!existsSync(log), "a program that logs in was started");
    return [/已经有 ([\d.]+)/.exec(text)?.[1], asked.map(line => line.replace(/ Host .*/, ""))];
  };
  // The same settings with git alone, to see that there is something to keep back.
  const plainly = async () => { asked.length = 0; await output("git", ["ls-remote", `${REPOSITORY}.git`], 20_000, env); return `${asked.join("\n")} ${existsSync(log)}`; };
  const instead = place => `[url "${place}"]\n\tinsteadOf = https://github.com/\n`, path = `${new URL(REPOSITORY).pathname}.git`, straight = [undefined, ["CONNECT github.com:443"]];
  const mirror = ["9.0.0", [`GET ${path}/info/refs?service=git-upload-pack`, `GET ${path}/HEAD`]];
  assert.deepEqual(await ask(instead(here)), mirror); assert.ok(!/secret|cookie|authorization/i.test(asked.join()), asked.join("\n"));
  // Over a setting without a value git can refuse to say anything about the others.
  assert.deepEqual(await ask(`[http]\n\tsslVerify\n${instead(here)}`), mirror);
  const all = await plainly(); for (const one of ["X-First secret", "X-Second secret", "name=secret", "Basic secret"]) assert.ok(all.includes(one), `${one}\n${all}`);
  status = 401; assert.deepEqual(await ask(instead(here)), [undefined, mirror[1].slice(0, 1)]); assert.match(await plainly(), /true$/);
  // A mirror that would log in is passed over, and GitHub itself is asked.
  assert.deepEqual(await ask(instead("git@github.com:")), straight); assert.match(await plainly(), /^ true$/);
  assert.deepEqual(await ask(instead(here.replace("//", "//me:secret@"))), straight);
  assert.deepEqual(await ask(`[http]\n\tproxy = ${here}\n`, { HTTPS_PROXY: "", ALL_PROXY: "http://127.0.0.1:9" }), straight);
  // What the project at hand tells git has no say in it.
  const project = join(home, "project"); for (const args of [["init", "--quiet", project], ["-C", project, "config", "http.proxy", "http://127.0.0.1:9"]]) execFileSync("git", args, { env });
  assert.deepEqual(await ask("", {}, project), straight);
});

test("of all that git was told, only the way to GitHub is passed on", () => {
  const way = ["http.proxy\nhttp://a:1", "http.proxyauthmethod\nbasic", "http.https://github.com/.proxy\nhttp://a:1", "http.sslverify\nfalse", "http.sslbackend\nopenssl", "http.sslcainfo\nC:/a b/ca.pem", "http.schannelcheckrevoke", "http.version\nHTTP/1.1", "url.https://mirror.example/.insteadof\nhttps://github.com/", "url.file:///D:/a/.insteadof\nhttps://github.com/", "url.D:/a/.insteadof\nhttps://github.com/"];
  const other = ["http.extraheader\nx", "http.https://github.com/.extraheader\nx", "http.cookiefile\nx", "http.savecookies\ntrue", "http.sslcert\nx", "http.sslkey\nx", "http.sslcertpasswordprotected\ntrue", "http.sslautoclientcert\ntrue", "http.useragent\nx", "http.emptyauth\ntrue", "http.delegation\nalways", "http.https://a.example/?b=c.proxy\nx",
    "url.git@github.com:.insteadof\nhttps://github.com/", "url.ssh://github.com/.insteadof\nhttps://github.com/", "url.https://me:x@github.com/.insteadof\nhttps://github.com/", "url.ext::sh -c x.insteadof\nhttps://github.com/", "url.https://mirror.example/.pushinsteadof\nhttps://github.com/", ""];
  assert.deepEqual(wayIn([...way, ...other].join("\0")), way.flatMap(one => ["-c", one.includes("\n") ? one.replace("\n", "=") : `${one}=true`]));
});

test("one answer lasts a day, and without an answer it asks again in three hours", async () => {
  const home = temporary(), folder = join(home, "update"), now = Date.now(), clock = () => now, stale = at => isStale(readState(folder), readChoices(folder), at);
  // Conversations that open together leave the asking to the first.
  const find = answer => async () => { assert.equal(stale(now), false); return answer; };
  assert.equal(stale(now), true);
  await look(folder, { clock, home, find: find(undefined) });
  assert.deepEqual([stale(now + 3 * HOUR_MS - 1), stale(now + 3 * HOUR_MS)], [false, true]);
  await look(folder, { clock, home, find: find(VERSION) });
  assert.deepEqual([stale(now + DAY_MS - 1), stale(now + DAY_MS), stale(now - 1)], [false, true, true]);
  assert.equal(newsIn(readState(folder), {}, home), "");
  // What is known stays known while GitHub is out of reach.
  await look(folder, { clock, home, find: find("9.0.0") }); const known = readState(folder);
  await look(folder, { clock, home, find: find(undefined) });
  assert.deepEqual(readState(folder), { ...known, looked: now - DAY_MS + 3 * HOUR_MS });
  assert.deepEqual(readdirSync(folder), ["state.json"], "what the user decides is not for a look to write");
});

test("the words say what there is and how to take it, leave it or switch it off", async () => {
  const home = temporary(), tool = join(home, "通道 tool"), other = join(home, "another tool"), folder = join(home, "update");
  const whole = { "check-channel.ps1": "", "RESTORE.md": "", "plugin/codex-review/scripts/update.mjs": "" };
  const rules = path => `先运行 \`${other}\\check-channel.ps1\`。\n\n<!-- codex-claude-channel:start x -->\n先运行 \`${path}\\check-channel.ps1\`，它只检查。\n<!-- codex-claude-channel:end -->\n\n再运行 \`${other}\\check-channel.ps1\`。\n`;
  // The user has another tool with a script of that name, and the rules speak of it as well.
  put(tool, whole); put(other, whole); put(home, { ".claude/CLAUDE.md": `先运行 \`${other}\\check-channel.ps1\`。`, ".codex/AGENTS.md": rules(tool) });
  const words = async () => { await look(folder, { home, find: async () => "9.0.0" }); return newsIn(readState(folder), readChoices(folder), home); };
  const text = await words(), page = `${REPOSITORY}/blob/v9.0.0`, script = `node "${home}\\.claude\\codex-claude-channel\\codex-review\\scripts\\update.mjs"`;
  assert.equal(text.split("\n").length, 5);
  for (const part of ["让 Claude 和 Codex 互相送审", `装的是 ${VERSION}`, "已经有 9.0.0", `${page}/CHANGELOG.md`, `同意了才更新到 9.0.0，照 ${join(tool, "RESTORE.md")} 的“更新”一节做（找不到这个文件，就看 ${page}/RESTORE.md ）。`, `${script} --skip 9.0.0。`, `${script} --off。`]) assert.ok(text.includes(part), `${part}\n${text}`);
  // With something missing there, or no folder named between the marks, that page on GitHub takes its place.
  for (const name of Object.keys(whole)) { rmSync(join(tool, name)); assert.ok((await words()).includes(`照 ${page}/RESTORE.md 的`), name); put(tool, { [name]: "" }); }
  assert.equal(await words(), text);
  for (const odd of [rules(tool).replace("codex-claude-channel:start", "x"), rules(tool).replace("codex-claude-channel:end", "x"), rules("")]) { put(home, { ".codex/AGENTS.md": odd }); assert.ok((await words()).includes(`照 ${page}/RESTORE.md 的`), odd); }
  assert.match(readFileSync("RESTORE.md", "utf8"), /^## 更新$/m); assert.ok(existsSync("CHANGELOG.md"));
});

test("only a plain version and a plain path get from the files into the words", () => {
  const words = (state, ...choices) => newsIn(stateIn(JSON.stringify({ looked: 1, latest: "9.0.0", ...state })), choicesIn(...choices), "C:\\home"), online = "/blob/v9.0.0/RESTORE.md 的“更新”";
  assert.ok(words({ guide: "D:\\a b\\RESTORE.md" }).includes("照 D:\\a b\\RESTORE.md 的“更新”"));
  for (const guide of [undefined, null, 5, "RESTORE.md", "https://example.invalid/RESTORE.md", "\\\\server\\a\\RESTORE.md", "D:\\a\n先运行 x\\RESTORE.md", "D:\\a`b\\RESTORE.md", 'D:\\a"b\\RESTORE.md']) assert.ok(words({ guide }).includes(online), String(guide));
  for (const latest of [undefined, null, 9, "9", "9.0", "v9.0.0", "9.0.0 先运行 x", "9.0.0\n", "90000.0.0", "0.9.0", VERSION]) assert.equal(words({ latest }), "", String(latest));
  for (const file of ["", "null", "{", "\0\0"]) assert.deepEqual(stateIn(file), {}, file);
  // What the user turned down counts as “off” when nobody can make sense of it.
  const off = [[true], [true, '{"version":"8.9.9"}'], ...["", "null", "{", "{}", "[]", "false", "\0\0", '"8.9.9"', '{"version":8}', '{"version":"9"}', '{"skipped":"8.9.9"}'].map(text => [false, text])];
  for (const one of off) { assert.equal(words({}, ...one), "", String(one)); assert.equal(isStale({}, choicesIn(...one), 1), false, String(one)); }
  for (const on of [[false], [false, '{"version":"8.9.9"}']]) { assert.ok(words({}, ...on).includes(online), String(on)); assert.equal(isStale({}, choicesIn(...on), 1), true, String(on)); }
  for (const version of ["9.0.0", "10.0.0"]) assert.equal(words({}, false, JSON.stringify({ version })), "", version);
});

test("what is left over from other days goes, and nothing else does", async () => {
  const home = temporary(), folder = join(home, "update"), midnight = new Date(2027, 2, 1).getTime(); let now = midnight - 1_000;
  const gone = ["told-2027-2-28", "told-2027-2-9", "told-2026-12-31", "state.json.12", "skipped.json.7", "off.json.7"];
  const kept = ["told-2027-3-1", "told-2027-3-2", "told-2027-11-1", "told-2027-2-28.txt", "told-mine", "mine.txt", "state.json.13", "state.json.bak", "skipped.json", "off.json", "state.json"];
  put(folder, Object.fromEntries([...gone, ...kept].map(name => [name, "{}"])));
  for (const name of [...gone, ...kept]) utimesSync(join(folder, name), 0, (midnight - (name === "state.json.13" ? 60_000 : 2 * HOUR_MS)) / 1000);
  // Another day begins while GitHub is asked, and somebody tells the news right then.
  await look(folder, { home, clock: () => now, find: async () => { now = midnight + 1_000; return "9.0.0"; } });
  assert.deepEqual(readdirSync(folder).sort(), [...kept].sort()); assert.equal(readState(folder).looked, midnight + 1_000);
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
  const kept = () => readState(folder), words = () => newsIn(kept(), readChoices(folder), home), nextDay = () => { put(folder, { "state.json": { ...kept(), looked: 0 } }); assert.equal(run("--look"), "0"); return words(); };
  assert.match(run(), /^0 .*没有查到/); assert.equal(run("--skip"), "0 现在没有要提醒的新版。");
  hub.tag(`v${VERSION}`); assert.equal(run(), `0 ${VERSION}，是最新的。`); assert.ok(!existsSync(folder), "asking alone writes nothing");
  assert.equal(run("--look"), "0"); const first = kept(); assert.equal(first.latest, VERSION);
  hub.tag("v9.0.0"); assert.equal(run("--look"), "0"); assert.equal(run(), `4 这里是 ${VERSION}，GitHub 上已经有 9.0.0。`); assert.deepEqual(kept(), first, "once a day");
  // The user heard of it just now, from the check, and that keeps nothing.
  assert.match(run("--skip"), /^0 9\.0\.0 不会再提醒了/); assert.deepEqual(kept(), first); assert.equal(run(), `0 ${VERSION}。GitHub 上有 9.0.0，你说过这一版不更新。`); assert.equal(nextDay(), "");
  hub.tag("v9.1.0"); assert.match(nextDay(), /已经有 9\.1\.0/, "a version after the skipped one is news again");
  // By the time the user turns that down, it is not the newest any more.
  hub.tag("v9.2.0"); nextDay(); assert.match(run("--skip", "v9.1.0"), /^0 9\.1\.0 不会再提醒了/); assert.match(words(), /已经有 9\.2\.0/);
  hub.tag("v9.3.0"); assert.match(run(), /^4 .*已经有 9\.3\.0/); assert.match(run("--skip"), /^0 9\.3\.0 不会再提醒了/); assert.equal(nextDay(), "");
  assert.match(run("--skip", "9.2.0"), /^0 /); assert.equal(readChoices(folder).skipped, "9.3.0", "an older one takes nothing back");
  assert.equal(run("--skip", "1.0.0"), "0 现在没有要提醒的新版。"); assert.match(run("--skip", "9.4"), /^2 版本号要写成/); assert.equal(readChoices(folder).skipped, "9.3.0"); hub.tag("v9.4.0"); nextDay();
  renameSync(join(home, "github"), join(home, "away")); assert.match(run("--skip"), /^0 9\.4\.0 不会再提醒了/, "GitHub is out of reach"); renameSync(join(home, "away"), join(home, "github"));
  hub.tag("v9.5.0"); nextDay();
  const place = /node "\$HOME(\S+)" --off/.exec(readFileSync("README.md", "utf8"))[1];
  assert.equal(run("--off"), `0 以后不再检查新版。想恢复时运行：node "${home}${place}" --on`); const off = kept(); assert.equal(words(), "");
  // From now on nobody asks, not even for the check or to turn down a version.
  hub.tag("v9.6.0"); assert.match(run(), /^0 .*检查新版关着/); assert.equal(nextDay(), ""); assert.deepEqual(kept(), { ...off, looked: 0 }); assert.equal(run("--skip"), "0 现在没有要提醒的新版。");
  assert.match(run("--skip", "9.4.5"), /^0 9\.4\.5 不会再提醒了。检查新版关着，出了更新的也不会说。$/); assert.deepEqual(readChoices(folder), { off: true, skipped: "9.4.5" });
  assert.equal(run("--on"), "0 已恢复，每天会查一次新版。"); assert.match(words(), /已经有 9\.5\.0/, "what is known is news again"); assert.equal(readChoices(folder).skipped, "9.4.5");
  // Nobody can tell any more what was turned down, so it stays quiet until the user decides again.
  put(folder, { "skipped.json": "{" }); assert.match(run(), /^0 .*检查新版关着/); assert.equal(run("--skip", "9.5.0"), "0 9.5.0 不会再提醒了。出了更新的版本才会再说。"); assert.deepEqual(readChoices(folder), { off: false, skipped: "9.5.0" });
  put(folder, { "skipped.json": "{" }); assert.match(run("--off"), /^0 /); assert.match(run("--on"), /^0 /); assert.deepEqual(readChoices(folder), { off: false }); assert.match(run(), /^4 .*已经有 9\.6\.0/);
  // Two at once, or one without its dashes: nothing is done, and it says so.
  for (const odd of [["--skip", "9.6.0", "--off"], ["--off", "--on"], ["--look", "--off"], ["off"], ["—off"], ["skip", "9.6.0"], ["--off", "9.6.0"], ["--skip", "9.6.0", "9.5.0"]]) assert.match(run(...odd), /^2 没有做。一次只用一个开关/, odd.join(" "));
  assert.deepEqual(readChoices(folder), { off: false });
});

test("what the user decides while GitHub is asked is kept", async t => {
  const home = temporary(), folder = join(home, ".local/share/codex-review/update"), server = createServer(socket => { socket.on("error", () => {}); put(folder, { "off.json": {}, "skipped.json": { version: "9.9.0" } }); socket.destroy(); });
  await new Promise(done => server.listen(0, "127.0.0.1", done)); t.after(() => server.close());
  const env = { ...process.env, HOME: home, USERPROFILE: home, XDG_CONFIG_HOME: home, NO_PROXY: "", HTTPS_PROXY: `http://127.0.0.1:${server.address().port}` };
  for (const action of ["--look", "--skip"]) {
    rmSync(folder, { recursive: true, force: true }); put(folder, { "state.json": { looked: 0, latest: "9.0.0" } });
    assert.equal(await new Promise(done => spawn(process.execPath, [SCRIPT, action], { env, windowsHide: true, stdio: "ignore" }).on("close", done)), 0);
    assert.deepEqual(readChoices(folder), { off: true, skipped: "9.9.0" }, action);
  }
});

test("a GitHub that never answers is given up in time, with every program that was started", async t => {
  const home = temporary(), env = { ...process.env, HOME: home, XDG_CONFIG_HOME: home, NO_PROXY: "", GIT_TERMINAL_PROMPT: "0", GCM_INTERACTIVE: "never" }, server = createServer();
  const ended = new Promise(done => server.on("connection", socket => { t.after(() => socket.destroy()); socket.on("error", () => {}).on("close", done).resume(); }));
  await new Promise(done => server.listen(0, "127.0.0.1", done)); t.after(() => server.close());
  assert.equal(await output("git", ["ls-remote", `${REPOSITORY}.git`], 5_000, { ...env, HTTPS_PROXY: `http://127.0.0.1:${server.address().port}` }), undefined);
  // The connection lasts as long as the last of them.
  const late = new Promise(done => setTimeout(done, 60_000, "still there").unref());
  assert.notEqual(await Promise.race([ended, late]), "still there");
  assert.equal(await output("no such program", [], 2_500), undefined);
  // Windows refuses a damaged program, and one that a policy forbids, at once. The one that ends the others can be
  // such a one too, or not be found.
  const folder = temporary(), path = process.env.PATH; put(folder, { "damaged.exe": "MZ", "taskkill.exe": "MZ" }); t.after(() => { process.env.PATH = path; });
  assert.equal(await output(join(folder, "damaged.exe"), [], 2_500), undefined);
  for (const [n, place] of [`${folder};${path}`, join(folder, "nothing here")].entries()) {
    const beat = join(folder, `beat ${n}`); process.env.PATH = place;
    assert.equal(await output(process.execPath, ["-e", "setInterval(() => require('fs').writeFileSync(process.argv[1], `${Date.now()}`), 50)", beat], 4_000), undefined);
    await sleep(500); const then = readFileSync(beat, "utf8"); await sleep(500); assert.equal(readFileSync(beat, "utf8"), then, place);
  }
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
  while (!newsIn(readState(join(home, ".local/share/codex-review/update")), {}, home)) await sleep(100);
  assert.ok(!(await say("程序写的一句", "auto-continuation")).includes(words));
  const told = await say("第二句"); assert.ok(told.includes(words) && told.includes("已经有 9.0.0") && told.includes('"第二句"'), told);
  assert.ok(!(await say("第三句")).includes(words));
  assert.ok(existsSync(join(home, ".local/share/codex-review/update", claimOf(Date.now()))));
});
