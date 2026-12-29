import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {randomUUID} from "node:crypto";
import {setImmediate as next} from "node:timers/promises";
// Older Node versions take a .js file for CommonJS, so this one comes in as text, which cannot find what is beside it.
const js=readFileSync("plugin/codex-review/hooks/open-review.js","utf8").replace("../scripts/",new URL("../plugin/codex-review/scripts/",import.meta.url).href).replace("./resend.mjs",new URL("../plugin/codex-review/hooks/resend.mjs",import.meta.url).href);
const {register}=await import("data:text/javascript;base64,"+Buffer.from(js).toString("base64"));
const OLD="local_"+randomUUID();

// Two real copies of the hook, a shared simulated disk, independent desktop timers.
// All conditional writes check the version immediately before the mutation.
function group({ initial={}, starts, send, lookup, conflict=0, badRead=0, stat, locked=false }={}) {
  let version=initial===null?0:1,now=10_000_000;
  const reg="registry.json";
  const state=new Map(initial===null?[]:[[reg,JSON.stringify({projects:{},opened:[], ...initial})]]);
  const events=[], receipts=[], files=[];
  const base=p=>p.split("/").pop();
  const snapshot=()=>JSON.parse(state.get(reg));
  const sessions=[];
  async function receiver(project,options={}){
    const self=options.self??"local_"+randomUUID();
    const ticket=randomUUID()+".0.section4";
    const request=ticket+".request.json";
    state.set(request,JSON.stringify({folder:project,cwd:project,text:"fixture",title:project+" 协作复核",isNew:options.isNew??false}));
    files.push(request);
    const config={tick:null,alarms:[],self};
    sessions.push(config);
    const $={
      env:{get:async k=>k==="USERPROFILE"?"memory":"claude-desktop"},
      state:{get:async()=>({value:"auto",version:1})},
      clock:{now:async()=>now,every:(ms,fn)=>{config.tick??=fn;return {cancel(){}}},
        sleep:async ms=>{events.push({name:"sleep",ms});await next()},
        after:(ms,fn)=>{const a={at:now+ms,fn,cancel(){a.skip=true}};config.alarms.push(a);return a}},
      fs:{
        exists:async p=>p.endsWith("requests")||state.has(base(p)),
        list:async ()=>files.filter(n=>n===request).map(name=>({name,mtimeMs:now-10})),
        stat:async p=>{assert.equal(base(p),reg);return {version,kind:"file",isLink:false,...stat}},
        read:async p=>{const k=base(p);const s=state.get(k);await next();if(k===reg&&badRead-->0) return "{";return s},
        write:async(p,s,opts={})=>{
          const k=base(p);
          if(k===reg){
            if(locked)throw Object.assign(Error("conditional write busy"),{code:"ELOCKED"});
            if(conflict-->0) {
              state.set(reg,JSON.stringify({...snapshot(),projects:{...snapshot().projects,foreign:OLD}}));
              version++;
            }
            if(opts.ifVersion!=null && version!==opts.ifVersion)return {isSet:false,version};
            version++;events.push({name:"write",version,expected:opts.ifVersion});
          } else if(opts.ifVersion===0&&state.has(k)) return {isSet:false,version:1};
          state.set(k,s);return {isSet:true,version};
        }
      },
      prompt:{submit:async e=>{events.push({name:"submit"});return options.submit?options.submit(e):{text:e.text}}},
      tool:{call:async e=>{
        const name=e.tool.split("__").pop();
        events.push({name,project,session:e.session_id});
        if(name==="start_session"){
          const id="local_"+randomUUID();
          receipts.push({id,project});
          if(starts)return starts({id,project,e});
          await next();
          return {text:"Started "+id+"."};
        }
        if(name==="get_session"&&lookup)return lookup(e);
        if(name==="get_session")return {text:JSON.stringify({sessionId:e.session_id==="self"?self:e.session_id,title:e.session_id===OLD?"old":project+" 协作复核"})};
        if(name==="send_message")return send?send(e):{text:"ok (delivery: queued; message_id: x)"};
        if(name==="detach_session")return {text:"ok"};
        if(name==="list_sections")return {text:"[]"};
        throw Error("unexpected "+name);
      }}
    };
    register((event,fn)=>{if(event==="session.start")config.start=fn});
    await config.start($,{},async()=>({}));
    return {tick:()=>config.tick(),answer:()=>JSON.parse(state.get(ticket+".result.json")??"null")};
  }
  async function advance(ms){
    now+=ms;
    for(const s of sessions)for(const a of s.alarms)if(!a.skip&&a.at<=now){a.skip=true;a.fn()}
    await next();
  }
  return {snapshot,receiver,events,receipts,advance};
}

