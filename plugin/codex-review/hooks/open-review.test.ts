import { expect, mock, test } from 'claude-code/testing'
import { VERSION, claimOf, newsIn } from '../scripts/update-state.mjs'

const HOME = 'C:\\Users\\someone\\.local\\share\\codex-review'
const at = (name: string) => `${HOME}\\${name.replaceAll('/', '\\')}` // the engine hands hooks such paths
const NEW = 'local_11111111-1111-4111-8111-111111111111'
const OLD = 'local_22222222-2222-4222-8222-222222222222'
const SELF = 'local_33333333-3333-4333-8333-333333333333'
const ID = '44444444-4444-4444-8444-444444444444'
const SECTION = { id: 'section-reviews', kind: 'manual', name: '协作复核', shown: true, session_count: 2 }
const row = (values: any) => ({ result: {}, text: JSON.stringify(values) })
const REVIEW = {
  folder: 'E:\\项目-project', cwd: 'E:\\项目-project', title: '项目 协作复核',
  text: '请复核', background: '背景', isNew: false,
}

// Stands for the engine: files in memory, the desktop app's session tools, a clock.
const world = async ($: any, on: any, { mode = 'auto', files = {}, tools = {}, entrypoint = 'claude-desktop', rival = false, stuck = '', update = () => {} }: any = {}) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  const disk = new Map<string, { text: string, at: number }>()
  const versions = new Map<string, number>()
  const put = (path: string, value: unknown, at = clock.now()) => {
    versions.set(path,(versions.get(path)??0)+1)
    disk.set(path, { text: JSON.stringify(value), at })
  }
  const calls: any[] = []
  const submitted: string[] = []
  const prompts: any[] = []
  const runs: string[][] = []
  let filed = false
  mock.env(on, { USERPROFILE: 'C:\\Users\\someone', CLAUDE_CODE_ENTRYPOINT: entrypoint })
  for (const [name, value] of Object.entries(files)) put(at(name), value)
  const missing = (path: string) => { throw new Error(`${path} failed: ENOENT`) }
  on('fs.exists', (_: any, e: any) => slow(e.path, { value: [...disk.keys()].some(path => path.startsWith(e.path)) }))
  on('fs.list', (_: any, e: any) => ({
    value: [...disk].filter(([path]) => path.startsWith(`${e.path}\\`)).map(([path, file]) => ({
      name: path.slice(e.path.length + 1), kind: 'file', size: file.text.length, mtimeMs: file.at, isLink: false,
    })),
  }))
  let release = () => {}
  const slow = (path: string, answer: any) => stuck && path.startsWith(at(stuck)) ? new Promise(done => { release = () => { stuck = ''; done(answer) } }) : answer
  on('fs.read', (_: any, e: any) => slow(e.path, { value: disk.get(e.path)?.text ?? missing(e.path) }))
  on('fs.stat', (_:any,e:any)=>({value:{version:versions.get(e.path)??missing(e.path),kind:'file',isLink:false,size:10,mtimeMs:clock.now()}}))
  on('fs.write', (_: any, e: any) => {
    // A rival conversation creates the same file between this one's look and its write.
    const v=versions.get(e.path)??0
    if (e.ifVersion !== undefined && (rival || v !== e.ifVersion)) return { value: { isSet: false, version: v } }
    versions.set(e.path,v+1)
    disk.set(e.path, { text: e.text, at: clock.now() })
    return slow(e.path, { value: e.ifVersion !== undefined ? { isSet: true, version: v+1 } : undefined })
  })
  on('fs.remove', (_: any, e: any) => { if (!disk.delete(e.path)) missing(e.path); versions.delete(e.path); return { value: undefined } })
  on('state.get', () => ({ value: { value: mode, version: 1 } }))
  on('process.run', async (_: any, e: any) => { runs.push([...e.argv]); await update(); return { value: { exitCode: 0, stdout: '', stderr: '' } } })
  on('prompt.submit', (_: any, e: any) => { submitted.push(e.text); prompts.push(e); return tools.submit?.(e) ?? { text: e.text } })
  on('session.id', () => ({ value: SELF }))
  on('session.start', (_: any, e: any) => ({ cwd: e.cwd }))
  on('tool.call', (_: any, e: any) => {
    calls.push(e)
    const name = e.tool.split('__').pop()
    const answer = tools[name]?.(e,clock)
    if (answer) return answer
    if (name === 'start_session') return { result: {}, text: `Started ${NEW}.` }
    if (name === 'list_sections') return row([{ id: 'pinned', name: '', kind: 'pinned' }, SECTION])
    if (name === 'move_sessions') { filed = true; return { result: {}, text: 'Moved 1 session.' } }
    if (name === 'get_session' && e.session_id === NEW) return row({ sessionId: NEW, title: REVIEW.title, isArchived: false, group: filed ? {id: SECTION.id, name: SECTION.name} : undefined })
    if (name === 'get_session') return { result: {}, text: JSON.stringify({ sessionId: e.session_id === 'self' ? SELF : e.session_id, title: '旧复核', isArchived: false }) }
    if (name === 'send_message') return { result: {}, text: 'ok (delivery: delivered; message_id: 1)' }
    return { result: {}, text: 'ok' }
  })
  await $.session.start({ cwd: '/', surface: null, isInteractive: false })
  const json = (name: string) => { const file = disk.get(at(name)); return file && JSON.parse(file.text) }
  return {
    clock, calls, submitted, prompts, runs, json, put, release: () => release(),
    ask: (request: unknown, { age = 0, attempt = 0 } = {}) => put(at(`requests/${ID}.${attempt}.request.json`), request, clock.now() - age),
    answer: (attempt = 0) => json(`requests/${ID}.${attempt}.result.json`),
    used: (name: string) => calls.filter(e => e.tool.endsWith(`__${name}`)),
  }
}

