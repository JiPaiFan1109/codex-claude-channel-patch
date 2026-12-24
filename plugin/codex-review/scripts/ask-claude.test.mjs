import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, rmSync, utimesSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { ask, isTrusted, manualDraft, reviewText, titleOf, report, needsDraft, TIMES as LIVE } from "./ask-claude.mjs";

const TIMES = { look: 10, pickUp: 150, wake: 150, answer: 150 };

test("the handoff budget includes a cold peer, replacement start and registry work",()=>{
  assert.ok(LIVE.answer>=5000+25000+45000+5000);
  assert.ok(LIVE.pickUp+LIVE.probe<35000);
  assert.doesNotMatch(report({status:"silent"},{})[1],/一分钟|60 秒/);
});
test("a precondition stops retry and draft, then the user can retry after addressing it",async t=>{
  const failure={status:"failed",actionRequired:true,reason:"请检查信任提示"};
  const {result,seen,links}=await run(t,[failure,{status:"opened"}],{request:{useSection:true}});
  assert.deepEqual(result,failure);
  assert.deepEqual([seen.length,links,needsDraft(result)],[1,[],false]);
  const [code,text]=report(result,{});
  assert.equal(code,2);
  assert.match(text,/没有启动.*信任提示.*可以重试/);
  assert.doesNotMatch(text,/填好|不要重发|没有确认/);
  assert.equal(needsDraft({status:"blocked"}),false);
  assert.equal(needsDraft({status:"failed",reason:"limit"}),true);
  assert.equal(needsDraft({status:"nobody"}),true);
});

// Stands for the extension: claims each request and answers with the next of `answers`.
function extension(folder, answers) {
  const seen = [];
  const timer = setInterval(() => {
    for (const name of existsSync(folder) ? readdirSync(folder) : []) {
      const [, base, id] = /^((.+)\.\d(?:\.section[234]?)?)\.request\.json$/.exec(name) ?? [];
      if (!id || !answers.length) continue;
      try { writeFileSync(join(folder, `${base}.claimed.json`), "{}", { flag: "wx" }); } catch { continue; }
      seen.push(id);
      const answer = answers.shift();
      if (answer) writeFileSync(join(folder, `${base}.result.json`), JSON.stringify(answer));
    }
  }, 15);
  return { seen, stop: () => clearInterval(timer) };
}

async function run(t, answers, options = {}) {
  const folder = mkdtempSync(join(tmpdir(), "codex-review-"));
  const links = [];
  const side = extension(folder, answers);
  t.after(() => { side.stop(); rmSync(folder, { recursive: true, force: true }); });
  const result = await ask(options.request ?? { text: "x" }, { folder, times: TIMES, launch: link => { links.push(link); options.onLaunch?.(side, answers); }, ...options });
  return { result, links, seen: side.seen, left: readdirSync(folder).map(name => name.slice(37)) };
}

test("passes on the answer and leaves no message behind", async t => {
  const { result, links, left } = await run(t, [{ status: "opened", title: "甲" }]);
  assert.deepEqual(result, { status: "opened", title: "甲" });
  assert.deepEqual([links, left], [[], ["0.claimed.json"]]);
});

test("wakes Claude when nobody takes the request", async t => {
  const { result, links } = await run(t, [], { onLaunch: (_, answers) => answers.push({ status: "opened", title: "甲" }) });
  assert.equal(result.status, "opened");
  assert.deepEqual(links, ["claude://code/continue?session=last"]);
});

test("withdraws a request nobody takes, by claiming it", async t => {
  const { result, links, left } = await run(t, []);
  assert.equal(result.status, "nobody");
  assert.equal(links.length, 1);
  assert.deepEqual(left, ["0.claimed.json"]);
});

test("a ping never opens a window", async t => {
  const { result, links } = await run(t, [], { mayWake: false });
  assert.deepEqual([result.status, links], ["nobody", []]);
});