test("racing first launches create the absent registry only once",async()=>{
  const g=group({initial:null});
  const apps=await Promise.all(["one","two"].map(id=>g.receiver(id)));
  await Promise.all(apps.map(a=>a.tick()));
  assert.equal(g.events.filter(e=>e.name==="write"&&e.expected===0).length,1);
  assert.equal(g.receipts.length,2);
  assert.equal(g.snapshot().opened.length,2);
  for(const row of g.receipts)assert.equal(g.snapshot().projects[row.project],row.id);
});
for(const [why,opts] of Object.entries({
  "unversioned stat":{stat:{version:undefined}},
  "linked registry":{stat:{isLink:true}},
  "directory":{stat:{kind:"dir"}},
  "ELOCKED":{locked:true},
  "malformed older reservation":{initial:{opening:{old:{ticket:"abc",at:1,phase:"uncertain",previous:{}}}}}
})){
  test("registry "+why+" stops the launch without overwriting the original",async()=>{
    const g=group(opts);
    const before=g.snapshot(),app=await g.receiver("next");
    await app.tick();
    assert.equal(app.answer().status,"registry_error");
    assert.deepEqual(g.snapshot(),before);
    assert.equal(g.receipts.length,0);
  });
}
test("a late lookup cannot deliver after the caller was told nothing was sent",async()=>{
  let resolveLookup;
  const g=group({initial:{projects:{p:OLD}},lookup:()=>new Promise(r=>{resolveLookup=r})});
  const a=await g.receiver("p");
  const call=a.tick();
  for(let n=0;n<15&&!resolveLookup;n++)await next();
  assert.ok(resolveLookup);
  await g.advance(6000);await call;
  assert.equal(a.answer().status,"lookup_failed");
  resolveLookup({text:JSON.stringify({sessionId:OLD,title:"old"})});
  for(let n=0;n<8;n++)await next();
  assert.equal(g.events.filter(e=>e.name==="get_session").length,1);
  assert.equal(g.events.filter(e=>e.name==="submit"||e.name==="send_message").length,0);
  assert.equal(g.receipts.length,0);
});
test("different projects racing do not lose mappings or hourly slots", async()=>{
  const g=group();
  const apps=await Promise.all(["first","second","third"].map(x=>g.receiver(x)));
  await Promise.all(apps.map(a=>a.tick()));
  assert.equal(g.receipts.length,3);
  const disk=g.snapshot();
  assert.equal(Object.keys(disk.projects).length,3);
  assert.equal(disk.opened.length,3);
  for(const row of g.receipts)assert.equal(disk.projects[row.project],row.id);
  assert.ok(g.events.filter(x=>x.name==="write").every(x=>x.expected===x.version-1));
  assert.ok(apps.every(x=>x.answer().status==="opened"&&!x.answer().registryWarning));
});
test("concurrent new requests for one project only create one conversation",async()=>{
  const g=group();
  const apps=await Promise.all(["same","SAME"].map(x=>g.receiver(x)));
  await Promise.all(apps.map(a=>a.tick()));
  assert.equal(g.receipts.length,1);
  assert.equal(g.snapshot().projects.same,g.receipts[0].id);
  assert.equal(g.snapshot().opened.length,1);
  const results=apps.map(x=>x.answer().status).sort();
  assert.ok(results.includes("opened"));
  assert.ok(results.includes("project_busy")||results.includes("sent"));
});
test("two projects cannot race past the sixth hourly slot",async()=>{
  const g=group({initial:{opened:Array(5).fill(9_990_000)}});
  const apps=await Promise.all(["one","two"].map(x=>g.receiver(x)));
  await Promise.all(apps.map(a=>a.tick()));
  assert.equal(g.receipts.length,1);
  assert.equal(g.snapshot().opened.length,6);
  assert.ok(apps.some(a=>a.answer().reason==="limit"));
});
test("a new revision between read and reservation is merged",async()=>{
  const g=group({conflict:1});
  const a=await g.receiver("project");await a.tick();
  assert.equal(g.snapshot().projects.foreign,OLD);
  assert.equal(g.snapshot().projects.project,g.receipts[0].id);
  assert.equal(g.receipts.length,1);
});
test("a timed out open consumes one slot and prevents blind re-opening",async()=>{
  const g=group({starts:()=>({isError:true,text:"connection lost"})});
  const a=await g.receiver("project");await a.tick();
  assert.equal(a.answer().status,"unconfirmed");
  assert.equal(g.snapshot().opened.length,1);
  const b=await g.receiver("project");await b.tick();
  assert.equal(b.answer().status,"previous_unconfirmed");
  assert.equal(g.receipts.length,1);
  const c=await g.receiver("project",{isNew:true});await c.tick();
  assert.equal(g.receipts.length,2);
  assert.equal(g.snapshot().opened.length,2);
});
test("definitely not started frees the slot for a later normal request without --new",async()=>{
  let attempts=0;
  const g=group({starts:({id})=>++attempts===1
    ?{isError:true,text:"This session was archived meanwhile; nothing started."}
    :{text:"Started "+id+"."}});
  const a=await g.receiver("project");await a.tick();
  assert.equal(a.answer().status,"failed");
  assert.equal(g.snapshot().opened.length,0);
  await g.advance(100_000);
  const b=await g.receiver("project");await b.tick();
  assert.equal(b.answer().status,"opened");
  assert.equal(g.snapshot().opened.length,1);
  assert.equal(g.snapshot().projects.project,g.receipts[1].id);
});
test("transport exceptions containing rejection text are not application receipts",async()=>{
  const g=group({starts:()=>{throw Error("This session was archived meanwhile; nothing started.")}});
  const a=await g.receiver("p");await a.tick();
  assert.equal(a.answer().status,"unconfirmed");
  assert.equal(g.snapshot().opened.length,1);
  const b=await g.receiver("p");await b.tick();
  assert.equal(b.answer().status,"previous_unconfirmed");
  assert.equal(g.receipts.length,1);
});
test("a peer receipt arriving after 25 seconds cannot open a replacement",async()=>{
  let late;
  const g=group({initial:{projects:{p:OLD}},send:()=>new Promise(resolve=>{late=resolve})});
  const a=await g.receiver("p"),call=a.tick();
  for(let n=0;n<16&&!late;n++)await next();
  assert.ok(late);
  await g.advance(26_000);await call;
  assert.equal(a.answer().status,"unconfirmed");
  late({isError:true,text:"Message not delivered: session "+OLD+" is archived. (delivery: undelivered; message_id: late)"});
  for(let n=0;n<6;n++)await next();
  assert.equal(g.receipts.length,0);
  assert.equal(g.events.filter(x=>x.name==="send_message").length,1);
  assert.equal(g.snapshot().projects.p,OLD);
});
test("an unconfirmed reservation expires after the hourly window",async()=>{
  const g=group({starts:()=>({text:"unknown response"})});
  const a=await g.receiver("project");await a.tick();
  const b=await g.receiver("project");await b.tick();
  assert.equal(g.receipts.length,1);
  await g.advance(3_600_001);
  const c=await g.receiver("project");await c.tick();
  assert.equal(g.receipts.length,2);
  assert.equal(g.snapshot().opened.length,1);
});
test("a blocked start releases the slot without forwarding the message",async()=>{
  const g=group({starts:()=>({deny:"denied"})});
  const app=await g.receiver("p");await app.tick();
  assert.equal(app.answer().status,"blocked");
  assert.equal(g.snapshot().opened.length,0);
  assert.equal(g.receipts.length,1);
  const b=await g.receiver("p");await b.tick();
  assert.equal(b.answer().status,"blocked");
});
test("a busy target returns pending by five seconds and accepts a later tick",async()=>{
  let finish;
  const g=group({initial:{projects:{p:OLD}}});
  const a=await g.receiver("p",{self:OLD,submit:()=>new Promise(resolve=>{finish=resolve})});
  const awaited=a.tick();
  for(let n=0;n<12&&!finish;n++)await next();
  assert.ok(finish);
  await g.advance(5000);
  const early=a.answer();
  finish({text:"fixture"});
  await awaited;
  await a.tick();
  assert.equal(early?.status,"pending");
  assert.equal(a.answer().status,"pending");
  assert.equal(g.events.filter(x=>x.name==="submit").length,1);
  assert.equal(g.receipts.length,0);
});