test('opens a conversation, detaches it and remembers it', async ($, on) => {
  const it = await world($, on)
  it.ask(REVIEW)
  await it.clock.advance(1_600)
  expect(it.answer()).toEqual({ status: 'opened', title: '项目 协作复核', isAuto: true, section: 'filed' })
  expect(it.used('move_sessions')[0]).toMatchObject({tool: 'mcp__ccd_sidebar__move_sessions', session_ids: [NEW], section_id: SECTION.id})
  expect(it.calls.map(c => c.tool.split('__').pop())).toEqual(['start_session','detach_session','list_sections','get_session','move_sessions','get_session'])
  const [start] = it.used('start_session')
  expect(start.cwd).toBe(REVIEW.cwd)
  expect(start.prompt).toBe('请复核')
  expect(start.initiation).toBe('user_asked')
  expect(start.permission_mode).toBe(undefined)
  expect(it.used('detach_session')[0].session_id).toBe(NEW)
  expect(it.json('registry.json').projects['e:\\项目-project']).toBe(NEW)
  await it.clock.advance(10_000)
  expect(it.used('start_session').length).toBe(1)
})

test('uses the review conversation the project already has', async ($, on) => {
  const it = await world($, on, { files: { 'registry.json': { projects: { 'e:\\项目-project': OLD }, opened: [] } } })
  it.ask(REVIEW)
  await it.clock.advance(1_600)
  expect(it.answer()).toEqual({ status: 'sent', title: '旧复核' })
  expect(it.used('send_message')[0]).toMatchObject({ session_id: OLD, message: '请复核' })
  expect(it.used('start_session').length).toBe(0)
  expect(it.used('move_sessions').length).toBe(0)
})

test('takes the message itself when it is the review conversation', async ($, on) => {
  const it = await world($, on, { files: { 'registry.json': { projects: { 'e:\\项目-project': SELF }, opened: [] } } })
  it.ask(REVIEW)
  await it.clock.advance(1_600)
  expect(it.answer()).toEqual({ status: 'sent', title: '旧复核' })
  expect(it.submitted).toEqual(['请复核'])
  expect(it.used('send_message').length).toBe(0)
})

for (const [why, tools] of Object.entries({
  archived: { get_session: (e: any) => e.session_id === OLD && { result: {}, text: JSON.stringify({ sessionId: OLD, title: '旧', isArchived: true }) } },
  deleted: { get_session: (e: any) => e.session_id === OLD && { result: {}, isError: true, text: 'Session not found.' } },
  knownMissingId: { get_session: (e: any) => e.session_id === OLD && { result: {}, isError: true, text: 'Session '+OLD+' not found.' } },
  archivedDuringSend: { send_message: () => ({ result: {}, isError: true, text: 'Message not delivered: session '+OLD+' is archived; unarchive it first. (delivery: undelivered; message_id: fixture)' }) },
  deletedDuringSend: { send_message: () => ({ result: {}, isError: true, text: 'Message not delivered: session '+OLD+' not found. (delivery: undelivered; message_id: fixture)' }) },
})) {
  test(`opens another when the known one is ${why}`, async ($, on) => {
    const it = await world($, on, { tools, files: { 'registry.json': { projects: { 'e:\\项目-project': OLD, 'e:\\另一个': OLD }, opened: [] } } })
    it.ask(REVIEW)
    await it.clock.advance(1_600)
    expect(it.answer().status).toBe('opened')
    expect(it.json('registry.json').projects).toEqual({ 'e:\\项目-project': NEW, 'e:\\另一个': OLD })
  })
}

