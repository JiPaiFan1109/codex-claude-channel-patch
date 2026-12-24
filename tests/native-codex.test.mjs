// Isolated CODEX_HOME. A loopback fixture returns static responses. No model,
// credentials, app account or real review. Refuse to start on any other provider.
import assert from "node:assert/strict";
import { test } from "node:test";
import { createServer } from "node:http";
import { once } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, readdirSync, unlinkSync, writeFileSync } from "node:fs";
import { basename, join, dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { install, render } from "../section/apply-companion.mjs";
import { countReviews } from "../section/check-codex.mjs";
import { spawnSync } from "node:child_process";

const cli=process.env.REVIEW_TEST_CLI;
const stock=resolve("pinned/codex-plugin-cc-1.0.6/plugins/codex");
const source=join(stock,"scripts/lib/codex.mjs");
mkdirSync("work/tmp",{recursive:true});
const temp=()=>mkdtempSync(resolve("work/tmp","section-"));
const moduleAt=target=>import(pathToFileURL(target).href);
const provider="review_local_fixture";
async function fakeResponses(t,home,gate={}) {
  let requests=0;
  const server=createServer(async(req,res)=>{
    req.resume(); // Do not store or log the request body.
    if(req.method!=="POST" || req.url!=="/v1/responses" || req.headers.authorization) {
      res.writeHead(400);res.end();return;
    }
    const id="fixture_"+(++requests);
    if(gate.wait)await gate.wait;
    const item={type:"message",role:"assistant",id:"msg_"+id,status:"completed",content:[{type:"output_text",text:"fixture-ok",annotations:[]}]};
    res.writeHead(200,{"Content-Type":"text/event-stream","Cache-Control":"no-cache"});
    const event=data=>res.write("event: "+data.type+"\ndata: "+JSON.stringify(data)+"\n\n");
    event({type:"response.created",response:{id,status:"in_progress",output:[]}});
    event({type:"response.output_item.added",output_index:0,item:{...item,status:"in_progress",content:[]}});
    event({type:"response.output_item.done",output_index:0,item});
    event({type:"response.completed",response:{id,status:"completed",output:[item]}});
    res.end();
  });
  server.listen(0,"127.0.0.1");
  await once(server,"listening");
  t.after(()=>{server.close();server.closeAllConnections()});
  const {port}=server.address();
  const config=[
    'model_provider = "'+provider+'"','model = "review-fixture"','web_search = "disabled"',
    '[model_providers.'+provider+']','name = "Local static responses"',
    'base_url = "http://127.0.0.1:'+port+'/v1"','wire_api = "responses"',
    'request_max_retries = 0','stream_max_retries = 0','stream_idle_timeout_ms = 4000',
    'requires_openai_auth = false','supports_websockets = false',''
  ].join("\n");
  writeFileSync(join(home,"config.toml"),config,{flag:"wx"});
  return ()=>requests;
}
// Node 22.23.5 on this Windows installation exits in recursive fs.cpSync.
function copyFixture(from,to){
  mkdirSync(to);
  for(const f of readdirSync(from,{withFileTypes:true})){
    const a=join(from,f.name),b=join(to,f.name);
    if(f.isDirectory())copyFixture(a,b);
    else if(f.isFile())writeFileSync(b,readFileSync(a),{flag:"wx"});
    else throw Error("unexpected link in test fixture");
  }
}
async function isolatedRun(t) {
  assert.ok(cli && existsSync(cli) && basename(cli)==="codex.exe","provide REVIEW_TEST_CLI");
  const run=temp(),home=join(run,"codex-home"),root=join(run,"copy");
  mkdirSync(home);copyFixture(stock,root);
  assert.equal(install(root,source,"apply"),"enabled");
  const saved={...process.env};
  t.after(()=>{
    for(const k of Object.keys(process.env)) if(!Object.hasOwn(saved,k)) delete process.env[k];
    Object.assign(process.env,saved);
  });
  const sys=saved.SystemRoot||saved.SYSTEMROOT||"C:\\Windows";
  for(const k of Object.keys(process.env)) {
    // Git requires the whole GIT_CONFIG_COUNT / KEY_n / VALUE_n set.
    if(/^GIT_CONFIG_KEY_\d+$/i.test(k))continue;
    if(/KEY|TOKEN|PASS|AUTH|PROXY|^CODEX_|^CLAUDE|^ANTHROPIC|^OPENAI|^SHELL$/i.test(k)) delete process.env[k];
  }
  Object.assign(process.env,{USERPROFILE:run,HOME:run,LOCALAPPDATA:run,APPDATA:run,CODEX_HOME:home,TMP:run,TEMP:run,
    NO_PROXY:"127.0.0.1,localhost",HTTPS_PROXY:"http://127.0.0.1:9",HTTP_PROXY:"http://127.0.0.1:9",
    PATH:[dirname(cli),dirname(process.execPath),join(sys,"System32"),sys].join(";")});
  const gate={},requests=await fakeResponses(t,home,gate);
  const lib=name=>moduleAt(join(root,"scripts/lib",name+".mjs"));
  const {CodexAppServerClient:Client,BROKER_BUSY_RPC_CODE}=await lib("app-server");
  const connect=Client.connect.bind(Client);
  const broker=async()=>{
    const {ensureBrokerSession,sendBrokerShutdown}=await lib("broker-lifecycle");
    // A service is shared only while the login is known. The fixture provider never sends it.
    writeFileSync(join(home,"auth.json"),JSON.stringify({OPENAI_API_KEY:"invented"}));
    const session=await ensureBrokerSession(run,{env:process.env,timeoutMs:12000});
    assert.ok(session?.endpoint,"isolated broker was not ready");
    assert.equal(dirname(realpathSync(session.sessionDir)),run,"test broker must be isolated");
    t.after(()=>sendBrokerShutdown(session.endpoint));
    return {brokerEndpoint:session.endpoint,env:process.env};
  };
  return {run,home,root,requests,gate,lib,Client,connect,broker,BROKER_BUSY_RPC_CODE};
}
test("only an exact 1.0.6 copy can be adapted, checked twice and restored",()=>{
  const root=join(temp(),"copy");
  copyFixture(stock,root);
  assert.equal(install(root,source,"check"),"stock");
  assert.equal(install(root,source,"apply"),"enabled");
  assert.equal(install(root,source,"apply"),"enabled");
  assert.equal(install(root,source,"restore"),"stock");
  const file=join(root,"scripts/lib/codex.mjs");
  assert.deepEqual(readFileSync(file),readFileSync(source));
  const customized=readFileSync(source,"utf8")+"\n// user changes";
  writeFileSync(file,customized);
  assert.equal(install(root,source,"apply"),"different");
  assert.equal(install(root,source,"restore"),"different");
  assert.equal(readFileSync(file,"utf8"),customized);
  assert.throws(()=>render(customized));
});

for(const transport of ["direct","broker"]) test("Codex 0.179 + companion ("+transport+") with local fixture responses", {timeout:45000},async t=>{
  const {run,home,root,requests,lib,Client,connect,broker}=await isolatedRun(t);
  const {runAppServerTurn,buildPersistentTaskThreadName}=await lib("codex");
  const options=transport==="broker"?await broker():{disableBroker:true,env:process.env};
  const client=await connect(run,options);
  const original=client.request.bind(client);
  const close=client.close.bind(client);
  const events=[],captured=[];
  const local=new Set();
  let turns=0;
  try{
    assert.equal(client.transport,transport);
    assert.equal(realpathSync(process.env.CODEX_HOME),home);
    assert.deepEqual((await original("threadSection/list",{})).data.filter(x=>x.name==="协作复核"),[]);
    assert.equal((await original("thread/list",{sourceKinds:[],modelProviders:[]})).data.length,0);
    const target=(await original("threadSection/create",{name:"协作复核"})).section;
    const other=(await original("threadSection/create",{name:"手动指定"})).section;
    const list=async(sectionId)=>(await original("thread/list",{sectionId,sourceKinds:[],modelProviders:[],sortKey:"section_position",sortDirection:"asc"})).data;
    Client.connect=async()=>client;
    client.close=async()=>{};
    client.request=async(method,params)=>{
      events.push(method);
      if(method==="thread/start" || method==="thread/resume"){
        const data=await original(method,{...params,modelProvider:provider});
        assert.equal(data.modelProvider,provider);
        assert.equal(data.thread.modelProvider,provider);
        local.add(data.thread.id);
        return data;
      }
      if(method==="turn/start") {
        assert.ok(local.has(params.threadId));
        assert.equal(params.input[0].text,"fixture");
        turns++;
        const thread=(await original("thread/read",{threadId:params.threadId,includeTurns:false})).thread;
        captured.push(thread);
        assert.equal(realpathSync(thread.cwd),run);
        assert.equal(thread.originator,"Claude Code");
        assert.equal(thread.modelProvider,provider);
        return original(method,params);
      }
      if(!["thread/name/set","threadSection/list","thread/list","thread/section/move","thread/read"].includes(method))throw Error("unexpected method: "+method);
      return original(method,params);
    };
    const go=(label)=>runAppServerTurn(run,{prompt:"fixture",persistThread:true,threadName:buildPersistentTaskThreadName(label)});
    const a=await go("测试一"),b=await go("测试二");
    assert.equal(a.status,0);assert.equal(b.status,0);
    assert.equal(a.finalMessage,"fixture-ok");assert.equal(b.finalMessage,"fixture-ok");
    assert.equal(captured[0].section?.id,target.id);assert.equal(captured[1].section?.id,target.id);
    assert.equal(captured[0].name,"Codex Companion Task: 测试一");
    assert.equal(captured[1].projectId,null);
    assert.deepEqual((await list(target.id)).map(t=>t.id),[b.threadId,a.threadId]);
    assert.equal(events.filter(x=>x==="thread/section/move").length,2);
    assert.ok(events.indexOf("thread/section/move")<events.indexOf("turn/start"));
    await original("thread/section/move",{threadId:a.threadId,sectionId:other.id});
    await original("thread/unsubscribe",{threadId:a.threadId});
    const same=await runAppServerTurn(run,{prompt:"fixture",persistThread:true,resumeThreadId:a.threadId});
    assert.equal(same.threadId,a.threadId);
    assert.equal(captured.at(-1).section?.id,other.id);
    assert.deepEqual((await list(other.id)).map(x=>x.id),[a.threadId]);
    assert.equal(events.filter(x=>x==="thread/section/move").length,2);
    assert.equal(turns,3);
    assert.equal(same.finalMessage,"fixture-ok");
    assert.equal(requests(),3);
    const counts=()=>countReviews(async(method,params)=>{
      assert.ok(["threadSection/list","thread/list"].includes(method));
      const page=await original(method,params);
      assert.equal(page.nextCursor,null);
      return page.data;
    });
    assert.deepEqual(await counts(),{status:"ok",filed:1,unfiled:0});
    await original("thread/section/move",{threadId:b.threadId,sectionId:null});
    assert.deepEqual(await counts(),{status:"ok",filed:0,unfiled:1});
    assert.equal((await original("thread/read",{threadId:b.threadId,includeTurns:false})).thread.section,null);
    assert.deepEqual((await list(other.id)).map(x=>x.id),[a.threadId]);
  }finally{
    Client.connect=connect;
    await close();
    for(const pipe of client.proc?.stdio ?? []) pipe?.destroy();
  }
})

// TOML has several spellings for one and the same table, and only Codex knows them all.
test("Codex reads its own settings, whatever way they are written, and says when it cannot",{timeout:90_000},()=>{
  const home=temp(),name="multi-agent-bridge@keeveeg",off={plugins:{[name]:false},marketplaces:{},isOff:false},none={plugins:{},marketplaces:{},isOff:false};
  const path="\\\\?\\D:\\some folder";
  for(const [config,expected] of [
    [`[plugins."${name}"]\nenabled = false\n`,off],[`[plugins . "${name}"]\nenabled=false\n`,off],[`[plugins]\n"${name}" = { enabled = false }\n`,off],[`plugins."${name}".enabled = false\n`,off],
    [`[plugins.'${name}']\n[marketplaces.keeveeg]\nsource_type = 'local'\nsource = '${path}'\n`,{plugins:{[name]:true},marketplaces:{keeveeg:{type:"local",source:path}},isOff:false}],
    // A plugin does nothing either when only its server is off, or when plugins are off as a whole.
    [`[plugins."${name}"]\nenabled = true\n[plugins."${name}".mcp_servers.multi-agent-bridge]\nenabled = false\n`,off],
    [`[plugins."${name}"]\n[plugins."${name}".mcp_servers.multi-agent-bridge]\nenabled = true\n`,{...off,plugins:{[name]:true}}],
    ["[features]\nplugins = false\n",{...none,isOff:true}],["[features]\nplugins = true\n",none],["features.plugins = false\n",{...none,isOff:true}],
    [null,none],["",none],['[plugins."x"\n',null],['[plugins."x@y"]\nenabled = "no"\n',null],
  ]) {
    if(config!==null)writeFileSync(join(home,"config.toml"),config);
    else assert.ok(!existsSync(join(home,"config.toml")) || (unlinkSync(join(home,"config.toml")),true));
    const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>/^(systemroot|path|temp|tmp)$/i.test(k)));
    const seen=spawnSync(process.execPath,["section/check-codex.mjs",cli,"--settings"],{encoding:"utf8",windowsHide:true,timeout:30_000,env:{...env,USERPROFILE:home,CODEX_HOME:home,HTTPS_PROXY:"http://127.0.0.1:9",HTTP_PROXY:"http://127.0.0.1:9"}});
    assert.equal(seen.status,expected?0:2,`${config}: ${seen.stderr}`);
    if(expected)assert.deepEqual(JSON.parse(seen.stdout),expected,config??"no file"); else assert.equal(seen.stdout.trim(),"");
  }
});

