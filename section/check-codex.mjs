// Reads the sidebar metadata on this computer. With --create it also adds the review
// section when there is none. With --settings it reads the plugins in config.toml instead.
// It never creates a thread or submits a turn.
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { dirname } from "node:path";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

const SECTION="协作复核";

// Read only the target and unsectioned rows matching the standard task title.
// A title match alone is never sufficient. Do not output names or contents.
export async function countReviews(pages) {
  const matches=(await pages("threadSection/list",{})).filter(s=>s.name===SECTION && s.id);
  if(matches.length!==1) return {status:matches.length?"ambiguous":"missing"};
  const sectionId=matches[0].id;
  // Of every account on this computer, like the sidebar.
  const params={sourceKinds:[],modelProviders:[],archived:false,useStateDbOnly:true};
  const target=await pages("thread/list",{...params,sectionId,sortKey:"section_position"});
  const outside=await pages("thread/list",{...params,sectionId:null,searchTerm:"Codex Companion Task"});
  const task=t=>t.originator==="Claude Code" && t.ephemeral===false &&
    !t.parentThreadId && !t.attachedToThreadId && !t.forkedFromId;
  const filed=target.filter(t=>task(t) && t.section?.id===sectionId).length;
  const unfiled=outside.filter(t=>task(t) && t.section===null && /^Codex Companion Task(?:: |$)/.test(t.name??"")).length;
  return {status:"ok",filed,unfiled};
}

// Codex reads config.toml itself: TOML has several spellings for one and the same table.
export function pickSettings(config) {
  const plugins={},marketplaces={};
  // One whose server is switched off is as good as switched off itself.
  for(const [name,plugin] of Object.entries(config.plugins??{})) plugins[name]=plugin?.enabled!==false && !Object.values(plugin?.mcp_servers??{}).some(server=>server?.enabled===false);
  for(const [name,market] of Object.entries(config.marketplaces??{})) marketplaces[name]={type:market?.source_type??"",source:market?.source??""};
  return {plugins,marketplaces,isOff:config.features?.plugins===false};
}

async function run(cli, mode) {
  const mayCreate=mode==="--create";
  if(!cli || !/^[A-Za-z]:[\\/].*[\\/]codex\.exe$/i.test(cli)) {
    console.log("找不到本机 Codex 命令行。");process.exit(2);
  }
  const child=spawn(cli,["app-server"],{cwd:dirname(fileURLToPath(import.meta.url)),windowsHide:true,stdio:["pipe","pipe","ignore"]});
  const input=createInterface({input:child.stdout});
  const pending=new Map();
  let nextId=0;
  function settle(error){
    for(const job of pending.values())job.reject(error);
    pending.clear();
  }
  child.on("error",settle);
  child.on("exit",()=>settle(new Error("closed")));
  child.stdin.on("error",settle);
  input.on("line",line=>{
    let response;
    try {response=JSON.parse(line)}catch{return}
    const job=pending.get(response.id);
    if(!job || response.method!==undefined)return;
    pending.delete(response.id);
    if(response.error)job.reject(new Error("query failed"));
    else job.resolve(response.result);
  });
  const send=message=>child.stdin.write(JSON.stringify(message)+"\n");
  function query(method,params){
    const allowed=["initialize",...(mode==="--settings"?["config/read"]:["threadSection/list","thread/list"]),...(mayCreate?["threadSection/create"]:[])];
    if(!allowed.includes(method))throw Error("not an allowed query");
    return new Promise((resolve,reject)=>{
      const id=++nextId;
      pending.set(id,{resolve,reject});
      send({method,id,params});
    });
  }
  async function pages(method,params){
    const all=[],seen=new Set();
    let cursor=null;
    do {
      if(seen.has(cursor)||seen.size>=20)throw Error("pagination incomplete");
      seen.add(cursor);
      const page=await query(method,{...params,limit:100,cursor});
      all.push(...page.data);
      cursor=page.nextCursor;
    }while(cursor);
    return all;
  }
  async function check(){
    await query("initialize",{clientInfo:{name:"review_section_check",version:"1.0.0"},capabilities:{experimentalApi:false}});
    send({method:"initialized",params:{}});
    if(mode==="--settings"){
      console.log(JSON.stringify(pickSettings((await query("config/read",{includeLayers:false})).config)));
      return 0;
    }
    let found=await countReviews(pages);
    if(found.status==="missing" && mayCreate){
      await query("threadSection/create",{name:SECTION});
      found=await countReviews(pages);
    }
    const {status,filed,unfiled}=found;
    if(status==="missing"){
      console.log("未找到「协作复核」分区。");
      return 4;
    }
    if(status!=="ok"){
      console.log("存在重名的「协作复核」分区。");
      return 2;
    }
    const other=unfiled ? "另有 "+unfiled+" 条任务尚未分区。" : "未发现散落的同类任务。";
    console.log("「协作复核」内有 "+filed+" 条 Claude 任务，"+other);
    return unfiled ? 3 : 0;
  }
  // Nothing can be repaired without the settings, so a busy computer gets more time for them.
  const timeout=setTimeout(()=>{settle(new Error("timeout"));},mode==="--settings"?25000:12000);
  try{process.exitCode=await check();}
  catch{console.log(mode==="--settings"?"":"本机接口暂未返回完整的分区信息。未更改任何对话。");process.exitCode=2;}
  finally{
    clearTimeout(timeout);input.close();child.stdin.end();
    // A launcher can keep inherited stdio handles alive after the reply.
    child.stdout.destroy();child.unref();
  }
}
if(process.argv[1] && process.argv[1]!=="-" && realpathSync(process.argv[1])===realpathSync(fileURLToPath(import.meta.url))) await run(process.argv[2], process.argv[3]);