test('opens another when asked for a new one', async ($, on) => {
  const it = await world($, on, { files: { 'registry.json': { projects: { 'e:\\项目-project': OLD }, opened: [] } } })
  it.ask({ ...REVIEW, isNew: true })
  await it.clock.advance(1_600)
  expect(it.answer().status).toBe('opened')
})

test('outside auto mode it leaves others time to go first', async ($, on) => {
  const it = await world($, on, { mode: 'default' })
  it.ask(REVIEW)
  await it.clock.advance(3_100)
  expect(it.answer()).toBe(undefined)
  await it.clock.advance(3_000)
  expect(it.answer()).toEqual({ status: 'opened', title: '项目 协作复核', isAuto: false, section: 'filed' })
})

test('a bypass conversation opens the review in auto mode', async ($, on) => {
  const it = await world($, on, { mode: 'bypassPermissions' })
  it.ask(REVIEW)
  await it.clock.advance(1_600)
  expect(it.used('start_session')[0].permission_mode).toBe('auto')
})

test('a refusal is reported, and this conversation leaves the request alone', async ($, on) => {
  const it = await world($, on, { tools: { start_session: () => ({ result: {}, isError: true, text: 'Starting sessions is not enabled here.' }) } })
  it.ask(REVIEW)
  await it.clock.advance(1_600)
  expect(it.answer()).toEqual({ status: 'failed', reason: '此 Claude 对话不支持开启新会话' })
  it.ask(REVIEW, { attempt: 1 })
  await it.clock.advance(5_000)
  expect(it.answer(1)).toBe(undefined)
  expect(it.used('start_session').length).toBe(1)
})

test('takes a request another conversation failed at', async ($, on) => {
  const it = await world($, on)
  it.ask(REVIEW, { attempt: 1 })
  await it.clock.advance(1_600)
  expect(it.answer(1).status).toBe('opened')
})

test('leaves a request to the conversation that claimed it', async ($, on) => {
  const it = await world($, on)
  it.ask(REVIEW)
  it.put(at(`requests/${ID}.0.claimed.json`), {})
  await it.clock.advance(10_000)
  expect([it.answer(), it.calls.length]).toEqual([undefined, 0])
})

test('does nothing when another conversation claims it at the same moment', async ($, on) => {
  const it = await world($, on, { rival: true })
  it.ask(REVIEW)
  await it.clock.advance(10_000)
  expect([it.answer(), it.calls.length]).toEqual([undefined, 0])
})

test('stops at the hourly limit', async ($, on) => {
  const it = await world($, on, { files: { 'registry.json': { projects: {}, opened: Array(6).fill(900_000) } } })
  it.ask(REVIEW)
  await it.clock.advance(1_600)
  expect(it.answer()).toEqual({ status: 'failed', reason: 'limit' })
  expect(it.used('start_session').length).toBe(0)
})

for (const [why, content] of Object.entries({
  damaged: 'not an object', invalidId: { projects: { 'e:\\项目-project': 'wrong-id' }, opened: [] },
  invalidDate: { projects: {}, opened: ['yesterday'] }, wrongShape: { projects: [], opened: [] },
})) {
  test('keeps the registry and makes no review on ' + why, async ($, on) => {
    const it = await world($, on, { files: { 'registry.json': content } })
    it.ask(REVIEW)
    await it.clock.advance(1_600)
    expect(it.answer().status).toBe('registry_error')
    expect(it.json('registry.json')).toEqual(content)
    expect(it.calls.length).toBe(0)
  })
}
test('section probe reports a damaged registry without overwriting it',async ($,on)=>{
  const it=await world($,on,{files:{'registry.json':'unreadable'}})
  it.ask({isPing:true,checkSection:true})
  await it.clock.advance(1_700)
  expect(it.answer().status).toBe('registry_error')
  expect(it.json('registry.json')).toBe('unreadable')
  expect(it.calls.length).toBe(0)
})
test('a late registry failure is a warning and filing still finishes once',async ($,on)=>{
  const it=await world($,on,{tools:{start_session:()=>{
    it.put(at('registry.json'),'damaged during start')
    return {result:{},text:'Started '+NEW+'.'}
  }}})
  it.ask(REVIEW)
  await it.clock.advance(2_500)
  expect(it.answer()).toMatchObject({status:'opened',registryWarning:true,section:'filed'})
  expect(it.json('registry.json')).toBe('damaged during start')
  expect(it.used('start_session').length).toBe(1)
})