test("broker: a rival entering after filing cannot force the same job to create a second thread", {timeout:45_000},async t=>{
  const {run,requests,gate,lib,Client,connect,broker,BROKER_BUSY_RPC_CODE}=await isolatedRun(t);
  const {runAppServerTurn,buildPersistentTaskThreadName}=await lib("codex");
  const shared=await broker(),rival=await connect(run,shared);
  const section=(await rival.request("threadSection/create",{name:"协作复核"})).section;
  const ids=[],connections=[];
  let blocked=false,attempts=0,release=()=>{};
  Client.connect=async (_cwd,opts={})=>{
    const c=await connect(run,opts.disableBroker?{env:process.env,disableBroker:true}:shared);
    const rpc=c.request.bind(c),close=c.close.bind(c);
    connections.push(c.transport);
    c.close=async()=>{await close();for(const pipe of c.proc?.stdio??[])pipe?.destroy()};
    c.request=async(method,params)=>{
      if(method==="thread/start"){
        const out=await rpc(method,{...params,modelProvider:provider});
        assert.equal(out.modelProvider,provider);
        ids.push(out.thread.id);
        return out;
      }
      if(method!=="turn/start")return rpc(method,params);
      const current=(await rpc("thread/read",{threadId:params.threadId,includeTurns:false})).thread;
      assert.equal(current.modelProvider,provider);
      assert.equal(current.section?.id,section.id);
      assert.equal(params.input[0].text,"fixture");
      if(++attempts===1){
        let tempThread;
        try {
          tempThread=await rival.request("thread/start",{cwd:run,modelProvider:provider,sandbox:"read-only",ephemeral:true});
        } catch(e) { assert.equal(e.rpcCode,BROKER_BUSY_RPC_CODE);blocked=true }
        if(tempThread){
          assert.equal(tempThread.modelProvider,provider);
          gate.wait=new Promise(res=>{release=res});
          await rival.request("turn/start",{threadId:tempThread.thread.id,input:[{type:"text",text:"fixture",text_elements:[]}]});
        }
      }
      try {return await rpc(method,params)} finally {release();delete gate.wait}
    };
    return c;
  };
  try{
    const result=await runAppServerTurn(run,{prompt:"fixture",persistThread:true,threadName:buildPersistentTaskThreadName("并发")});
    assert.equal(result.finalMessage,"fixture-ok");
    assert.deepEqual({connections,created:ids.length,attempts,blocked,requests:requests()},
      {connections:["broker"],created:1,attempts:1,blocked:true,requests:1});
    assert.equal(result.threadId,ids[0]);
    const read=await rival.request("thread/list",{sectionId:section.id,sourceKinds:[],modelProviders:[]});
    assert.deepEqual(read.data.map(row=>row.id),ids);
  } finally {
    release();
    Client.connect=connect;
    await rival.close();
  }
});