test("a partial read during a write is retried without reissuing a tool call",async()=>{
  const g=group({badRead:2});
  const app=await g.receiver("test");
  await app.tick();
  assert.equal(app.answer().status,"opened");
  assert.equal(g.receipts.length,1);
  assert.deepEqual(g.events.filter(x=>x.name==="sleep").map(x=>x.ms),[25,50]);
});
test("repeated version conflicts stop before opening and preserve the other writer",async()=>{
  const g=group({conflict:30});
  const app=await g.receiver("persistent-conflict");
  await app.tick();
  assert.equal(app.answer().status,"registry_error");
  assert.equal(g.receipts.length,0);
  assert.deepEqual(g.snapshot().projects,{foreign:OLD});
});
test("a lost launch then an explicitly declined replacement keeps the earlier warning",async()=>{
  let n=0;
  const g=group({starts:()=>++n===1?{isError:true,text:"EOF"}:{deny:"declined"}});
  const a=await g.receiver("p");await a.tick();
  const b=await g.receiver("p",{isNew:true});await b.tick();
  const c=await g.receiver("p");await c.tick();
  assert.deepEqual([a.answer().status,b.answer().status,c.answer().status],["unconfirmed","blocked","previous_unconfirmed"]);
  assert.equal(g.receipts.length,2);assert.equal(g.snapshot().opened.length,1);
});
test("a late launch cannot steal a newer replacement's registration",async()=>{
  let resolveFirst;
  const g=group({starts:({id})=>!resolveFirst?new Promise(r=>{resolveFirst=()=>r({text:"Started "+id+"."})}):{text:"Started "+id+"."}});
  const a=await g.receiver("p");
  const call=a.tick();
  for(let n=0;n<18&&!resolveFirst;n++)await next();
  assert.ok(resolveFirst);
  await g.advance(46000);
  await call;
  assert.equal(a.answer().status,"unconfirmed");
  const b=await g.receiver("p",{isNew:true});await b.tick();
  assert.equal(b.answer().status,"opened");
  resolveFirst();
  for(let n=0;n<12;n++)await next();
  assert.equal(a.answer().status,"unconfirmed");
  assert.equal(g.receipts.length,2);
  assert.equal(g.snapshot().opened.length,2);
  assert.equal(g.snapshot().projects.p,g.receipts[1].id);
});
test("ten simultaneous starts cannot oversubscribe six slots",async()=>{
  const g=group();
  const jobs=await Promise.all(Array.from({length:10},(_,n)=>g.receiver("p"+n)));
  await Promise.all(jobs.map(j=>j.tick()));
  assert.equal(g.receipts.length,6);
  assert.equal(Object.keys(g.snapshot().projects).length,6);
  assert.equal(g.snapshot().opened.length,6);
  assert.equal(jobs.filter(j=>j.answer().reason==="limit").length,4);
  assert.ok(!jobs.some(j=>j.answer().registryWarning));
});