test('ignores a request nobody waits for any more', async ($, on) => {
  const it = await world($, on)
  it.ask(REVIEW, { age: 91_000 })
  await it.clock.advance(10_000)
  expect(it.answer()).toBe(undefined)
  expect(it.calls.length).toBe(0)
})

test('answers a ping without opening anything', async ($, on) => {
  const it = await world($, on)
  it.ask({ isPing: true })
  await it.clock.advance(1_600)
  expect(it.answer()).toEqual({ status: 'ready' })
  expect(it.calls.length).toBe(0)
})

test('does nothing outside the desktop app', async ($, on) => {
  const it = await world($, on, { entrypoint: 'cli' })
  it.ask(REVIEW)
  await it.clock.advance(30_000)
  expect(it.answer()).toBe(undefined)
})


for (const [why, sections, expected] of [
  ['duplicate', [SECTION, { ...SECTION, id:'another' }], 'ambiguous'],
  ['hidden', [{ ...SECTION, shown:false }], 'hidden'],
  ['renamed', [{ ...SECTION, name:'个人收藏' }], 'missing'],
  ['built-in', [{ ...SECTION, kind:'pinned' }], 'missing'],
  ['empty list', [], 'missing'],
  ['unreadable', {}, 'unknown'],
] as const) {
  test(`does not guess or create a section: ${why}`, async ($,on) => {
    const it = await world($,on,{tools:{list_sections: () => row(sections)}})
    it.ask(REVIEW)
    await it.clock.advance(1800)
    expect(it.answer()).toMatchObject({status:'opened',section:expected})
    expect(it.used('start_session').length).toBe(1)
    expect(it.used('create_section').length + it.used('move_sessions').length).toBe(0)
  })
}

for (const [why, props] of Object.entries({
  nested:{nestedUnder:SELF}, pinned:{pinned:true}, archived:{isArchived:true},
  remote:{isRemote:true}, renamed:{title:'手动改名'}, refiled:{group:{id:'manual-other'}},
  wrong:{sessionId:SELF}, sideChat:{sideChat:true},
})) {
  test(`leaves a ${why} session alone`,async ($,on)=>{
    const it=await world($,on,{tools:{get_session:()=>row({sessionId:NEW,title:REVIEW.title,...props})}})
    it.ask(REVIEW)
    await it.clock.advance(1700)
    expect(it.answer()).toMatchObject({status:'opened',section:'skipped'})
    expect(it.used('move_sessions').length).toBe(0)
  })
}

for (const tool of ['list_sections','detach_session','move_sessions']) {
  test(`${tool} failure cannot produce another review`,async ($,on)=>{
    const it=await world($,on,{tools:{[tool]:()=>({result:{},isError:true,text:'not available'})}})
    it.ask({...REVIEW,isNew:true})
    await it.clock.advance(12000)
    expect(it.answer()).toMatchObject({ status:'opened',section:'unknown' })
    expect(it.used('start_session').length).toBe(1)
    expect(it.json('registry.json').projects['e:\\项目-project']).toBe(NEW)
  })
}
test('move says done but membership did not change',async ($,on)=>{
  const it=await world($,on,{tools:{move_sessions:()=>({result:{},text:'ok'})}})
  it.ask(REVIEW)
  await it.clock.advance(1800)
  expect(it.answer()).toMatchObject({status:'opened',section:'unverified'})
  expect(it.used('move_sessions').length).toBe(1)
})
test('a section health check reports visibility and count without opening a session',async ($,on)=>{
  const it=await world($,on)
  it.ask({isPing:true,checkSection:true})
  await it.clock.advance(1800)
  expect(it.answer()).toEqual({status:'ready',version:VERSION,section:'visible',count:2})
  expect(it.calls.map(c=>c.tool)).toEqual(['mcp__ccd_sidebar__list_sections'])
})
test('multiple session ids in a receipt cannot select another conversation',async ($,on)=>{
  const it=await world($,on,{tools:{start_session:()=>({result:{},text:NEW+' or '+SELF})}})
  it.ask(REVIEW)
  await it.clock.advance(3000)
  expect(it.answer().status).toBe('unconfirmed')
  expect(it.calls.length).toBe(1)
})
for (const [why, tools] of Object.entries({
  lookup:{get_session:()=>({result:{},isError:true,text:'temporarily unavailable'})},
  wrongId:{get_session:()=>row({sessionId:SELF})},
  differentMissingId:{get_session:()=>({result:{},isError:true,text:'Session '+SELF+' not found.'})},
  selfUnavailable:{get_session:(e:any)=>e.session_id==='self'&&row({})},
  timeout:{send_message:()=>({result:{},isError:true,text:'timeout'})},
  noReceipt:{send_message:()=>({result:{},text:'maybe'})},
  unconfirmed:{send_message:()=>({result:{},text:'(delivery: unconfirmed; message_id: 2)'})}
})) {
  test(`lost or unclear ${why} never spawns a duplicate review`, async ($,on)=>{
    const it=await world($,on,{files:{'registry.json':{projects:{'e:\\项目-project':OLD},opened:[]}},tools})
    it.ask(REVIEW)
    await it.clock.advance(2500)
    expect(it.answer().status).toBe('get_session' in tools?'lookup_failed':'unconfirmed')
    if('get_session' in tools)expect(it.used('send_message').length).toBe(0)
    expect(it.used('start_session').length).toBe(0)
    expect(it.used('move_sessions').length).toBe(0)
  })
}
test('a dropped prompt in the target itself does not report success',async ($,on)=>{
  const it=await world($,on,{files:{'registry.json':{projects:{'e:\\项目-project':SELF},opened:[]}},tools:{submit:()=>({drop:'interrupted'})}})
  it.ask(REVIEW)
  await it.clock.advance(2000)
  expect(it.answer().status).toBe('unconfirmed')
  expect(it.used('start_session').length).toBe(0)
})


