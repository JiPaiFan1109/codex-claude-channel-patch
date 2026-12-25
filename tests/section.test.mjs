import {test} from "node:test";
import assert from "node:assert/strict";
import {fileNewCompanionTask} from "../section/companion-section.mjs";
import {countReviews} from "../section/check-codex.mjs";
const target = {id:"reviews",name:"协作复核"};
const originalThread = {originator:"Claude Code",ephemeral:false,id:"thread1",section:null};
const options = {threadName:"Codex Companion Task: 中文",ephemeral:false};
function world(changes={}) {
  const calls=[];
  const handlers={
    "threadSection/list":()=>({data:[{id:"other",name:"协作复核（旧）"},target],nextCursor:null}),
    "thread/list":()=>({data:[{id:"older"}]}),
    "thread/section/move":()=>({}),
    "thread/read":()=>({thread:{...originalThread,section:target}}),
    ...changes,
  };
  const client={async request(method,params){calls.push({method,params});return handlers[method](params)}};
  return {calls, run:(thread={},opts={},ms)=>fileNewCompanionTask(client,{...originalThread,...thread},{...options,...opts},ms)};
}
test("new persistent companion is filed before the first entry and read back by id",async()=>{
  const w=world();
  assert.equal(await w.run(),"filed");
  assert.deepEqual(w.calls.map(x=>x.method),["threadSection/list","thread/list","thread/section/move","thread/read"]);
  assert.deepEqual(w.calls[2].params,{threadId:"thread1",sectionId:"reviews",beforeThreadId:"older"});
  assert.ok(!w.calls[1].params.currentAccountOnly,"the first row may belong to another account");
  assert.deepEqual(w.calls.at(-1).params,{threadId:"thread1",includeTurns:false});
});
test("section discovery is paginated and an empty section needs no insertion point",async()=>{
  const w=world({"threadSection/list":({cursor})=>cursor?{data:[target]}:{data:[],nextCursor:"2"},"thread/list":()=>({data:[]})});
  assert.equal(await w.run(),"filed");
  assert.deepEqual(w.calls[3].params,{threadId:"thread1",sectionId:"reviews"});
});
test("missing, renamed, ambiguous, or incomplete section list is left alone",async()=>{
  for(const [data,status] of [[[],"missing"],[[{...target,name:"已改名"}],"missing"],[[target,{...target,id:"dup"}],"ambiguous"]]){
    const w=world({"threadSection/list":()=>({data})});
    assert.equal(await w.run(),status);
    assert.equal(w.calls.length,1);
  }
  const w=world({"threadSection/list":()=>({data:[target],nextCursor:"same"})});
  assert.equal(await w.run(),"ambiguous");assert.equal(w.calls.length,2);
});
test("no routing by prompt, similar name or ambient cwd",async()=>{
  const w=world();
  for (const t of [{originator:"Codex Desktop"},{originator:null},{section:{id:"pinned"}},{section:undefined},{ephemeral:true},{parentThreadId:"p"},{attachedToThreadId:"p"},{forkedFromId:"f"},{id:null}]) assert.equal(await w.run(t),"skipped");
  for (const o of [{threadName:"Codex Companion Tasks: no"},{threadName:""},{threadName:undefined},{ephemeral:true}]) assert.equal(await w.run({},o),"skipped");
  assert.equal(w.calls.length,0);
});
test("a lost receipt or unsupported call never retries a side effect",async()=>{
  for (const method of ["threadSection/list","thread/list","thread/section/move","thread/read"]) {
    const w=world({[method]:()=>{throw Error("unsupported")}});
    assert.equal(await w.run(),"unavailable");
    assert.equal(w.calls.at(-1).method,method);
    assert.ok(w.calls.filter(x=>x.method==="thread/section/move").length<=1);
  }
});
test("catch a successful response that did not file the requested thread",async()=>{
  for(const thread of [{...originalThread,section:null},{id:"wrong",section:target}]){
    const w=world({"thread/read":()=>({thread})});
    assert.equal(await w.run(),"unverified");
    assert.equal(w.calls.length,4);
  }
});
test("timeout before moving does not schedule a late write",async()=>{
  let release;
  const w=world({"thread/list":()=>new Promise(resolve=>{release=resolve})});
  assert.equal(await w.run({}, {}, 25),"timeout");
  release({data:[]});await new Promise(resolve=>setTimeout(resolve,30));assert.equal(w.calls.length,2);
});
test("timeout on move does not retry",async()=>{
  const w=world({"thread/section/move":()=>new Promise(()=>{})});
  assert.equal(await w.run({}, {}, 20),"timeout");assert.equal(w.calls.length,3);
});
test("channel check counts the standalone tasks of every account and reads no turns",async()=>{
  const row={...originalThread,name:"Codex Companion Task: example"};
  const calls=[];
  const result=await countReviews(async(method,params)=>{
    calls.push(method);
    if(method==="threadSection/list")return [target];
    assert.equal(method,"thread/list");
    assert.ok(!params.currentAccountOnly);
    assert.equal(params.archived,false);
    assert.equal(params.useStateDbOnly,true);
    if(params.sectionId==="reviews")return [{...row,section:target,name:"用户重命名"},{...row,originator:"Codex Desktop",section:target}];
    assert.equal(params.sectionId,null);
    assert.equal(params.searchTerm,"Codex Companion Task");
    return [row,{...row,originator:"user"},{...row,section:{id:"mine"}},{...row,name:"Other Codex Companion Task"},
      {...row,ephemeral:true},{...row,parentThreadId:"p"},{...row,attachedToThreadId:"a"},{...row,forkedFromId:"f"}];
  });
  assert.deepEqual(result,{status:"ok",filed:1,unfiled:1});
  assert.deepEqual(calls,["threadSection/list","thread/list","thread/list"]);
});
test("channel check never guesses or creates a destination",async()=>{
  for(const [list,status] of [[[],"missing"],[[target,{...target,id:"two"}],"ambiguous"]]){
    const result=await countReviews(async(method)=>{
      assert.equal(method,"threadSection/list");
      return list;
    });
    assert.deepEqual(result,{status});
  }
});
