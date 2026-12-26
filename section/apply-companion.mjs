// Local adaptation of openai/codex-plugin-cc 1.0.6. Keep the marketplace and
// pinned upstream intact. Work only on the four known files in the user cache.
import { createHash, randomUUID } from "node:crypto";
import { existsSync, readdirSync, readFileSync, writeFileSync, renameSync, realpathSync, lstatSync, statSync, unlinkSync } from "node:fs";
import { dirname, join, relative, isAbsolute } from "node:path";
import { homedir } from "node:os";
import { fileURLToPath } from "node:url";
import { Script } from "node:vm";

// SHA-256 of the four files in the upstream commit db52e28f4d9ded852ab3942cea316258ae4ef346 (v1.0.6).
const upstream = "7d5324073c0479ec4cab8b1c1fb1fe401addebb7c64130118df7350fca0f6466";
const brokerStock = "08c88af645a853c862c761d594267c227f62e543153d36d0d6a6912f9a843721";
const commandStock = "5afe33b09f7441aaf69a4d6cc31381d5e856582d1b2e6b5f3f7178055d787ed9";
const lifecycleStock = "de1aec1b0699036aee0ffd5cf4cff4907c6677746c7fd1209ba064125985fa07";
const patched = new Map([["codex-companion.mjs",commandStock],["app-server-broker.mjs",brokerStock],["lib/codex.mjs",upstream],["lib/broker-lifecycle.mjs",lifecycleStock]].map(([name,digest])=>["scripts/"+name,digest]));
// SHA-256 over the name and digest of every file in plugins/codex of that commit. A file too
// many, too few or changed shows, whatever became of the copy in pinned.
const release = "642a21119589d3634f3b56ce93715cab61cb4de4ebe4c0966c02c75a2cf67070";
// What each release wrote. Add the new digests before changing a generator or the helper.
// A recognizable marker, version number or file name alone never authorizes a write.
const shipped = new Set([
  "355772dc1b466e85ff026b10f2e0a6a67ddd288748a5d660bd13b4517bbbd35d", // 1.0.0 lib/codex.mjs
  "2d32006e906f6471057097be4bdfef81e32bfc90ea0299c8e97eea6674559e40", // 1.0.0 app-server-broker.mjs
  "9adc8402872fed083da30eb893adf2d6f83131f7a2ff8faf883ffe3a1e1874a7", // 1.0.0 codex-companion.mjs
  "91f9e1847fb2fa41af32b1275200608c761840cf09a8ee07d232c38ba1040daf", // 1.0.0 lib/broker-lifecycle.mjs
  "087204bfd47d1d429fb6742d4bf3dd725d4baf545b89984c99af55f1a951bed2", // 1.0.1 lib/codex.mjs
  "7cd379930e3dcf9c13a5084c8965cdc298e16faa2c607d65cfa6e7d245ce3c34", // 1.1.0 lib/broker-lifecycle.mjs
]);
const me = fileURLToPath(import.meta.url);
// Git settings decide the line endings of a checkout, so a digest ignores them.
const sha = data => createHash("sha256").update(Buffer.from(data).toString("latin1").replaceAll("\r\n","\n"),"latin1").digest("hex");
const read = path => readFileSync(path,"utf8");
const source = () => read(new URL("./companion-section.mjs", import.meta.url)).replaceAll("\r\n","\n").trim().replace("export async function fileNewCompanionTask","async function fileNewCompanionTask");

function replaceOnce(input, before, after) {
  if(input.split(before).length!==2)throw Error("原件中的适配位置已经变化，未覆盖");
  return input.replace(before,()=>after);
}
function change(original, expected, replacements) {
  if (sha(original)!==expected) throw Error("固定版原件内容不符，未改动");
  const eol = original.includes("\r\n") ? "\r\n" : "\n";
  let body=original.replaceAll("\r\n","\n");
  for (const [before,after] of replacements) body=replaceOnce(body,before,after);
  return body.replaceAll("\n",eol);
}