for (const [why,tools] of Object.entries({
  lookup:{get_session:()=>({deny:'Session not found.'})},
  selfLookup:{get_session:(e:any)=>e.session_id==='self'&&{deny:'permission denied'}},
  sending:{send_message:()=>({deny:'cannot deliver'})},
  declined:{send_message:()=>({isError:true,result:{},text:'Request rejected by the user'})},
})) {
  test('denial during '+why+' never opens a replacement',async($,on)=>{
    const it=await world($,on,{files:{'registry.json':{projects:{'e:\\项目-project':OLD},opened:[]}},tools})
    it.ask(REVIEW)
    await it.clock.advance(2_500)
    expect(it.answer().status).toBe('blocked')
    expect(it.used('start_session').length).toBe(0)
    expect(it.used('move_sessions').length).toBe(0)
  })
}
test('explicitly denied start is not escalated to another conversation',async ($,on)=>{
  const it=await world($,on,{tools:{start_session:()=>({deny:'user declined'})}})
  it.ask(REVIEW)
  await it.clock.advance(2100)
  expect(it.answer().status).toBe('blocked')
  expect(it.used('start_session').length).toBe(1)
})
test('a timeout opening a session is not an invitation to start again',async ($,on)=>{
  const it=await world($,on,{tools:{start_session:()=>({isError:true,result:{},text:'connection lost'})}})
  it.ask(REVIEW)
  await it.clock.advance(2100)
  expect(it.answer().status).toBe('unconfirmed')
  expect(it.used('start_session').length).toBe(1)
})
test('a versioned request is accepted once and its own claim is unique',async ($,on)=>{
  const it=await world($,on)
  it.put(at('requests/'+ID+'.0.section4.request.json'),REVIEW)
  await it.clock.advance(12000)
  expect(it.json('requests/'+ID+'.0.section4.result.json')).toMatchObject({status:'opened',section:'filed'})
  expect(it.used('start_session').length).toBe(1)
  expect(it.used('move_sessions').length).toBe(1)
})
test('queued delivery is accepted without a second send',async ($,on)=>{
  const it=await world($,on,{files:{'registry.json':{projects:{'e:\\项目-project':OLD},opened:[]}},tools:{send_message:()=>({result:{},text:'(delivery: queued; message_id: 3)'})}})
  it.ask(REVIEW)
  await it.clock.advance(1700)
  expect(it.answer().status).toBe('sent')
  expect(it.used('send_message').length).toBe(1)
  expect(it.used('start_session').length).toBe(0)
})

