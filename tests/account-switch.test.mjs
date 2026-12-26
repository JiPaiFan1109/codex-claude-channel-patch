// A Codex account change with a shared service still running. Invented logins, an own
// CODEX_HOME and plugin data folder, and every request answered on the loopback address.
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { createServer } from "node:http";
import { once } from "node:events";
import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, statSync, unlinkSync, utimesSync, writeFileSync } from "node:fs";
import { basename, join, dirname, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { install } from "../section/apply-companion.mjs";

const cli = process.env.REVIEW_TEST_CLI;
const stock = resolve("pinned/codex-plugin-cc-1.0.6/plugins/codex");
const source = join(stock, "scripts/lib/codex.mjs");
const MODE = process.env.REVIEW_TEST_STOCK_LIFECYCLE ? "stock" : "adapted";

function copy(from, to) {
  mkdirSync(to, { recursive: true });
  for (const f of readdirSync(from, { withFileTypes: true })) {
    const a = join(from, f.name), b = join(to, f.name);
    if (f.isDirectory()) copy(a, b); else writeFileSync(b, readFileSync(a), { flag: "wx" });
  }
}
const part = x => Buffer.from(JSON.stringify(x)).toString("base64url");
const token = (name, n) => [part({ alg: "none" }), part({ n, email: name + "@example.test", exp: 4102444800,
  "https://api.openai.com/auth": { chatgpt_account_id: "account-" + name, chatgpt_user_id: "user-" + name, chatgpt_plan_type: "plus" } }), "c2ln"].join(".");
const nameOf = header => { try { return JSON.parse(Buffer.from(header.split(".")[1], "base64url")).email.split("@")[0]; } catch { return "none"; } };
const attempt = work => { try { return work(); } catch (error) { return `threw: ${error.message}`; } };
const alive = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };

async function world(t) {
  assert.ok(cli && existsSync(cli) && basename(cli) === "codex.exe", "provide REVIEW_TEST_CLI");
  mkdirSync("work/tmp", { recursive: true });
  const run = mkdtempSync(resolve("work/tmp", "account-")), home = join(run, "codex-home"), root = join(run, "plugin"), project = join(run, "project");
  mkdirSync(home); mkdirSync(project); copy(stock, root);
  assert.equal(install(root, source, "apply"), "enabled");
  if (MODE === "stock") writeFileSync(join(root, "scripts/lib/broker-lifecycle.mjs"), readFileSync(join(stock, "scripts/lib/broker-lifecycle.mjs")));
  const answered = [], gates = [];
  let requests = 0;
  const server = createServer(async (req, res) => {
    req.resume();
    if (req.method !== "POST" || !req.url.endsWith("/responses")) { res.writeHead(404); res.end(); return; }
    const id = "fixture_" + (++requests), who = nameOf(req.headers.authorization ?? "");
    answered.push(who);
    const gate = gates.shift();
    if (gate) { gate.arrived(); await gate.open; }
    const item = { type: "message", role: "assistant", id: "msg_" + id, status: "completed", content: [{ type: "output_text", text: "answered for " + who, annotations: [] }] };
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    const event = data => res.write("event: " + data.type + "\ndata: " + JSON.stringify(data) + "\n\n");
    event({ type: "response.created", response: { id, status: "in_progress", output: [] } });
    event({ type: "response.output_item.done", output_index: 0, item });
    event({ type: "response.completed", response: { id, status: "completed", output: [item] } });
    res.end();
  });
  server.listen(0, "127.0.0.1"); await once(server, "listening");
  t.after(() => { server.close(); server.closeAllConnections(); });
  const base = "http://127.0.0.1:" + server.address().port;
  const settings = [
    'chatgpt_base_url = "' + base + '/backend-api/"', 'model_provider = "review_local_fixture"', 'model = "review-fixture"', 'web_search = "disabled"',
    'cli_auth_credentials_store = "file"', "[analytics]", "enabled = false", "[model_providers.review_local_fixture]", 'name = "Local static responses"',
    'base_url = "' + base + '/v1"', 'wire_api = "responses"', "request_max_retries = 0", "stream_max_retries = 0", "requires_openai_auth = true", "supports_websockets = false", ""
  ].join("\n");
  writeFileSync(join(home, "config.toml"), settings);
  const sys = process.env.SystemRoot || "C:\\Windows", env = {};
  for (const [k, v] of Object.entries(process.env)) if (!/KEY|TOKEN|SECRET|PASS|AUTH|PROXY|^CODEX|^CLAUDE|^ANTHROPIC|^OPENAI|^SHELL$|^GIT_|^NODE_/i.test(k)) env[k] = v;
  for (const k of Object.keys(env)) if (/^path$/i.test(k)) delete env[k];
  Object.assign(env, { USERPROFILE: run, HOME: run, LOCALAPPDATA: run, APPDATA: run, TMP: run, TEMP: run, CODEX_HOME: home, CLAUDE_PLUGIN_DATA: join(run, "data"), ProgramData: join(run, "everybody"),
    CODEX_REFRESH_TOKEN_URL_OVERRIDE: base + "/refresh", HTTPS_PROXY: "http://127.0.0.1:9", HTTP_PROXY: "http://127.0.0.1:9", NO_PROXY: "127.0.0.1", GIT_CEILING_DIRECTORIES: run,
    PATH: [dirname(cli), dirname(process.execPath), join(sys, "System32"), sys].join(";") });
  let issue = 0;
  const auth = join(home, "auth.json");
  const login = name => {
    const jwt = token(name, ++issue);
    writeFileSync(auth + ".new", JSON.stringify({ auth_mode: "chatgpt", OPENAI_API_KEY: null, last_refresh: new Date().toISOString(),
      tokens: { id_token: jwt, access_token: jwt, refresh_token: "invented-" + issue, account_id: "account-" + name } }));
    renameSync(auth + ".new", auth);
  };
  const node = (args, ms = 80000) => new Promise((done, fail) => {
    const p = spawn(process.execPath, args, { cwd: project, env, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    let out = "", err = "";
    p.stdout.on("data", d => out += d); p.stderr.on("data", d => err += d);
    const timer = setTimeout(() => p.kill(), ms);
    p.on("error", fail); p.on("close", code => { clearTimeout(timer); done({ code, out, err }); });
  });
  const lifecycle = pathToFileURL(join(root, "scripts/lib/broker-lifecycle.mjs")).href, client = pathToFileURL(join(root, "scripts/lib/app-server.mjs")).href;
  const record = () => {
    const dir = join(run, "data", "state");
    const file = existsSync(dir) && readdirSync(dir).map(d => join(dir, d, "broker.json")).find(existsSync);
    return file ? { file, ...JSON.parse(readFileSync(file, "utf8")) } : null;
  };
  t.after(async () => {
    const left = record();
    if (left) await node(["--input-type=module", "-e", `const m=await import(${JSON.stringify(lifecycle)});await m.sendBrokerShutdown(${JSON.stringify(left.endpoint)})`]);
  });
  return {
    auth, login, record, answered,
    everybody: (name, text) => { mkdirSync(join(run, "everybody/OpenAI/Codex"), { recursive: true }); writeFileSync(join(run, "everybody/OpenAI/Codex", name), text); },
    store: line => writeFileSync(join(home, "config.toml"), settings.replace(/^cli_auth_credentials_store.*$/m, () => line)),
    // The very command the /codex: commands run, as its own process each time.
    task: async (...more) => {
      const seen = answered.length, r = await node([join(root, "scripts/codex-companion.mjs"), "task", ...more, "fixture"]);
      return { ...r, accounts: [...new Set(answered.slice(seen))], thread: /Thread ready \((.+?)\)/.exec(r.err)?.[1] };
    },
    // Straight to Codex, past the shared service, with the login of that moment.
    ask: async (method, params) => {
      const r = await node(["--input-type=module", "-e", `const {CodexAppServerClient:C}=await import(${JSON.stringify(client)});const c=await C.connect(process.cwd(),{disableBroker:true,env:process.env});console.log(JSON.stringify(await c.request(${JSON.stringify(method)},${JSON.stringify(params)})));await c.close();process.exit()`]);
      assert.equal(r.code, 0, r.err); return JSON.parse(r.out);
    },
    ensure: async () => {
      const r = await node(["--input-type=module", "-e", `const m=await import(${JSON.stringify(lifecycle)});const s=await m.ensureBrokerSession(process.cwd(),{timeoutMs:12000});console.log(s?.endpoint)`]);
      assert.equal(r.code, 0, r.err); return r.out.trim();
    },
    // Two starts: one that never listens, one that exits at once.
    stuck: async () => {
      const fake = join(run, "fake.mjs"), seen = join(run, "pids");
      writeFileSync(fake, 'import fs from "node:fs";fs.appendFileSync(process.env.SEEN,process.pid+"\\n");if(process.env.STAY)setInterval(()=>{},1000);');
      env.SEEN = seen;
      for (const [stay, limit] of [["1", 4000], ["", 30000]]) {
        env.STAY = stay;
        const at = Date.now(), r = await node(["--input-type=module", "-e", `const m=await import(${JSON.stringify(lifecycle)});console.log(await m.ensureBrokerSession(process.cwd(),{scriptPath:${JSON.stringify(fake)},timeoutMs:${limit}}))`]);
        assert.equal(r.out.trim(), "null", r.err);
        assert.ok(Date.now() - at < 15000, "an exited service is not waited for");
      }
      return readFileSync(seen, "utf8").trim().split("\n").map(Number);
    },
    hold: () => { let arrived, open; const g = { reached: new Promise(r => arrived = r), open: new Promise(r => open = r) }; gates.push({ arrived, open: g.open }); return { reached: g.reached, release: open }; }
  };
}

// One case at a time: each one starts several programs, and this machine is often busy.
describe("a Codex account change", { concurrency: false }, () => {
test("the next task uses the new account and goes to the top; a refreshed token keeps the shared service", { timeout: 110000 }, async t => {
  const w = await world(t);
  w.login("old");
  const { section } = await w.ask("threadSection/create", { name: "\u534f\u4f5c\u590d\u6838" });
  await w.ensure();
  const first = await w.task();
  assert.equal(first.code, 0, first.err); assert.deepEqual(first.accounts, ["old"]); assert.match(first.out, /answered for old/);
  const before = w.record();
  w.login("old");
  const second = await w.task();
  assert.deepEqual(second.accounts, ["old"]);
  assert.equal(w.record().endpoint, before.endpoint, "a token refresh is no account change");
  w.login("new");
  // A task of the other account goes on with the new one, in the place it already has.
  const resumed = await w.task("--resume-last");
  assert.equal(resumed.code, 0, resumed.err); assert.deepEqual(resumed.accounts, ["new"]); assert.equal(resumed.thread, second.thread);
  const switched = await w.task();
  assert.equal(switched.code, 0, switched.err); assert.deepEqual(switched.accounts, ["new"]); assert.match(switched.out, /answered for new/);
  const after = w.record();
  assert.notEqual(after.endpoint, before.endpoint); assert.equal(alive(before.pid), false, "the old service ended");
  assert.ok(!existsSync(before.sessionDir), "its folder is gone");
  const last = await w.task();
  assert.deepEqual(last.accounts, ["new"]);
  assert.equal(w.record().endpoint, after.endpoint);
  // The section is shared: the newest task is first, above those of the other account.
  const { data } = await w.ask("thread/list", { sectionId: section.id, sortKey: "section_position", sortDirection: "asc", modelProviders: [] });
  assert.ok(first.thread); assert.deepEqual(data.map(thread => thread.id), [last, switched, second, first].map(task => task.thread));
  const text = readFileSync(after.file, "utf8");
  assert.ok(!/example\.test|account-(?:old|new)|user-(?:old|new)|invented/.test(text), "no account detail is written down");
});

test("a running task keeps its service; a second one still uses the new account", { timeout: 110000 }, async t => {
  const w = await world(t);
  w.login("old");
  await w.ensure();
  const before = w.record(), held = w.hold();
  const long = w.task();
  await held.reached;
  w.login("new");
  const second = await w.task();
  assert.equal(second.code, 0, second.err); assert.match(second.out, /answered for new/);
  assert.equal(await w.ensure(), "undefined", "the address of the busy service is not handed out");
  assert.equal(w.record().endpoint, before.endpoint); assert.equal(alive(before.pid), true);
  held.release();
  const finished = await long;
  assert.equal(finished.code, 0, finished.err); assert.match(finished.out, /answered for old/);
  await w.ensure();
  assert.notEqual(w.record().endpoint, before.endpoint); assert.equal(alive(before.pid), false);
});

test("services from before this check are judged by time", { timeout: 110000 }, async t => {
  const w = await world(t);
  w.login("old");
  const one = await w.ensure();
  const { file, login, ...rest } = w.record();
  assert.ok(login);
  writeFileSync(file, JSON.stringify(rest));
  const at = statSync(w.auth).mtimeMs / 1000;
  utimesSync(file, at + 60, at + 60);
  assert.equal(await w.ensure(), one, "older login file");
  utimesSync(file, at - 60, at - 60);
  assert.notEqual(await w.ensure(), one, "newer login file"); assert.ok(w.record().login);
});

test("a login that cannot be read is never given to a shared service", { timeout: 110000 }, async t => {
  const w = await world(t);
  assert.equal(await w.ensure(), "undefined"); assert.equal(w.record(), null, "none is started");
  w.login("old");
  const one = await w.ensure(), before = w.record();
  for (const broken of ["", "{", "{}", '{"tokens":null}', '{"tokens":{"id_token":5}}', null]) {
    broken === null ? unlinkSync(w.auth) : writeFileSync(w.auth, broken);
    assert.equal(await w.ensure(), "undefined", "with: " + broken);
  }
  // The login is in the system's credential store, and auth.json is a leftover that names somebody else.
  w.login("old");
  for (const store of [
    'cli_auth_credentials_store = "keyring"', "cli_auth_credentials_store='auto'", '"cli_auth_credentials_store" = "keyring"',
    'cli_auth_credentials_store = """keyring"""', "cli_auth_credentials_store = '''auto'''", 'cli_auth_credentials_store = """\nkeyring"""',
    '"cli_auth_credentials\\u005Fstore" = "keyring"', '"cli_auth_credentials\\U0000005Fstore" = "keyring"', 'approval_policy = "never"\r\ncli_auth_credentials_store = "keyring" # was "file"\r\n'
  ]) {
    w.store(store); assert.equal(await w.ensure(), "undefined", store);
  }
  for (const store of [
    'cli_auth_credentials_store = "file"', "'cli_auth_credentials_store'='file'", 'approval_policy = "never"\r\ncli_auth_credentials_store = "file" # not "keyring"\r\n',
    '# cli_auth_credentials_store = "keyring"', "[projects.'D:\\U20261225\\x']\ntrust_level = 'trusted'", '[projects."C:\\\\Users\\\\someone"]\ntrust_level = "trusted"'
  ]) {
    w.store(store); assert.equal(await w.ensure(), one, store);
  }
  // For everybody on this computer, and what its administrator demands whatever anybody else wrote.
  for (const file of ["config.toml", "requirements.toml"]) {
    w.everybody(file, 'cli_auth_credentials_store = "keyring"\n'); assert.equal(await w.ensure(), "undefined", file);
    w.everybody(file, 'cli_auth_credentials_store = "file"\n'); assert.equal(await w.ensure(), one, file);
  }
  unlinkSync(w.auth);
  assert.equal(w.record().endpoint, one); assert.equal(alive(before.pid), true, "a service that may be working is left alone");
  const lost = await w.task();
  assert.deepEqual(lost.accounts.filter(name => name === "old"), [], "nothing runs under the old account");
  w.login("new");
  const found = await w.task();
  assert.equal(found.code, 0, found.err); assert.deepEqual(found.accounts, ["new"]); assert.equal(alive(before.pid), false);
});

test("a service that never answers is stopped, not left behind", { timeout: 60000 }, async t => {
  const w = await world(t);
  w.login("old");
  const pids = await w.stuck();
  assert.equal(pids.length, 2); assert.equal(w.record(), null);
  for (const pid of pids) assert.equal(alive(pid), false);
});

test("all four files are checked, installed and restored together", () => {
  mkdirSync("work/tmp", { recursive: true });
  const root = join(mkdtempSync(resolve("work/tmp", "account-")), "copy"), file = join(root, "scripts/lib/broker-lifecycle.mjs"), original = readFileSync(join(stock, "scripts/lib/broker-lifecycle.mjs"));
  copy(stock, root);
  assert.equal(install(root, source, "apply"), "enabled"); assert.notDeepEqual(readFileSync(file), original);
  writeFileSync(file, original);
  assert.equal(install(root, source, "check"), "previous", "one file without the patch");
  assert.equal(install(root, source, "apply"), "enabled");
  assert.equal(install(root, source, "restore"), "stock"); assert.deepEqual(readFileSync(file), original);
  // Claude's own markers are no change, an added file is one, also inside a folder.
  mkdirSync(join(root, ".in_use")); writeFileSync(join(root, ".in_use/1234"), ""); writeFileSync(join(root, ".orphaned_at"), "1");
  assert.equal(install(root, source, "check"), "stock");
  for (const added of ["extra.mjs", "hooks/extra.json", "scripts/.in_use"]) {
    writeFileSync(join(root, added), "{}");
    for (const mode of ["check", "apply"]) assert.equal(install(root, source, mode), "different", added);
    unlinkSync(join(root, added));
  }
  // A write that was cut off: one file is patched already, and a temporary one is left over.
  const cut = `${file}.review-${randomUUID()}.tmp`;
  assert.equal(install(root, source, "apply"), "enabled"); writeFileSync(file, original); writeFileSync(cut, "half");
  assert.equal(install(root, source, "check"), "previous"); assert.equal(install(root, source, "apply"), "enabled");
  assert.ok(existsSync(cut), "a fresh one can belong to another run");
  utimesSync(cut, 1, 1); assert.equal(install(root, source, "restore"), "stock"); assert.ok(!existsSync(cut));
  for (const added of [`scripts/lib/git.mjs.review-${randomUUID()}.tmp`, "scripts/lib/codex.mjs.review-x.tmp"]) {
    writeFileSync(join(root, added), ""); assert.equal(install(root, source, "check"), "different", added); unlinkSync(join(root, added));
  }
  // Files that are gone, and nothing else: installing it again loses nothing. One changed or added file, and it would.
  const names = readdirSync(stock, { recursive: true, withFileTypes: true }).filter(f => f.isFile()).map(f => relative(stock, join(f.parentPath, f.name)));
  assert.ok(names.length > 20);
  for (const state of ["stock", "enabled"]) {
    install(root, source, state === "stock" ? "restore" : "apply");
    for (const name of names) {
      const gone = join(root, name), beside = join(root, names.find(other => other !== name && other.endsWith(".md"))), [text, own] = [gone, beside].map(path => readFileSync(path));
      unlinkSync(gone);
      assert.equal(install(root, source, "check"), "incomplete", name);
      writeFileSync(beside, own + "mine");
      assert.ok(!["incomplete", "stock", "previous", "enabled"].includes(attempt(() => install(root, source, "check"))), `${name} is gone, another one changed`);
      writeFileSync(beside, own); writeFileSync(join(root, "mine.md"), "");
      assert.ok(!["incomplete", "stock", "previous", "enabled"].includes(attempt(() => install(root, source, "check"))), `${name} is gone, another one added`);
      unlinkSync(join(root, "mine.md"));
      assert.ok(!["enabled", "stock"].includes(attempt(() => install(root, source, "apply"))), "a plugin with a hole is not patched");
      writeFileSync(gone, text); assert.equal(install(root, source, "check"), state);
    }
  }
  install(root, source, "restore");
  // An installation that ended before its first download leaves nothing to compare with, and nothing to put back.
  const nowhere = join(root, "none/scripts/lib/codex.mjs");
  assert.equal(install(root, nowhere, "restore"), "stock");
  for (const name of ["codex-companion.mjs", "app-server-broker.mjs", "lib/codex.mjs", "lib/broker-lifecycle.mjs"].map(name => join(root, "scripts", name))) {
    const text = readFileSync(name, "utf8"); writeFileSync(name, `${text}\n`);
    assert.throws(() => install(root, nowhere, "restore"), /ENOENT/, name); writeFileSync(name, text);
  }
  const other = join(root, "scripts/lib/git.mjs"), otherOriginal = readFileSync(other, "utf8");
  writeFileSync(other, otherOriginal.replaceAll("\r\n", "\n").replaceAll("\n", "\r\n"));
  assert.equal(install(root, source, "apply"), "enabled", "line endings do not matter");
  writeFileSync(other, otherOriginal + "\n// another release");
  for (const mode of ["check", "apply"]) assert.equal(install(root, source, mode), "different");
  assert.equal(install(root, source, "restore"), "stock", "the patch can always be taken out");
  writeFileSync(other, otherOriginal);
  writeFileSync(file, original + "\n// user change");
  for (const mode of ["check", "apply", "restore"]) assert.equal(install(root, source, mode), "different");
});

test("a file that cannot be written takes the others back with it", () => {
  mkdirSync("work/tmp", { recursive: true });
  const root = join(mkdtempSync(resolve("work/tmp", "account-")), "copy"), names = ["scripts/codex-companion.mjs", "scripts/app-server-broker.mjs", "scripts/lib/codex.mjs", "scripts/lib/broker-lifecycle.mjs"];
  copy(stock, root);
  const all = () => names.map(name => readFileSync(join(root, name), "utf8")), list = () => readdirSync(root, { recursive: true }).sort();
  const before = all(), listed = list();
  for (const [mode, state] of [["apply", "stock"], ["restore", "enabled"]]) {
    const now = all();
    // Windows does not let a read-only file be replaced.
    for (const locked of names.slice(1)) {
      chmodSync(join(root, locked), 0o444);
      assert.throws(() => install(root, source, mode), /已经写入的都还原了/, locked);
      chmodSync(join(root, locked), 0o644);
      assert.deepEqual(all(), now, locked); assert.deepEqual(list(), listed, "no temporary file stays");
      assert.equal(install(root, source, "check"), state);
    }
    install(root, source, mode);
  }
  assert.deepEqual(all(), before);
});
});
