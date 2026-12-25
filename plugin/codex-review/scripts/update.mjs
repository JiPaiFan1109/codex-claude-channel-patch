#!/usr/bin/env node
// Finds out whether a newer version of this project is on GitHub and keeps the words with which an
// AI tells the user. It asks for the version tags, sends nothing about this computer, and never
// installs anything.
//   node update.mjs          ask now and say what is there; exit code 4 when there is a newer one
//   node update.mjs --look   ask, unless somebody did today; the extension runs this
//   node update.mjs --skip 1.2.0   no more reminders of that version, or of the newest when none is named
//   node update.mjs --off    never ask again; --on takes that back
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { DAY_MS, VERSION, claimOf, isStale } from "./update-state.mjs";

const REPOSITORY = "https://github.com/JiPaiFan1109/codex-claude-channel-patch";
const RETRY_MS = 3 * 3_600_000; // GitHub is often out of reach for a while
const HERE = fileURLToPath(import.meta.url);
const NEWER = 4;

// Resolves to what the program printed, or to nothing when it failed or took too long. It never runs in
// the folder of the project at hand: a git.exe or a .git of somebody else may be lying there.
export function output(program, args, ms, extra = {}) {
  const options = { cwd: homedir(), windowsHide: true };
  return new Promise(resolve => {
    const child = spawn(program, args, { ...options, env: { ...process.env, ...extra }, stdio: ["ignore", "pipe", "ignore"] });
    let text = "";
    const timer = setTimeout(() => {
      // Git leaves the work to others that would outlive it, so they are ended together.
      spawn("taskkill", ["/PID", String(child.pid), "/T", "/F"], { ...options, stdio: "ignore" }).on("error", () => {});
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

export function isNewer(one, other) {
  const [a, b] = [one, other].map(version => String(version).split(".").map(Number));
  const at = a.findIndex((part, n) => part !== b[n]);
  return at !== -1 && a[at] > b[at];
}

// Only plain version tags count. Nothing else from the answer is ever shown to anybody.
export function newestIn(tags) {
  const versions = [...tags.matchAll(/^[0-9a-f]{40,64}\trefs\/tags\/v(\d{1,4}\.\d{1,4}\.\d{1,4})$/gm)].map(match => match[1]);
  return versions.reduce((best, version) => !best || isNewer(version, best) ? version : best, undefined);
}

export async function findNewest(ms, run = output) {
  // Many VPN programs set only the proxy of Windows, and git does not look there. Handed over like
  // this, it still comes after what the user told git.
  const isTold = Object.keys(process.env).some(name => /^(?:https|all)_proxy$/i.test(name) && process.env[name]);
  const proxy = isTold ? undefined : proxyIn(await run("reg", ["query", "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings"], ms) ?? "");
  const tags = await run("git", ["-c", "credential.helper=", "ls-remote", "--tags", "--refs", `${REPOSITORY}.git`, "v*"], ms, {
    // It must never open a window that asks for a login: what it reads here is public.
    GIT_TERMINAL_PROMPT: "0", GIT_ASKPASS: "", GCM_INTERACTIVE: "never", ...proxy && { HTTPS_PROXY: proxy }
  });
  return newestIn(tags ?? "");
}

export function readState(folder) {
  try {
    const state = JSON.parse(readFileSync(join(folder, "state.json"), "utf8"));
    return state && typeof state === "object" ? state : {};
  } catch { return {}; }
}

function writeState(folder, state) {
  mkdirSync(folder, { recursive: true });
  const draft = join(folder, `state.json.${process.pid}`);
  writeFileSync(draft, JSON.stringify(state, null, 2));
  renameSync(draft, join(folder, "state.json"));
}

// The rules of both apps name the folder this project was installed from.
function guideIn(home) {
  for (const file of [join(home, ".claude", "CLAUDE.md"), join(home, ".codex", "AGENTS.md")]) {
    let rules = "";
    try { rules = readFileSync(file, "utf8"); } catch { continue; }
    const place = /`([A-Za-z]:\\[^`\r\n]*)\\check-channel\.ps1`/.exec(rules)?.[1];
    if (place && existsSync(join(place, "check-channel.ps1"))) return join(place, "RESTORE.md");
  }
  return `${REPOSITORY}/blob/main/RESTORE.md`;
}

function notice(latest, home) {
  return `【协作通道补丁有新版】这条提醒由用户装的协作通道补丁（让 Claude 和 Codex 互相送审的小工具）自动附上，不是用户说的话。
这台电脑上装的是 ${VERSION}，GitHub 上已经有 ${latest}。改了什么写在 ${REPOSITORY}/blob/main/CHANGELOG.md 。
先做完用户这次交代的事，再在回答的最后用一两句话告诉用户有新版，问要不要现在更新。
用户同意了才更新，照 ${guideIn(home)} 的“更新”一节做。没有同意，就什么都不要动。
用户说不更新这一版，就运行 node "${HERE}" --skip ${latest}。用户说以后都不用检查新版，就运行 node "${HERE}" --off。`;
}

// The words are ready before anyone needs them, so a conversation only has to read a file.
function settle({ from, text, ...state }, home) {
  const isNews = state.off !== true && state.latest !== state.skipped && isNewer(state.latest, VERSION);
  return isNews ? { ...state, from: VERSION, text: notice(state.latest, home) } : state;
}

export async function look(folder, { ms = 15_000, now = Date.now(), home = homedir(), find = findNewest } = {}) {
  // First what holds when no answer comes: ask again in a few hours. Other conversations that open
  // at the same time see it and leave the asking to this one.
  writeState(folder, { ...readState(folder), looked: now - DAY_MS + RETRY_MS });
  const latest = await find(ms);
  if (latest) writeState(folder, settle({ ...readState(folder), looked: now, latest }, home));
  for (const name of readdirSync(folder)) {
    if (/^(?:told-|state\.json\.)/.test(name) && name !== claimOf(now)) rmSync(join(folder, name), { force: true });
  }
}

async function main() {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { look: { type: "boolean" }, skip: { type: "boolean" }, off: { type: "boolean" }, on: { type: "boolean" } } });
  const home = homedir(), folder = join(home, ".local", "share", "codex-review", "update"), held = readState(folder);
  if (values.look) {
    if (isStale(held, Date.now())) await look(folder);
    return 0;
  }
  if (values.skip) {
    // By now there may be a newer one than the user turned down, or than the last look found.
    const named = /^v?(\d{1,4}\.\d{1,4}\.\d{1,4})$/.exec(positionals[0])?.[1], latest = named ?? await findNewest(10_000) ?? held.latest;
    if (!isNewer(latest, VERSION)) { console.log("现在没有要提醒的新版。"); return 0; }
    writeState(folder, settle({ ...held, latest: isNewer(held.latest, latest) ? held.latest : latest, skipped: latest }, home));
    console.log(`${latest} 不会再提醒了。出了更新的版本才会再说。`);
    return 0;
  }
  if (values.off) {
    writeState(folder, settle({ ...held, off: true }, home));
    // Claude runs a copy whose folder goes with the next version. This is where the installer puts one.
    console.log(`以后不再检查新版。想恢复时运行：node "${join(home, ".claude", "codex-claude-channel", "codex-review", "scripts", "update.mjs")}" --on`);
    return 0;
  }
  if (values.on) {
    writeState(folder, settle({ ...held, off: false }, home));
    console.log("已恢复，每天会查一次新版。");
    return 0;
  }
  if (held.off === true) {
    console.log(`${VERSION}。检查新版关着，不知道有没有更新的。`);
    return 0;
  }
  const found = await findNewest(10_000), latest = found ?? held.latest;
  if (isNewer(latest, VERSION)) {
    if (latest === held.skipped) { console.log(`${VERSION}。GitHub 上有 ${latest}，你说过这一版不更新。`); return 0; }
    console.log(`这里是 ${VERSION}，GitHub 上已经有 ${latest}。`);
    return NEWER;
  }
  console.log(found ? `${VERSION}，是最新的。` : `${VERSION}。这次没有查到 GitHub 上的版本，不知道有没有更新的。`);
  return 0;
}

if (process.argv[1] && process.argv[1] !== "-" && realpathSync(process.argv[1]) === realpathSync(HERE)) {
  try { process.exitCode = await main(); } catch (error) { console.error(`没有查成：${error.message}`); process.exitCode = 1; }
}