const marker = "  return response;\n}\n\nasync function resumeThread(client, threadId, cwd, options = {}) {";
const added = `  // LOCAL REVIEW SECTION. No change to model input or permissions.
  const placement = await fileNewCompanionTask(client, response.thread, options).catch(() => "unavailable");
  if (!["filed", "present", "skipped"].includes(placement)) {
    const message = "[协作复核] 未确认新任务归入分区 (" + placement + ")，任务照常继续。请勿重发。";
    // Background workers discard stderr. Their normal onProgress writes the job log.
    try {
      if (options.onProgress) emitProgress(options.onProgress, message, "starting", { threadId });
      else process.stderr.write(message + "\\n");
    } catch { /* A log failure is not a reason to restart a task. */ }
  }
`;
export function render(original) {
  const helper = source();
  new Script(helper);
  const creation='  const response = await client.request("thread/start", buildThreadParams(cwd, options));';
  const forward="        ephemeral: options.persistThread ? false : true,";
  const fallback='    const brokerRequested = client?.transport === "broker" || Boolean(process.env[BROKER_ENDPOINT_ENV]);';
  return change(original,upstream,[
    [creation, creation+'\n  if (options.ephemeral === false) localCreatedTasks.add(client);'],
    [fallback, '    const alreadyCreated = localCreatedTasks.has(client);\n'+fallback],
    ["    if (!shouldRetryDirect) {","    if (alreadyCreated || !shouldRetryDirect) {"],
    [forward,forward+"\n        onProgress: options.onProgress,"],
    [marker,added+marker],
    ["export function buildPersistentTaskThreadName(prompt) {",
      "const localCreatedTasks = new WeakSet();\n\n"+helper+"\n\nexport function buildPersistentTaskThreadName(prompt) {"]
  ]);
}

// Hold the creating socket across name/set, filing and turn/start. A competing
// caller receives the existing busy reply BEFORE creating its own thread. The
// ordinary interrupt path and ephemeral tasks continue to work as upstream.
export function renderBroker(original) {
  const ownership="  function clearSocketOwnership(socket) {";
  const busy="          ((activeRequestSocket && activeRequestSocket !== socket) || (activeStreamSocket && activeStreamSocket !== socket)) &&";
  const stream="          if (isStreaming) {\n            activeStreamSocket = socket;";
  return change(original,brokerStock,[
    ["  let activeRequestSocket = null;","  // LOCAL REVIEW SECTION. Own persistent setup until the stream or disconnect.\n  let setupOwner = null;\n  let activeRequestSocket = null;"],
    [ownership,ownership+"\n    if (setupOwner === socket) setupOwner = null;"],
    [busy,"          ((setupOwner && setupOwner !== socket) || (activeRequestSocket && activeRequestSocket !== socket) || (activeStreamSocket && activeStreamSocket !== socket)) &&"],
    [stream,`          if (message.method === "thread/start" && message.params?.ephemeral === false && sockets.has(socket)) {
            setupOwner = socket;
          }
          if (isStreaming && sockets.has(socket)) {
            if (setupOwner === socket) setupOwner = null;
            activeStreamSocket = socket;`]
  ]);
}

