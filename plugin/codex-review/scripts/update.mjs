#!/usr/bin/env node
// Finds out whether a newer version of this project is on GitHub and keeps the answer, for an AI to tell
// the user. It asks for the version tags, sends nothing about this computer, and never installs anything.
//   node update.mjs          ask now and say what is there; exit code 4 when there is a newer one
//   node update.mjs --look   ask, unless somebody did today; the extension runs this
//   node update.mjs --skip 1.2.0   no more reminders of that version, or of the newest when none is named
//   node update.mjs --off    never ask again; --on takes that back
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { DAY_MS, REPOSITORY, VERSION, choicesIn, claimOf, isNewer, isStale, newsIn, stateIn } from "./update-state.mjs";

const HOUR_MS = 3_600_000;
const RETRY_MS = 3 * HOUR_MS; // GitHub is often out of reach for a while
const HERE = fileURLToPath(import.meta.url);
const NEWER = 4;

// Resolves to what the program printed, or to nothing when it failed or took too long. It never runs in
// the folder of the project at hand: a git.exe or a .git of somebody else may be lying there.
export function output(program, args, ms, env = process.env) {
  const options = { cwd: homedir(), windowsHide: true };
  return new Promise(resolve => {
    let child;
    // When Windows does not let a program start at all, that is thrown right here.
    try { child = spawn(program, args, { ...options, env, stdio: ["ignore", "pipe", "ignore"] }); }
    catch { return resolve(undefined); }
    let text = "";
    const timer = setTimeout(() => {
      // Git leaves the work to others that would outlive it, so they are ended together.
      const alone = () => child.kill();
      try { spawn("taskkill", ["/PID", String(child.pid), "/T", "/F"], { ...options, stdio: "ignore" }).on("error", alone).on("close", alone); } catch { alone(); }
      child.stdout.destroy();
      child.unref();
      resolve(undefined);
    }, ms);
    const end = value => { clearTimeout(timer); resolve(value); };
    child.stdout.setEncoding("utf8").on("data", part => { text += part; });
    child.on("error", () => end(undefined));
    child.on("close", code => end(code === 0 ? text : undefined));
  });
}

export function proxyIn(settings) {
  if (!/^\s*ProxyEnable\s+REG_DWORD\s+0x1\s*$/m.test(settings)) return undefined;
  const server = /^\s*ProxyServer\s+REG_SZ\s+(\S+)\s*$/m.exec(settings)?.[1] ?? "";
  const address = server.includes("=") ? (/(?:^|;)https=([^;]+)/.exec(server) ?? /(?:^|;)http=([^;]+)/.exec(server))?.[1] : server;
  return address && (address.includes("://") ? address : `http://${address}`);
}

// Only plain version tags count. Nothing else from the answer is ever shown to anybody.
export function newestIn(tags) {
  const versions = [...tags.matchAll(/^[0-9a-f]{40,64}\trefs\/tags\/v(\d{1,4}\.\d{1,4}\.\d{1,4})$/gm)].map(match => match[1]);
  return versions.reduce((best, version) => !best || isNewer(version, best) ? version : best, undefined);
}

// What the user told git about the way to GitHub: a proxy, what a connection has to trust, a mirror. No mirror by SSH
// or with an account in its address, for those log in.
const WAY = /^(?:http\.(?:[^=]+\.)?(?:proxy\w*|ssl(?!cert|key|autoclientcert)\w*|schannel\w*|version)|url\.(?:(?:https?|file):\/\/|[a-z]:\/)[^@=]+\.insteadof)$/i;
export function wayIn(settings) {
  return settings.split("\0").map(entry => entry.split("\n")).filter(([name]) => WAY.test(name)).flatMap(([name, value = "true"]) => ["-c", `${name}=${value}`]);
}

// All programs together get this much time.
export async function findNewest(ms, run = output) {
  const end = Date.now() + ms, left = () => Math.max(1, end - Date.now());
  // With --path git also says where a ~ leads, but then it gives up over any setting without a value.
  const told = (time, ...how) => run("git", ["config", "-z", ...how, "--get-regexp", "^(http|url)\\."], time);
  const [settings, windows] = await Promise.all([
    told(ms, "--path").then(found => found ?? told(left())),
    run("reg", ["query", "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings"], ms)
  ]);
  // What it reads here is public, so it goes as nobody. Git would take along every header, cookie and password the
  // user gave it for GitHub, and could open a window that asks for a login. It finds none of them in a home that is not there.
  const home = join(homedir(), ".local", "share", "codex-review", "update", "nobody");
  const alone = { HOME: home, XDG_CONFIG_HOME: home, GIT_DIR: home, GIT_CONFIG_NOSYSTEM: "1", GIT_ALLOW_PROTOCOL: "file:http:https", GIT_TERMINAL_PROMPT: "0", GIT_ASKPASS: "", GCM_INTERACTIVE: "never" };
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^GIT_(?:CONFIG|SSL_CERT|SSL_KEY)/i.test(name) && !(name.toUpperCase() in alone)));
  // Many VPN programs set only the proxy of Windows, and git does not look there. Handed over like
  // this, it still comes after what the user told git.
  const isTold = Object.keys(env).some(name => /^(?:https|all)_proxy$/i.test(name) && env[name]), proxy = isTold ? undefined : proxyIn(windows ?? "");
  const tags = await run("git", [...wayIn(settings ?? ""), "ls-remote", "--tags", "--refs", `${REPOSITORY}.git`, "v*"], left(), { ...env, ...alone, ...proxy && { HTTPS_PROXY: proxy } });
  return tags === undefined ? undefined : newestIn(tags);
}

export function readState(folder) {
  try { return stateIn(readFileSync(join(folder, "state.json"), "utf8")); } catch { return {}; }
}