test("a later helper recognizes this release, a partial patch is completed and all files restore",async()=>{
  const dir=temp(),root=join(dir,"copy");
  copyFixture(stock,root);
  const client=join(root,"scripts/lib/codex.mjs"),brokerFile=join(root,"scripts/app-server-broker.mjs");
  const pristineBroker=readFileSync(brokerFile);
  const commandFile=join(root,"scripts/codex-companion.mjs"),pristineCommand=readFileSync(commandFile);
  assert.equal(install(root,source,"check"),"stock");
  assert.equal(install(root,source,"apply"),"enabled");
  const current=readFileSync(client);
  const tool=join(dir,"apply-companion.mjs");
  writeFileSync(tool,readFileSync(resolve("section/apply-companion.mjs")));
  const helper=readFileSync(resolve("section/companion-section.mjs"),"utf8");
  assert.match(helper,/budgetMs = 2500/);
  writeFileSync(join(dir,"companion-section.mjs"),helper.replace("budgetMs = 2500","budgetMs = 3000"));
  const next=await moduleAt(tool);
  assert.equal(next.install(root,source,"check"),"previous");
  assert.equal(next.install(root,source,"apply"),"enabled");
  assert.notDeepEqual(readFileSync(client),current);
  assert.equal(next.install(root,source,"check"),"enabled");
  assert.equal(next.install(root,source,"restore"),"stock");
  assert.deepEqual(readFileSync(client),readFileSync(source));
  assert.deepEqual(readFileSync(brokerFile),pristineBroker);
  assert.deepEqual(readFileSync(commandFile),pristineCommand);
  assert.equal(install(root,source,"apply"),"enabled");
  const currentCommand=readFileSync(commandFile);
  assert.notDeepEqual(currentCommand,pristineCommand);
  writeFileSync(commandFile,pristineCommand);
  assert.equal(install(root,source,"check"),"previous");
  assert.equal(install(root,source,"apply"),"enabled");
  assert.deepEqual(readFileSync(commandFile),currentCommand);
  const customCommand=pristineCommand.toString()+"\n// manual command change";
  writeFileSync(commandFile,customCommand);
  const currentBroker=readFileSync(brokerFile);
  assert.equal(install(root,source,"restore"),"different");
  assert.deepEqual(readFileSync(brokerFile),currentBroker);
  assert.deepEqual(readFileSync(client),current);
  assert.equal(readFileSync(commandFile,"utf8"),customCommand);
  writeFileSync(commandFile,currentCommand);
  writeFileSync(brokerFile,pristineBroker);
  assert.equal(install(root,source,"check"),"previous");
  assert.equal(install(root,source,"apply"),"enabled");
  const custom=readFileSync(brokerFile,"utf8")+"\n// manual broker change";
  writeFileSync(brokerFile,custom);
  assert.equal(install(root,source,"restore"),"different");
  assert.deepEqual(readFileSync(client),current);
  assert.deepEqual(readFileSync(commandFile),currentCommand);
  writeFileSync(client,readFileSync(source));
  assert.equal(install(root,source,"apply"),"different");
  assert.deepEqual(readFileSync(client),readFileSync(source));
  assert.equal(readFileSync(brokerFile,"utf8"),custom);
});
test("background filing failures reach the real job log even with stderr disabled", {timeout:20000},async t=>{
  const {run,requests,lib,Client,connect}=await isolatedRun(t);
  const {runAppServerTurn,buildPersistentTaskThreadName}=await lib("codex");
  const {createProgressReporter}=await lib("tracked-jobs");
  const logFile=join(run,"fixture.log");
  const reporter=createProgressReporter({logFile,stderr:false});
  const client=await connect(run,{disableBroker:true,env:process.env});
  const request=client.request.bind(client);
  const created=new Set();
  Client.connect=async()=>client;
  client.request=async(method,params)=>{
    if(method==="thread/start"){
      const data=await request(method,{...params,modelProvider:provider});
      assert.equal(data.modelProvider,provider);
      created.add(data.thread.id);return data;
    }
    if(method==="turn/start"){
      assert.ok(created.has(params.threadId));
      assert.equal(params.input[0].text,"fixture");
    }
    return request(method,params);
  };
  try{
    const result=await runAppServerTurn(run,{prompt:"fixture",persistThread:true,threadName:buildPersistentTaskThreadName("单次"),
      onProgress:reporter});
    assert.equal(result.status,0);
    assert.equal(result.finalMessage,"fixture-ok");
    assert.equal(requests(),1);
    const log=readFileSync(logFile,"utf8");
    assert.equal(log.split("未确认新任务归入分区").length,2);
    assert.match(log,/\(missing\).*请勿重发/);
    assert.equal(created.size,1);
  }finally{
    Client.connect=connect;
    await client.close();for(const pipe of client.proc?.stdio??[])pipe?.destroy();
  }
});
test("a disconnected setup releases the broker to the next caller", {timeout:30000},async t=>{
  const {run,connect,broker,BROKER_BUSY_RPC_CODE,requests}=await isolatedRun(t);
  const shared=await broker(),first=await connect(run,shared),other=await connect(run,shared);
  try {
    const params={cwd:run,modelProvider:provider,ephemeral:false,sandbox:"read-only"};
    await first.request("thread/start",params);
    await assert.rejects(other.request("threadSection/list",{}),e=>e.rpcCode===BROKER_BUSY_RPC_CODE);
    await first.close();
    const result=await other.request("threadSection/list",{});
    assert.ok(Array.isArray(result.data));
    assert.equal(requests(),0);
  }finally{
    await first.close();await other.close();
  }
});
test("a different broker client can interrupt a filed turn and reuse the released broker", {timeout:30_000},async t=>{
  const {run,connect,broker,requests,gate,BROKER_BUSY_RPC_CODE}=await isolatedRun(t);
  const shared=await broker(),owner=await connect(run,shared),other=await connect(run,shared);
  let release;
  gate.wait=new Promise(resolve=>{release=resolve});
  let completion;
  const waitFor=async fn=>{
    const until=Date.now()+3000;
    while(!fn()&&Date.now()<until)await new Promise(resolve=>setTimeout(resolve,20));
    assert.ok(fn(),"timed out waiting for local app-server");
  };
  try {
    const section=(await owner.request("threadSection/create",{name:"协作复核"})).section;
    const created=await owner.request("thread/start",{cwd:run,modelProvider:provider,ephemeral:false,sandbox:"read-only"});
    assert.equal(created.modelProvider,provider);
    const threadId=created.thread.id;
    await owner.request("thread/section/move",{threadId,sectionId:section.id});
    owner.setNotificationHandler(m=>{
      if(m.method==="turn/completed"&&m.params.threadId===threadId)completion=m.params.turn;
    });
    const started=await owner.request("turn/start",{threadId,input:[{type:"text",text:"fixture",text_elements:[]}]});
    await waitFor(()=>requests()===1);
    await assert.rejects(other.request("threadSection/list",{}),e=>e.rpcCode===BROKER_BUSY_RPC_CODE);
    await other.request("turn/interrupt",{threadId,turnId:started.turn.id});
    await waitFor(()=>completion);
    assert.equal(completion.id,started.turn.id);
    assert.equal(completion.status,"interrupted");
    assert.ok((await other.request("threadSection/list",{})).data.some(s=>s.id===section.id&&s.name==="协作复核"));
    assert.equal((await other.request("thread/read",{threadId,includeTurns:false})).thread.section.id,section.id);
    assert.equal(requests(),1);
  }finally{
    release();await owner.close();await other.close();
  }
});
test("a legacy busy reply after thread creation never replays setup over a new transport", {timeout:20000},async t=>{
  const {run,lib,Client,connect,BROKER_BUSY_RPC_CODE,requests}=await isolatedRun(t);
  const {runAppServerTurn,buildPersistentTaskThreadName}=await lib("codex");
  let made=0,connected=0;
  const client={transport:"broker",close:async()=>{},request:async method=>{
    if(method==="thread/start"){made++;return {thread:{id:"fixture"}}}
    assert.equal(method,"thread/name/set");
    throw Object.assign(Error("busy after creation"),{rpcCode:BROKER_BUSY_RPC_CODE});
  }};
  Client.connect=async()=>{connected++;return client};
  try {
    await assert.rejects(runAppServerTurn(run,{persistThread:true,prompt:"fixture",threadName:buildPersistentTaskThreadName("legacy")}),/busy after creation/);
    assert.deepEqual([connected,made,requests()],[1,1,0]);
  } finally {Client.connect=connect}
});