for (const [why, detail, expected] of [
  ['starting','Message not delivered: session '+OLD+' is still starting.','starting'],
  ['folder','Message not delivered to session '+OLD+': project folder no longer exists.','folder'],
  ['paused','Message not delivered to session '+OLD+': restarting paused after repeated crashes.','paused'],
  ['moving','Message not delivered: session '+OLD+' is moving to the cloud.','moving'],
  ['other','Message not delivered: reason not otherwise specified.','unavailable'],
  ['long','Message not delivered to session '+OLD+': '+'x'.repeat(800)+' folder no longer exists.','folder'],
]) {
  test('confirmed undelivered '+why+' has a reason and is not resent',async($,on)=>{
    const text=detail+' (delivery: undelivered; message_id: 42)'
    const it=await world($,on,{files:{'registry.json':{projects:{'e:\\项目-project':OLD},opened:[]}},tools:{send_message:()=>({result:{},isError:why!=='moving',text})}})
    it.ask(REVIEW)
    await it.clock.advance(2500)
    expect(it.answer()).toEqual({status:'undelivered',title:'旧复核',reason:expected})
    expect(it.used('send_message').length).toBe(1)
    expect(it.used('start_session').length).toBe(0)
  })
}
for (const [kind, text] of [
  ['wrong id','Message not delivered: session '+SELF+' is archived. (delivery: undelivered; message_id: 1)'],
  ['ambiguous','Message not delivered: session '+OLD+' is archived. (delivery: unconfirmed; message_id: 2)'],
  ['legacy unverified','cannot deliver'],
  ['missing stamp','Message not delivered: session '+OLD+' is archived.'],
]) {
  test('no replacement for '+kind,async ($,on)=>{
    const it=await world($,on,{files:{'registry.json':{projects:{'e:\\项目-project':OLD},opened:[]}},tools:{send_message:()=>({result:{},isError:true,text})}})
    it.ask(REVIEW)
    await it.clock.advance(2000)
    expect(it.answer().status).toBe('unconfirmed')
    expect(it.used('start_session').length).toBe(0)
  })
}
test('an uncertain start is charged and immediately repeated requests stop',async ($,on)=>{
  const it=await world($,on,{tools:{start_session:()=>({result:{},isError:true,text:'Timed out'})}})
  it.ask(REVIEW);await it.clock.advance(1800)
  expect(it.json('registry.json').opened.length).toBe(1)
  it.ask(REVIEW,{attempt:1});await it.clock.advance(1800)
  expect(it.answer(1).status).toBe('previous_unconfirmed')
  expect(it.used('start_session').length).toBe(1)
})

for (const [name, status] of [['get_session','lookup_failed'],['send_message','unconfirmed']]) {
  test('a stalled '+name+' cannot stall the next probe or open a replacement',async ($,on)=>{
    const it=await world($,on,{files:{'registry.json':{projects:{'e:\\项目-project':OLD},opened:[]}},tools:{[name]:()=>new Promise(()=>{})}})
    it.ask(REVIEW)
    await it.clock.advance(28000)
    expect(it.answer().status).toBe(status)
    it.ask({isPing:true},{attempt:1})
    await it.clock.advance(2000)
    expect(it.answer(1).status).toBe('ready')
    expect(it.used('send_message').length).toBe(name==='send_message'?1:0)
    expect(it.used('start_session').length).toBe(0)
  })
}
test('a still pending self submission answers quickly and the next probe is handled',async ($,on)=>{
  const it=await world($,on,{files:{'registry.json':{projects:{'e:\\项目-project':SELF},opened:[]}},tools:{submit:()=>new Promise(()=>{})}})
  it.ask(REVIEW)
  await it.clock.advance(7_000)
  expect(it.answer().status).toBe('pending')
  it.ask({isPing:true},{attempt:1})
  await it.clock.advance(2_000)
  expect(it.answer(1).status).toBe('ready')
  expect(it.submitted).toEqual(['请复核'])
  expect(it.used('start_session').length).toBe(0)
})