test("gives a failed request, under the same id, to another conversation", async t => {
  const { result, seen } = await run(t, [{ status: "failed", reason: "a" }, { status: "opened", title: "甲" }]);
  assert.equal(result.status, "opened");
  assert.equal(seen[0], seen[1]);
});

test("reports the failure when no other conversation takes it, without waking Claude", async t => {
  const { result, links } = await run(t, [{ status: "failed", reason: "a" }]);
  assert.deepEqual([result, links], [{ status: "failed", reason: "a" }, []]);
});

test("does not retry past the hourly limit", async t => {
  const { result, seen } = await run(t, [{ status: "failed", reason: "limit" }, { status: "opened" }]);
  assert.deepEqual([result.reason, seen.length], ["limit", 1]);
});

test("says so when a claimed request gets no answer", async t => {
  const { result } = await run(t, [null]);
  assert.equal(result.status, "silent");
});

test("only temporary queue files older than a day expire, never an unrelated document", async t => {
  const folder = mkdtempSync(join(tmpdir(), "codex-review-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const stale = "33333333-3333-4333-8333-333333333333.md";
  writeFileSync(join(folder, stale), "x");
  utimesSync(join(folder, stale), new Date(0), new Date(0));
  writeFileSync(join(folder, "old.md"), "x");
  writeFileSync(join(folder, "new.md"), "x");
  utimesSync(join(folder, "old.md"), new Date(0), new Date(0));
  await ask({}, { folder, times: TIMES, mayWake: false });
  assert.deepEqual(readdirSync(folder).filter(name => name.endsWith(".md")).sort(), ["new.md", "old.md"]);
});

test("reads the user's own trust choices, a parent's included", t => {
  const home = mkdtempSync(join(tmpdir(), "codex-review-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  assert.equal(isTrusted("E:\\甲", home), false);
  writeFileSync(join(home, ".claude.json"), JSON.stringify({ projects: {
    "E:/甲": { hasTrustDialogAccepted: true }, "E:/乙": { hasTrustDialogAccepted: false }
  } }));
  assert.deepEqual(["E:\\甲", "e:\\甲\\子", "E:\\乙", "E:\\甲乙", "E:\\"].map(path => isTrusted(path, home)), [true, true, false, false, false]);
});

test("names the conversation after the Chinese half of the folder name", () => {
  assert.equal(titleOf("E:\\读书笔记-reading-notes"), "读书笔记 协作复核");
  assert.equal(titleOf("E:\\Demo3演示模块-sample-module-demo3"), "Demo3演示模块 协作复核");
  assert.equal(titleOf("E:\\SampleApp"), "SampleApp 协作复核");
  assert.ok(titleOf(`E:\\${"很长".repeat(60)}`).length < 60);
});

test("the message stands between marks Codex cannot know", () => {
  const text = reviewText({ folder: "E:\\甲", thread: "t-1", message: "看 README", mark: "随机" });
  assert.match(text, /----- 随机 -----\n看 README\n----- 随机 -----$/);
  assert.match(text, /Codex 聊天 t-1/);
  assert.match(reviewText({ folder: "E:\\甲", message: "x", mark: "m" }), /回信地址：没有/);
});


test("manual-only draft files self, never discloses the request in a link",()=>{
  const cwd="E:\\甲 & 乙 #2", saved="E:\\队列 1\\文件 & 1.md";
  const task=reviewText({ folder:cwd,thread:"reply-id",message:"private-review-material",mark:"test" });
  const {body,link}=manualDraft(cwd,saved,task);
  const deepLink=new URL(link);
  assert.equal(deepLink.protocol,"claude:");
  assert.equal(deepLink.hostname,"code");
  assert.equal(deepLink.pathname,"/new");
  assert.deepEqual([...deepLink.searchParams.keys()],["folder","q"]);
  assert.equal(deepLink.searchParams.get("folder"),cwd);
  assert.ok(deepLink.searchParams.get("q").includes(saved));
  assert.doesNotMatch(decodeURIComponent(link),/private-review-material|reply-id/);
  assert.match(body,/唯一、可见的手动分区/);
  assert.match(body,/move_sessions 把 self/);
  assert.match(body,/权限被拒/);
  assert.match(body,/不创建分区/);
  assert.ok(body.endsWith(task));
  assert.doesNotMatch(task,/move_sessions/);
});

test("the new request filename cannot be taken by a pre-section desktop module",async t=>{
  const {seen,links,left,result}=await run(t,[{status:"opened",section:"filed"}],{request:{useSection:true}});
  assert.deepEqual([seen.length,links,left,result.section],[1,[],["0.section4.claimed.json"],"filed"]);
});
test("a section check has no launch path and cannot send a review",async t=>{
  const {seen,links,left,result}=await run(t,[{status:"ready",section:"visible",count:2}],{request:{isPing:true,checkSection:true},mayWake:false});
  assert.deepEqual([seen.length,links,left,result.section],[1,[],["0.section4.claimed.json"],"visible"]);
});
for (const status of ["unconfirmed","blocked","registry_error","opened"]) {
  test("does not retry "+status+" when filing is unconfirmed",async t=>{
    const {seen,links,result}=await run(t,[{status,section:"unverified",title:"T"},{status:"opened"}],{request:{useSection:true}});
    assert.deepEqual([seen.length,links,result.status],[1,[],status]);
    const [code,text]=report(result,{thread:"fake"});
    if(status==="opened"){
      assert.equal(code,0);assert.match(text,/尚未确认放进/);
    }else{
      assert.equal(code,2);assert.doesNotMatch(text,/正在审核/);
      if(status==="registry_error")assert.match(text,/已保留原文件/);
    }
  });
}
test("does not claim a successful move without its receipt",()=>{
  const [code,message]=report({status:"opened",section:"filed",title:"测试",registryWarning:true},{thread:"test"});
  assert.equal(code,0);
  assert.match(message,/已放进「协作复核」/);
  assert.match(message,/未记住这个对话/);
  assert.match(message,/不要重发/);
  assert.match(report({status:"opened",title:"T"},{})[1],/尚未确认放进/);
});

for(const [status,reason,word] of [
  ["undelivered","starting",/未送达.*启动.*重试/],
  ["undelivered","folder",/未送达.*文件夹.*--new/],
  ["undelivered","paused",/未送达.*暂停/],
  ["undelivered","moving",/未送达.*迁移/],
  ["undelivered","unavailable",/未送达.*--new/],
  ["pending",null,/等上一轮结束.*不要重发/],
  ["previous_unconfirmed",null,/本次没有发送/],
  ["lookup_failed",null,/无法核实.*没有发送.*重试/],
]){
  test("no automatic fallback on "+status+" "+reason,async t=>{
    const {seen,links,result}=await run(t,[{status,reason,title:"T"},{status:"opened"}],{request:{useSection:true}});
    assert.deepEqual([seen.length,links,result.status],[1,[],status]);
    const [code,message]=report(result,{thread:"x"});
    assert.equal(code,2);assert.match(message,word);
    if(status==="undelivered")assert.doesNotMatch(message,/不要重发|未确认|正在审核/);
  });
}
test("project contention can only retry a definitely unstarted intake",async t=>{
  const r=await run(t,[{status:"project_busy"},{status:"sent"}],{request:{useSection:true}});
  assert.equal(r.result.status,"sent");assert.deepEqual(r.links,[]);assert.equal(new Set(r.seen).size,1);
  const stalled=await run(t,Array(3).fill({status:"project_busy"}),{request:{useSection:true}});
  assert.equal(stalled.seen.length,3);assert.deepEqual(stalled.links,[]);
  assert.match(report(stalled.result,{})[1],/尚未发送.*重试/);
});