// Windows taskkill can report a child exiting concurrently as a failure even
// after stopping the worker. Only a broker acknowledgement AND proof of exit
// can resolve this race. kill(pid, 0) probes existence without sending a signal.
export async function stopCompanionWorker(pid, interrupt, terminateTree, runtime = process) {
  if (runtime.platform !== "win32" || !Number.isSafeInteger(pid) || pid <= 0 ||
      !interrupt?.interrupted || interrupt.transport !== "broker") return terminateTree(pid);
  const exited = () => {
    try { runtime.kill(pid, 0); return false; }
    catch (error) { return error?.code === "ESRCH"; }
  };
  if (exited()) return;
  try { return terminateTree(pid); }
  catch (error) {
    const prefix = "taskkill /PID " + pid + " /T /F: exit=";
    const message = String(error?.message ?? "");
    if (!message.startsWith(prefix) || !/^(128|255)(:|$)/.test(message.slice(prefix.length))) throw error;
    for (let n = 0; n < 5; n++) {
      if (exited()) return;
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    if (!exited()) throw error;
  }
}

export function renderCommand(original) {
  const marker = "async function handleCancel(argv) {";
  const helper = stopCompanionWorker.toString().replaceAll("\r\n","\n");
  new Script(helper);
  return change(original,commandStock,[
    [marker,"// LOCAL REVIEW SECTION. Check a Windows cancellation race on brokered tasks only.\n"+helper+"\n\n"+marker],
    ["  terminateProcessTree(job.pid ?? Number.NaN);",
     "  await stopCompanionWorker(job.pid ?? Number.NaN, interrupt, terminateProcessTree);"]
  ]);
}

// The shared service reads the login once, when it starts. After an account change it would
// go on using the old account, and its spent quota, until the Claude conversation that started
// it ends. Compare accounts, not files: a token refresh rewrites auth.json too. Codex can keep
// its login in the system's credential store instead, where a change would go unnoticed, so
// then no service is shared at all. An auth.json left from before says nothing in that case.
const loginHelpers = `// LOCAL REVIEW SECTION. Never give a task to a shared service that holds another login.
// The login is in auth.json unless a settings file names another place. TOML has many ways to write that
// line. Every one but the plain ones counts as another place, which costs time and nothing else.
function isLoginInFile(config) {
  const escapes = /\\\\(?:\\\\|x([\\dA-Fa-f]{2})|u([\\dA-Fa-f]{4})|U([\\dA-Fa-f]{8}))/g;
  const text = fs.readFileSync(config, "utf8").replace(escapes, (all, ...codes) => {
    // Between single quotes it can be part of a path as well, and then more than any character has.
    const code = Number.parseInt(codes.slice(0, 3).find(Boolean), 16);
    return code <= 0x10ffff ? String.fromCodePoint(code) : all;
  });
  const plain = /^\\s*(["']?)cli_auth_credentials_store\\1\\s*=\\s*(["'])file\\2\\s*(?:#.*)?$/;
  return text.split(/\\r?\\n/).every((line) => !line.includes("cli_auth_credentials_store") || /^\\s*#/.test(line) || plain.test(line));
}

function readLogin(env = process.env) {
  const home = env.CODEX_HOME || path.join(os.homedir(), ".codex");
  const file = path.join(home, "auth.json");
  // The other two hold for everybody on this computer, and the last one is what its administrator demands.
  const shared = path.join(process.env.ProgramData || "C:\\\\ProgramData", "OpenAI", "Codex");
  const configs = [path.join(home, "config.toml"), path.join(shared, "config.toml"), path.join(shared, "requirements.toml")];
  try {
    if (configs.some((config) => fs.existsSync(config) && !isLoginInFile(config))) {
      return null;
    }
    const { tokens, OPENAI_API_KEY: key } = JSON.parse(fs.readFileSync(file, "utf8"));
    let user = "";
    try {
      const claims = JSON.parse(Buffer.from(tokens.id_token.split(".")[1], "base64url").toString("utf8"));
      user = claims["https://api.openai.com/auth"]?.chatgpt_user_id ?? claims.sub ?? "";
    } catch {
      // The account id alone still tells most logins apart.
    }
    const who = [tokens?.account_id ?? "", user, key ?? ""];
    if (!who.some(Boolean)) {
      return null;
    }
    const mark = createHash("sha256").update(JSON.stringify(who)).digest("hex").slice(0, 16);
    return { mark, changedAt: fs.statSync(file).mtimeMs };
  } catch {
    return null;
  }
}

function hasOldLogin(cwd, session, login) {
  if (session.login) {
    return session.login !== login.mark;
  }
  // Started before this check existed: only the times can tell.
  try {
    return login.changedAt > fs.statSync(resolveBrokerStateFile(cwd)).mtimeMs;
  } catch {
    return true;
  }
}

function isBrokerIdle(endpoint, timeoutMs = 2000) {
  return new Promise((resolve) => {
    const socket = connectToEndpoint(endpoint);
    let text = "";
    const finish = (idle) => {
      clearTimeout(timer);
      socket.destroy();
      resolve(idle);
    };
    const timer = setTimeout(() => finish(false), timeoutMs);
    socket.setEncoding("utf8");
    socket.on("connect", () => {
      socket.write(\`\${JSON.stringify({ id: 1, method: "thread/loaded/list", params: {} })}\\n\`);
    });
    socket.on("data", (chunk) => {
      text += chunk;
      const lines = text.split("\\n");
      text = lines.pop();
      for (const line of lines) {
        try {
          const message = JSON.parse(line);
          if (message.id === 1) {
            finish(message.error?.code !== -32001);
          }
        } catch {
          // Keep waiting for the reply.
        }
      }
    });
    socket.on("error", () => finish(false));
    socket.on("close", () => finish(false));
  });
}

async function closeOldService(session) {
  await sendBrokerShutdown(session.endpoint);
  for (let n = 0; n < 60; n += 1) {
    try {
      process.kill(session.pid, 0);
    } catch {
      break;
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

// Starting takes longer than two seconds on a loaded Windows machine. Giving up that
// early left the service running with no record of it, once per command.
async function waitForOwnBroker(endpoint, child, timeoutMs) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs && child.exitCode === null && child.signalCode === null) {
    if (await waitForBrokerEndpoint(endpoint, 250)) {
      return true;
    }
  }
  return false;
}`;

export function renderLifecycle(original) {
  const start = `export async function ensureBrokerSession(cwd, options = {}) {
  const existing = loadBrokerSession(cwd);
  if (existing && (await isBrokerEndpointReady(existing.endpoint))) {
    return existing;
  }
`;
  // Without a session the caller starts Codex by itself, which reads the login of that moment.
  const guarded = `export async function ensureBrokerSession(cwd, options = {}) {
  const login = readLogin(options.env);
  if (!login) {
    return null;
  }
  const existing = loadBrokerSession(cwd);
  if (existing && (await isBrokerEndpointReady(existing.endpoint))) {
    if (!hasOldLogin(cwd, existing, login)) {
      return existing;
    }
    // A busy service keeps its task and its login. This task must not end up there.
    if (!(await isBrokerIdle(existing.endpoint))) {
      return null;
    }
    await closeOldService(existing);
  }
`;
  const saved = "    sessionDir,\n    pid: child.pid ?? null\n  };";
  const state = 'import { resolveStateDir } from "./state.mjs";';
  const failed = "      pid: child.pid ?? null,\n      killProcess: options.killProcess ?? null";
  return change(original, lifecycleStock, [
    ['import fs from "node:fs";', 'import { createHash } from "node:crypto";\nimport fs from "node:fs";'],
    [start, loginHelpers + "\n\n" + guarded],
    [saved, "    sessionDir,\n    pid: child.pid ?? null,\n    login: login.mark\n  };"],
    [state, 'import { terminateProcessTree } from "./process.mjs";\n' + state],
    ["await waitForBrokerEndpoint(endpoint, options.timeoutMs ?? 2000)", "await waitForOwnBroker(endpoint, child, options.timeoutMs ?? 12000)"],
    [failed, "      pid: child.pid ?? null,\n      killProcess: options.killProcess ?? terminateProcessTree"]
  ]);
}

function inside(root, target) {
  const rel = relative(realpathSync(root), realpathSync(target));
  if (rel.startsWith("..") || isAbsolute(rel) || !lstatSync(target).isFile()) throw Error("文件路径不在指定目录内");
}
function describe(root,file,stockPath,digest,generate) {
  inside(root,file);
  const original=read(stockPath), desired=generate(original);
  const actual=sha(readFileSync(file));
  const state=actual===sha(desired)?"enabled":actual===digest?"stock":shipped.has(actual)?"previous":"different";
  return {file,original,desired,actual,state};
}
// Claude keeps two markers of its own beside the files of a plugin.
function listFiles(root, folder="") {
  return readdirSync(join(root,folder),{withFileTypes:true}).filter(entry=>folder || ![".in_use",".orphaned_at"].includes(entry.name))
    .flatMap(entry=>entry.isDirectory() ? listFiles(root,folder+entry.name+"/") : [folder+entry.name]);
}
// What a write that was cut off, by a power failure for one, leaves beside one of the four files.
function isLeftover(name) {
  const at=name.search(/\.review-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\.tmp$/);
  return at>0 && patched.has(name.slice(0,at));
}
// Whether the whole plugin is that release, with or without the four changes.
function isRelease(root) {
  try {
    const lines=listFiles(root).filter(name=>!isLeftover(name)).sort().map(name=>name+" "+(patched.get(name) ?? sha(readFileSync(join(root,name)))));
    return createHash("sha256").update(lines.join("\n")).digest("hex")===release;
  } catch { return false; }
}
// Whether files are gone and that is the only difference: nothing in it was changed or added.
function isIncomplete(root, stock) {
  const all=listFiles(stock), left=listFiles(root).filter(name=>!isLeftover(name));
  return left.length<all.length && left.every(name=>{
    if(!all.includes(name))return false;
    const actual=sha(readFileSync(join(root,name)));
    return actual===sha(readFileSync(join(stock,name))) || (patched.has(name) && shipped.has(actual));
  });
}
function putBack(f) {
  const tmp=f.file+".review-"+randomUUID()+".tmp";
  try {
    if(sha(readFileSync(f.file))!==f.expected)return false;
    writeFileSync(tmp,f.before,{mode:0o600,flag:"wx",flush:true});
    renameSync(tmp,f.file);
    return true;
  } catch {
    try { unlinkSync(tmp); } catch { /* It was never written. */ }
    return false;
  }
}
// All of the files or none: when one cannot be written, the ones before it go back.
function commit(files,mode) {
  const plan=[];
  try {
    for(const record of files) {
      const next=mode==="apply"?record.desired:record.original;
      if(sha(next)===record.actual)continue;
      const tmp=record.file+".review-"+randomUUID()+".tmp";
      writeFileSync(tmp,next,{mode:0o600,flag:"wx",flush:true});
      plan.push({...record,tmp,expected:sha(next)});
    }
    for(const f of files)if(sha(readFileSync(f.file))!==f.actual)throw Error("目标内容已变化，取消本次写入");
    for(const f of plan){
      f.before=readFileSync(f.file);
      if (sha(readFileSync(f.tmp))!==f.expected || sha(f.before)!==f.actual) throw Error("目标或暂存内容不符，停止写入");
      renameSync(f.tmp,f.file);
      f.done=true;
      if(sha(readFileSync(f.file))!==f.expected) throw Error("写入后校验失败");
    }
  } catch(error) {
    const left=plan.filter(f=>f.done).reverse().filter(f=>!putBack(f)).map(f=>f.file);
    throw Error(error.message+(left.length ? "。这些文件没能还原，再运行一次会接着处理："+left.join("、") : "。已经写入的都还原了"));
  } finally {
    for(const f of plan)if(!f.done){
      try {if(sha(readFileSync(f.tmp))===f.expected)unlinkSync(f.tmp)}catch{}
    }
  }
}
export function install(root, originalPath, mode="check") {
  if (!["check","apply","restore"].includes(mode)) throw Error("未知操作");
  if (mode==="check" && isIncomplete(root,dirname(dirname(dirname(originalPath))))) return "incomplete";
  const manifest=join(root,".claude-plugin","plugin.json");
  inside(root,manifest);
  if (JSON.parse(read(manifest)).version !== "1.0.6") throw Error("不是已验证的 1.0.6，没有改动");
  // Before the first download there is nothing to restore from, and with the four files as they came nothing to restore.
  if (mode==="restore" && !existsSync(originalPath) && [...patched].every(([name,digest])=>sha(readFileSync(join(root,name)))===digest)) return "stock";
  const brokerFile=join(root,"scripts","app-server-broker.mjs");
  const files=[
    describe(root,join(root,"scripts","codex-companion.mjs"),join(dirname(dirname(originalPath)),"codex-companion.mjs"),commandStock,renderCommand),
    describe(root,brokerFile,join(dirname(dirname(originalPath)),"app-server-broker.mjs"),brokerStock,renderBroker),
    describe(root,join(root,"scripts","lib","codex.mjs"),originalPath,upstream,render),
    describe(root,join(root,"scripts","lib","broker-lifecycle.mjs"),join(dirname(originalPath),"broker-lifecycle.mjs"),lifecycleStock,renderLifecycle)
  ];
  const isOther=mode!=="restore" && !isRelease(root);
  const state=isOther||files.some(f=>f.state==="different")?"different":
    files.every(f=>f.state==="enabled")?"enabled":files.every(f=>f.state==="stock")?"stock":"previous";
  if(state==="different"||mode==="check")return state;
  commit(files,mode);
  for(const name of listFiles(root).filter(isLeftover)) {
    // A fresh one can belong to another run.
    try { if(Date.now()-statSync(join(root,name)).mtimeMs>60_000)unlinkSync(join(root,name)); } catch { /* It does no harm there. */ }
  }
  return mode==="apply"?"enabled":"stock";
}
function main(){
  const mode=process.argv[2]??"check";
  if(process.argv.length>3)throw Error("只接受 check、apply 或 restore");
  const claude=join(homedir(),".claude");
  const key="codex@openai-codex";
  const records=JSON.parse(read(join(claude,"plugins","installed_plugins.json"))).plugins[key]?.filter(p=>p.scope==="user") ?? [];
  const target=join(claude,"plugins","cache","openai-codex","codex","1.0.6");
  if(records.length!==1 || records[0].version!=="1.0.6" || realpathSync(records[0].installPath)!==realpathSync(target))throw Error("当前插件路径或版本不符，未改动");
  const place=relative(realpathSync(claude),realpathSync(target));
  if(place.startsWith("..")||isAbsolute(place))throw Error("插件文件夹不在 .claude 里，未改动");
  // Claude runs a plugin registered from a folder out of that folder, not out of its cache.
  const known=join(claude,"plugins","known_marketplaces.json");
  const market=existsSync(known) ? JSON.parse(read(known))["openai-codex"] : null;
  if(market?.source?.source==="directory")throw Error("官方插件是从本机文件夹登记的，Claude 不读缓存里的这一份，未改动");
  const original=join(dirname(dirname(me)),"pinned","codex-plugin-cc-1.0.6","plugins","codex","scripts","lib","codex.mjs");
  const state=install(target, original, mode);
  console.log(state);
  if(state==="different" || (mode==="check"&&state!=="enabled")) process.exitCode=2;
}
if (process.argv[1] && process.argv[1]!=="-" && realpathSync(process.argv[1])===realpathSync(me)) {
  try { main(); } catch (e) { console.error("分区适配未执行。"+e.message);process.exitCode=1; }
}