test('a cold peer returning delivered after 12 seconds is acknowledged once',async ($,on)=>{
  const it=await world($,on,{files:{'registry.json':{projects:{'e:\\项目-project':OLD},opened:[]}},tools:{
    send_message:async(_e:any,clock:any)=>{
      await clock.sleep(12_000)
      return {result:{},text:'Sent. (delivery: delivered; message_id: cold)'}
    }
  }})
  it.ask(REVIEW)
  await it.clock.advance(11_000)
  expect(it.answer()).toBe(undefined)
  await it.clock.advance(4_000)
  expect(it.answer()).toEqual({status:'sent',title:'旧复核'})
  expect(it.used('send_message').length).toBe(1)
  expect(it.used('start_session').length).toBe(0)
})
test('a 20 second delivery refusal still permits a 43 second confirmed replacement',async ($,on)=>{
  const it=await world($,on,{files:{'registry.json':{projects:{'e:\\项目-project':OLD},opened:[]}},tools:{
    send_message:async(_e:any,clock:any)=>{
      await clock.sleep(20_000)
      return {result:{},isError:true,text:'Message not delivered: session '+OLD+' is archived. (delivery: undelivered; message_id: cold)'}
    },
    start_session:async(_e:any,clock:any)=>{
      await clock.sleep(43_000)
      return {result:{},text:'Started '+NEW+'.'}
    }
  }})
  it.ask(REVIEW)
  await it.clock.advance(62_000)
  expect(it.answer()).toBe(undefined)
  await it.clock.advance(5_000)
  expect(it.answer()).toMatchObject({status:'opened',section:'filed'})
  expect(it.json('registry.json').projects['e:\\项目-project']).toBe(NEW)
  expect(it.used('start_session').length).toBe(1)
})
for (const [name,title,detail,reason] of [
  ['cloud','cloud-app','target cannot receive this message','unavailable'],
  ['quotes','is archived"): "moving to cloud','the project folder no longer exists','folder'],
  ['permission text','permission denied','the session is still starting','starting'],
  ['fake cause','folder no longer exists','restarts paused after crashes','paused'],
  ['real transfer','ordinary','moving to the cloud','moving']
]){
  test('only the reason, never a JSON-quoted title, explains '+name,async ($,on)=>{
    const text='Message not delivered to session '+OLD+' ('+JSON.stringify(title)+'): '+JSON.stringify(detail)+'. (delivery: undelivered; message_id: rich)'
    const it=await world($,on,{files:{'registry.json':{projects:{'e:\\项目-project':OLD},opened:[]}},tools:{
      send_message:()=>({result:{},isError:true,text})
    }})
    it.ask(REVIEW)
    await it.clock.advance(2000)
    expect(it.answer()).toEqual({status:'undelivered',title:'旧复核',reason})
    expect(it.used('start_session').length).toBe(0)
  })
}
for (const [why,detail,status,action] of [
  ['archived receiver','This session was archived meanwhile; nothing started.','failed',false],
  ['unsupported','Starting sessions is not supported for this session.','failed',false],
  ['disabled','Starting sessions is not enabled.','failed',false],
  ['own words',"Start sessions only on the user's own words to you here; this turn runs an automated event.",'failed',true],
  ['unattended','Starting sessions requires a user at the keyboard; this session runs unattended (scheduled or remotely dispatched).','failed',true],
  ['trust dialog','The project is not a trusted workspace yet, so nothing started. The trust dialog is open.','failed',true],
  ['trust unanswered','The folder is not a trusted workspace yet and no answer came. Nothing started.','failed',true],
  ['not signed in','Nothing started: no sign-in is loaded. Do this work in the current session.','failed',true],
  ['long receipt','x'.repeat(800)+'; nothing started.','failed',true],
  ['user declined','The user declined to trust the folder, so nothing started.','blocked',false],
  ['cancelled','This start was cancelled while waiting for the user; nothing started.','blocked',false],
  ['explicit application denial','Permission denied. Nothing started.','blocked',false],
] as const){
  test('confirmed no launch frees its reservation on '+why,async ($,on)=>{
    const it=await world($,on,{files:{'registry.json':{projects:{keep:OLD},opened:[900000]}},tools:{
      start_session:()=>({isError:true,result:{},text:detail})
    }})
    it.ask(REVIEW)
    await it.clock.advance(2000)
    expect(it.answer().status).toBe(status)
    expect(Boolean(it.answer().actionRequired)).toBe(action)
    expect(it.json('registry.json')).toEqual({projects:{keep:OLD},opened:[900000],opening:{}})
    expect(it.used('start_session').length).toBe(1)
    expect(it.used('move_sessions').length).toBe(0)
  })
}

const known = { looked: 1_000_000, latest: '9.0.0' }
const NEWS = newsIn(known, {}, 'C:\\Users\\someone')
const say = ($: any, text: string, more: any = {}) => $.prompt.submit({ text, origin: { kind: 'composer' }, ...more })

test('a receipt, version news and existing context reach the writer together, once', async ($, on) => {
  const name = `outbox/${SELF}.${ID}.json`
  const receipt = { session: SELF, target_id: ID, message_id: ID, state: 'sent', items: [{ at: 500, text: 'ok' }], ended: 700 }
  const it = await world($, on, { files: { 'update/state.json': known, [name]: receipt } })
  await say($, '查回执', { context: ['已有说明'] })
  const context = it.prompts[0].context
  expect(context.slice(0, 2)).toEqual(['已有说明', NEWS])
  expect(context[2]).toContain('自动补发到原来的 Codex 聊天')
  await say($, '继续')
  expect(it.prompts[1].context).toBe(undefined)
})