export function readChoices(folder) {
  let skipped;
  try { skipped = readFileSync(join(folder, "skipped.json"), "utf8"); } catch (error) { if (error.code !== "ENOENT") skipped = ""; }
  return choicesIn(existsSync(join(folder, "off.json")), skipped);
}

function write(folder, name, content) {
  mkdirSync(folder, { recursive: true });
  const draft = join(folder, `${name}.${process.pid}`);
  writeFileSync(draft, JSON.stringify(content, null, 2));
  renameSync(draft, join(folder, name));
}

// The rules of both apps name the folder this project was installed from, between two marks of its own.
// Outside of them the user can have a tool with a script of the same name.
function guideIn(home) {
  for (const file of [join(home, ".claude", "CLAUDE.md"), join(home, ".codex", "AGENTS.md")]) {
    let rules = "";
    try { rules = readFileSync(file, "utf8"); } catch { continue; }
    const own = /^[ \t]*<!-- codex-claude-channel:start\b.*?^[ \t]*<!-- codex-claude-channel:end\b/ms.exec(rules)?.[0] ?? "";
    const place = /`([A-Za-z]:\\[^`\r\n]*)\\check-channel\.ps1`/.exec(own)?.[1];
    if (place && ["check-channel.ps1", "RESTORE.md", "plugin/codex-review/scripts/update.mjs"].every(name => existsSync(join(place, name)))) return join(place, "RESTORE.md");
  }
  return undefined;
}

// What nobody needs any more: that somebody told the news on a day before today, and what a write that was
// cut off left behind.
function clean(folder, now) {
  const dayIn = name => { const [, year, month, day] = /^told-(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(name) ?? []; return year * 10_000 + month * 100 + Number(day); };
  for (const name of readdirSync(folder)) {
    try {
      const path = join(folder, name);
      if (dayIn(name) < dayIn(claimOf(now)) || (/^(?:state|skipped|off)\.json\.\d+$/.test(name) && now - statSync(path).mtimeMs > HOUR_MS)) rmSync(path);
    } catch { /* Somebody else was faster, or it goes the next time. */ }
  }
}

export async function look(folder, { ms = 15_000, clock = Date.now, home = homedir(), find = findNewest } = {}) {
  // First what holds when no answer comes: ask again in a few hours. Other conversations that open
  // at the same time see it and leave the asking to this one.
  write(folder, "state.json", { ...readState(folder), looked: clock() - DAY_MS + RETRY_MS });
  const latest = await find(ms);
  // Another day may have begun since, and the news been told on it.
  if (latest) write(folder, "state.json", { looked: clock(), latest, guide: guideIn(home) });
  clean(folder, clock());
}

async function main() {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { look: { type: "boolean" }, skip: { type: "boolean" }, off: { type: "boolean" }, on: { type: "boolean" } } });
  // Whoever writes two at once, or one without its dashes, would think that it was done.
  if (Object.keys(values).length > 1 || positionals.length > (values.skip ? 1 : 0)) { console.log("没有做。一次只用一个开关：--skip 1.2.0、--off 或者 --on。"); return 2; }
  const home = homedir(), folder = join(home, ".local", "share", "codex-review", "update"), choices = readChoices(folder);
  if (values.look) {
    if (isStale(readState(folder), choices, Date.now())) await look(folder);
    return 0;
  }
  if (values.skip) {
    // By now there may be a newer one than the user turned down, or than the last look found.
    const named = /^v?(\d{1,4}\.\d{1,4}\.\d{1,4})$/.exec(positionals[0])?.[1];
    if (positionals.length && !named) { console.log("版本号要写成 1.2.0 这样。"); return 2; }
    const latest = named ?? (choices.off ? undefined : await findNewest(10_000) ?? readState(folder).latest);
    if (!isNewer(latest, VERSION)) { console.log("现在没有要提醒的新版。"); return 0; }
    // The user may have decided something else while GitHub was asked.
    if (!isNewer(readChoices(folder).skipped, latest)) write(folder, "skipped.json", { version: latest });
    console.log(`${latest} 不会再提醒了。${readChoices(folder).off ? "检查新版关着，出了更新的也不会说。" : "出了更新的版本才会再说。"}`);
    return 0;
  }
  if (values.off || values.on) {
    if (values.off) write(folder, "off.json", {}); else rmSync(join(folder, "off.json"), { force: true });
    // What nobody can read would keep it switched off.
    if (values.on && readChoices(folder).off) rmSync(join(folder, "skipped.json"), { force: true });
    // Claude runs a copy whose folder goes with the next version. This is where the installer puts one.
    console.log(values.off ? `以后不再检查新版。想恢复时运行：node "${join(home, ".claude", "codex-claude-channel", "codex-review", "scripts", "update.mjs")}" --on` : "已恢复，每天会查一次新版。");
    return 0;
  }
  if (choices.off) {
    console.log(`${VERSION}。检查新版关着，不知道有没有更新的。`);
    return 0;
  }
  const found = await findNewest(10_000), latest = found ?? readState(folder).latest;
  if (isNewer(latest, VERSION)) {
    if (!newsIn({ latest }, choices, home)) { console.log(`${VERSION}。GitHub 上有 ${latest}，你说过这一版不更新。`); return 0; }
    console.log(`这里是 ${VERSION}，GitHub 上已经有 ${latest}。`);
    return NEWER;
  }
  console.log(found ? `${VERSION}，是最新的。` : `${VERSION}。这次没有查到 GitHub 上的版本，不知道有没有更新的。`);
  return 0;
}

if (process.argv[1] && process.argv[1] !== "-" && realpathSync(process.argv[1]) === realpathSync(HERE)) {
  try { process.exitCode = await main(); } catch (error) { console.error(`没有做成：${error.message}`); process.exitCode = 1; }
}