test('what the user writes first carries the news of a newer version, and nothing else does', async ($, on) => {
  const it = await world($, on, { files: { 'update/state.json': known } })
  expect(NEWS).toMatch(/^【协作通道补丁有新版】[^]*已经有 9\.0\.0/)
  for (const other of [{ origin: { kind: 'sdk' } }, { origin: { kind: 'peer' } }, { origin: { kind: 'plugin', name: 'x' } }, { origin: undefined }, { command: { name: 'review', args: '' } }, { isMeta: true }]) await say($, '不是用户写的', other)
  expect(it.prompts.map(e => e.context)).toEqual([undefined, undefined, undefined, undefined, undefined, undefined])
  await say($, '帮我看看', { context: ['原来就有的'] })
  expect([it.prompts[6].text, it.prompts[6].context]).toEqual(['帮我看看', ['原来就有的', NEWS]])
  await say($, '再来')
  expect(it.prompts[7].context).toBe(undefined)
})

test('a message from the phone counts as the user\'s own', async ($, on) => {
  const it = await world($, on, { files: { 'update/state.json': known, 'update/skipped.json': { version: '8.9.9' } } })
  await say($, '在路上', { origin: { kind: 'bridge' } })
  expect(it.prompts[0].context).toEqual([NEWS])
})

for (const [why, options] of Object.entries({
  'another conversation or Codex has said it today': { files: { 'update/state.json': known, [`update/${claimOf(1_000_000)}`]: {} } },
  'another conversation is quicker': { files: { 'update/state.json': known }, rival: true },
  'the user turned that version down': { files: { 'update/state.json': known, 'update/skipped.json': { version: '9.0.0' } } },
  'the user switched it off': { files: { 'update/state.json': known, 'update/off.json': {} } },
  'nobody can tell which one was turned down': { files: { 'update/state.json': known, 'update/skipped.json': null } },
  // It is there, and reading it fails.
  'what was turned down cannot be read': { files: { 'update/state.json': known, 'update/skipped.json.1': {} } },
  'there is no newer version': { files: { 'update/state.json': { looked: 1_000_000, latest: VERSION } } },
  'nobody has looked yet': {},
  'the file makes no sense': { files: { 'update/state.json': null } },
  'this is no desktop conversation': { files: { 'update/state.json': known }, entrypoint: 'cli' },
})) {
  test(`a message goes out as written when ${why}`, async ($, on) => {
    const it = await world($, on, options)
    await say($, '帮我看看')
    expect([it.prompts[0].text, it.prompts[0].context]).toEqual(['帮我看看', undefined])
  })
}

for (const stuck of ['update/state.json', 'update/off.json', 'update/skipped.json', 'update/told-']) test(`a disk that does not answer for ${stuck} holds a message back for a second at most, and the next one gets the news`, async ($, on) => {
  const it = await world($, on, { files: { 'update/state.json': known }, stuck })
  const sent = say($, '帮我看看')
  await it.clock.advance(900)
  expect(it.prompts.length).toBe(0)
  await it.clock.advance(200)
  await sent
  expect([it.prompts[0].text, it.prompts[0].context]).toEqual(['帮我看看', undefined])
  it.release()
  await it.clock.advance(100)
  await say($, '再来')
  expect(it.prompts[1].context).toEqual([NEWS])
})

// An hour is 2400 looks at the request folder, so it needs more than the usual five seconds.
test('GitHub is asked when nobody did for a day, and not again within the hour', { timeoutMs: 60_000 }, async ($, on) => {
  const it = await world($, on, { files: { 'update/state.json': { looked: 1_000_000 - 86_400_000 } } })
  await it.clock.advance(60_000)
  expect(it.runs.length).toBe(1)
  expect(it.runs[0][0]).toBe('node')
  expect(it.runs[0][1]).toMatch(/codex-review[\\/]scripts[\\/]update\.mjs$/)
  expect(it.runs[0].slice(2)).toEqual(['--look'])
  await it.clock.advance(3_600_000)
  expect(it.runs.length).toBe(2)
})

for (const [why, files] of Object.entries({
  'somebody did today': { 'update/state.json': { looked: 1_000_000 - 86_300_000 } },
  'the user switched it off': { 'update/off.json': {} },
  'what was turned down cannot be read': { 'update/skipped.json.1': {} },
})) {
  test(`GitHub is left alone when ${why}`, async ($, on) => {
    const it = await world($, on, { files })
    await it.clock.advance(60_000)
    expect(it.runs).toEqual([])
  })
}

for (const [why, update] of Object.entries({ 'never ends': () => new Promise(() => {}), fails: () => { throw new Error('no node here') } })) {
  test(`reviews are opened as ever while the search for a newer version ${why}`, async ($, on) => {
    const it = await world($, on, { update })
    it.ask(REVIEW)
    await it.clock.advance(1_600)
    expect([it.runs.length, it.answer().status]).toEqual([1, 'opened'])
  })
}
