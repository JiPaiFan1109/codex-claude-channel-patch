import { expect, mock, test } from 'claude-code/testing'

const SEND = 'mcp__plugin_multi-agent-bridge_multi-agent-bridge__send'
const SHARE = 'C:\\Users\\someone\\.local\\share' // the engine hands hooks such paths
const HOST = `${SHARE}\\multi-agent-bridge\\codex-host.json`
const OUTBOX = `${SHARE}\\codex-review\\outbox`
const ME = '11111111-1111-4111-8111-111111111111'
const OTHER = '22222222-2222-4222-8222-222222222222'
const CHAT = '33333333-3333-4333-8333-000000000001'
const MINE = `${OUTBOX}\\${ME}.${CHAT}.json`
const THEIRS = `${OUTBOX}\\${OTHER}.${CHAT}.json`
const TEXT = '同意 abc12345。'
const START = new Date(2026, 11, 28, 18, 56).getTime()
const SECOND = 1_000, MINUTE = 60_000, HOUR = 3_600_000, DAY = 86_400_000
const HEAD = '（自动补发：这条写于 12 月 28 日 18:56，当时没能送到 Codex。里面有提交号时请先核对，代码在那之后改过的话，这个结论就不再有效。）\n\n'

const yes = (reason = 'submitted') => ({ result: {}, text: JSON.stringify({ delivery: { status: 'submitted' }, outcome: { delivered: true, retry: 'no', reason }, summary: 'Handed off; recipient outcome unknown.' }) })
const no = (reason = 'route_unavailable', delivered: unknown = false) => ({ result: {}, isError: true, text: `1 Codex Desktop endpoint is not present.\nMessage not sent.\n${JSON.stringify({ outcome: { delivered, retry: 'after_fix', reason } })}` })

// Stands for the engine, the disk, the bridge with its records, and Codex.
const world = async ($: any, on: any, { session = ME, entrypoint = 'claude-desktop', hasTool = true }: any = {}) => {
  // Hours pass between two ticks here, as they do for a computer asleep: every timer costs real time.
  let skipped = 0
  const clock = mock.clock(((event: any, hook: any) => on(event, event !== 'clock.now' ? hook : () => ({ value: now() }))) as any, { now: START })
  const now = () => clock.now() + skipped
  mock.session(on)
  const notes: string[] = []
  on('prompt.submit', (_: any, e: any) => {
    if (it.drop) return { drop: 'not submitted' }
    notes.push(...(e.context ?? []))
    return { text: e.text }
  })
  const disk = new Map<string, { text: string, at: number, version: number }>()
  let version = 0
  const put = (path: string, value: unknown, at = now()) => { disk.set(path, { text: typeof value === 'string' ? value : JSON.stringify(value), at, version: ++version }) }
  const it = {
    allow: true, clock, disk, put, isOpen: false, hasTool, isBroken: false, busy: 0, onList: () => {},
    sends: [] as any[], received: [] as any[], toasts: [] as string[], notices: [] as string[], script: [] as any[],
    json: (path = MINE) => { const file = disk.get(path); return file && JSON.parse(file.text) },
    notes: () => notes, drop: false, statFails: 0,
    prompt: (more = {}) => $.prompt.submit({ text: '送到了吗', origin: { kind: 'composer' }, ...more }),
    open: () => { it.isOpen = true; put(HOST, { pipePath: `pipe ${version}` }) },
    pass: async (ms: number, step = 30 * MINUTE) => {
      for (const end = now() + ms; now() < end;) { skipped += Math.max(0, Math.min(step, end - now()) - 4 * SECOND); await clock.advance(4 * SECOND) }
    },
    say: (message = TEXT, more = {}) => $.tool.call({ tool: SEND, app: 'codex', target_id: CHAT, message, ...more }),
  }
  const missing = (path: string) => { throw new Error(`${path} failed: ENOENT`) }
  const isStale = (e: any) => e.ifVersion !== undefined && (disk.get(e.path)?.version ?? 0) !== e.ifVersion
  put(HOST, { pipePath: 'pipe of yesterday' }, START - DAY)
  mock.env(on, { USERPROFILE: 'C:\\Users\\someone', CLAUDE_CODE_ENTRYPOINT: entrypoint })
  on('fs.exists', (_: any, e: any) => ({ value: [...disk.keys()].some(path => path === e.path || path.startsWith(`${e.path}\\`)) }))
  on('fs.list', (_: any, e: any) => ({
    value: [...disk].filter(([path]) => path.startsWith(`${e.path}\\`)).map(([path, file]) => ({
      name: path.slice(e.path.length + 1), kind: 'file', size: file.text.length, mtimeMs: file.at, isLink: false,
    })),
  }))
  on('fs.read', (_: any, e: any) => ({ value: disk.get(e.path)?.text ?? missing(e.path) }))
  on('fs.stat', (_: any, e: any) => { if (e.path === HOST && it.statFails-- > 0) throw Error('locked'); const file = disk.get(e.path) ?? missing(e.path)!; return { value: { version: file.version, kind: 'file', isLink: false, size: 1, mtimeMs: file.at } } })
  on('fs.write', (_: any, e: any) => {
    if (it.isBroken && e.path.startsWith(OUTBOX)) throw new Error('ENOSPC')
    if (isStale(e)) return { value: { isSet: false, version: disk.get(e.path)?.version ?? 0 } }
    put(e.path, e.text)
    return { value: { isSet: true, version } }
  })
  on('fs.remove', (_: any, e: any) => {
    if (it.busy-- > 0) throw new Error('EBUSY')
    if (isStale(e)) return { value: { isDeleted: false, version: disk.get(e.path)?.version ?? 0 } }
    if (!disk.delete(e.path)) missing(e.path)
    return { value: { isDeleted: true, version: 0 } }
  })
  on('session.id', () => ({ value: session }))
  on('session.start', (_: any, e: any) => ({ cwd: e.cwd }))
  on('tool.check', () => ({ decision: it.allow ? 'allow' : 'deny', reason: 'test' }))
  on('tool.list', () => { it.onList(); return { value: it.hasTool ? [{ name: SEND, description: '', mcp: true }] : [] } })
  on('ui.toast', (_: any, e: any) => { it.toasts.push(e.text); return { value: undefined } })
  on('ui.notify', (_: any, e: any) => { it.notices.push(e.text); return { value: { isSent: true, channel: 'client' } } })
  const records = new Map<string, any>()
  on('tool.run', async (_: any, e: any) => {
    it.sends.push(e)
    const known = e.message_id && records.get(e.message_id)
    if (known) return known.message !== e.message ? no('id_conflict') : known.isSent ? yes('already_submitted') : no(known.reason)
    const scripted = it.script.shift()
    const answer = await (typeof scripted === 'function' ? scripted(e) : scripted)
    if (answer === undefined ? it.isOpen : answer.isSent) {
      it.received.push(e)
      if (e.message_id) records.set(e.message_id, { message: e.message, isSent: true })
    }
    return answer?.answer ?? answer ?? (it.isOpen ? yes() : no())
  })
  await $.session.start({ cwd: '/', surface: null, isInteractive: false })
  return it
}

test('what Codex missed while it was closed reaches it once it is open, and only once', async ($, on) => {
  const it = await world($, on)
  const answer = await it.say()
  expect(answer.isError).toBe(true)
  expect(answer.text).toBe(no().text)
  expect(answer.context.length).toBe(1)
  expect(answer.context[0]).toContain('不要重发')
  expect(answer.context[0].replaceAll('/', '\\')).toContain(MINE)
  expect(it.json()).toMatchObject({ state: 'waiting', session: ME, target_id: CHAT, items: [{ text: TEXT }] })

  await it.pass(6 * MINUTE, 20 * SECOND)
  expect(it.received).toEqual([])
  it.open()
  await it.clock.advance(14 * SECOND)
  expect(it.received).toEqual([]) // its window is still starting up
  await it.clock.advance(8 * SECOND)
  expect(it.received.length).toBe(1)
  expect(it.received[0]).toMatchObject({ tool: SEND, app: 'codex', target_id: CHAT, message: HEAD + TEXT, include_message: false })
  expect('transport' in it.received[0]).toBe(false)
  await it.prompt()
  expect([...it.disk.keys()]).toEqual([HOST])
  expect(it.notes().length).toBe(1)
  expect(it.notes()[0]).toContain('已在 12 月 28 日 19:02 自动补发')
  expect(it.toasts.length).toBe(1)
  expect(it.notices).toEqual([])

  it.open()
  await it.pass(3 * HOUR)
  expect(it.received.length).toBe(1)
  expect(it.notes().length).toBe(1)
})

test('waits patiently, under a new id each time, while Codex stays closed', async ($, on) => {
  const it = await world($, on)
  await it.say()
  await it.pass(22 * MINUTE, 15 * SECOND) // after 15 s twice, then 30 s, 1, 2, 5 and 10 minutes
  const early = it.sends.length
  expect(early).toBe(8)
  await it.pass(6 * HOUR, 6 * MINUTE) // and then every half hour
  const more = it.sends.length - early
  expect(more > 8 && more <= 12).toBe(true)
  const ids = it.sends.slice(1).map((e: any) => e.message_id)
  expect(new Set(ids).size).toBe(ids.length)
  expect(ids.every((id: string) => /^[0-9a-f-]{36}$/.test(id))).toBe(true)
  it.open()
  await it.clock.advance(21 * SECOND)
  expect(it.received.length).toBe(1)
})

test('counts a Codex that opens while the message is being refused', async ($, on) => {
  const it = await world($, on)
  it.script.push(() => { it.open(); return no() })
  await it.say()
  await it.clock.advance(21 * SECOND)
  expect(it.received.length).toBe(1)
})

test('keeps trying while Codex is still starting up', async ($, on) => {
  const it = await world($, on)
  await it.say()
  await it.pass(5 * HOUR)
  it.open()
  const before = it.sends.length
  it.script.push(no('protocol_incompatible'), no('deadline'), no('route_unverified'))
  await it.clock.advance(80 * SECOND) // 15 s for the window, then after 15 s and 30 s more
  expect(it.sends.length - before).toBe(3)
  expect(it.received).toEqual([])
  await it.clock.advance(55 * SECOND)
  expect(it.received.length).toBe(1)
})

test('changes of the registration alone do not put the sending off', async ($, on) => {
  const it = await world($, on)
  await it.say()
  await it.pass(5 * HOUR)
  for (let i = 0; i < 4; i++) { it.open(); await it.clock.advance(5 * SECOND) }
  expect(it.received.length).toBe(1)
})

for (const reason of ['delivery_unconfirmed', 'prior_uncertain']) {
  test(`does not repeat a sending of unknown outcome: ${reason}`, async ($, on) => {
    const it = await world($, on)
    await it.say()
    it.open()
    it.script.push({ isSent: true, answer: no(reason, 'unknown') })
    await it.clock.advance(MINUTE)
    await it.pass(DAY)
    expect(it.received.length).toBe(1)
    await it.prompt()
    expect(it.disk.has(MINE)).toBe(false)
    expect(it.notes()[0]).toContain('可能到了，也可能没到')
    expect(it.notices.length).toBe(1)
    expect(it.toasts).toEqual([])
  })
}

test('asks for the same id again when the bridge gave no answer', async ($, on) => {
  const it = await world($, on)
  await it.say()
  it.open()
  it.script.push({ isSent: true, answer: { result: {}, isError: true, text: 'MCP error -32001: Request timed out' } })
  await it.clock.advance(MINUTE)
  const [, first, second] = it.sends
  expect(it.sends.length).toBe(3)
  expect(second.message_id).toBe(first.message_id)
  expect(second.message).toBe(first.message)
  expect(it.received.length).toBe(1)
  await it.prompt()
  expect(it.notes()[0]).toContain('自动补发到原来的 Codex 聊天')
})

test('a call that fails outright is not taken for a refusal', async ($, on) => {
  const it = await world($, on)
  await it.say()
  it.open()
  it.script.push(() => { throw new Error('gone') }, () => { throw new Error('gone') })
  await it.clock.advance(MINUTE)
  await it.pass(HOUR)
  expect(it.sends.length).toBe(3)
  expect(it.received).toEqual([])
  await it.prompt()
  expect(it.notes()[0]).toContain('可能到了，也可能没到')
})

test('puts several messages for one chat together, each once and in order', async ($, on) => {
  const it = await world($, on)
  await it.say('先看结论：不同意。')
  const { message_id } = it.json()
  await it.clock.advance(2 * MINUTE)
  const second = await it.say('更正：同意 abc12345。')
  expect(second.context[0]).toContain('共 2 段')
  await it.say('先看结论：不同意。')
  expect(it.json().items.map((item: any) => item.text)).toEqual(['先看结论：不同意。', '更正：同意 abc12345。'])
  expect(it.json().message_id === message_id).toBe(false)
  it.open()
  await it.clock.advance(MINUTE)
  expect(it.received.map((e: any) => e.message)).toEqual([
    '（自动补发：下面 2 条写于 12 月 28 日 18:56、12 月 28 日 18:58，当时没能送到 Codex。几条说法不同时，以最后一条为准。里面有提交号时请先核对，代码在那之后改过的话，这个结论就不再有效。）' +
    '\n\n【第 1 条，12 月 28 日 18:56】\n先看结论：不同意。\n\n【第 2 条，12 月 28 日 18:58】\n更正：同意 abc12345。'])
})

test('keeps messages for different chats apart', async ($, on) => {
  const it = await world($, on)
  const second = '33333333-3333-4333-8333-000000000002'
  await it.say()
  await it.say('另一件事', { target_id: second, transport: 'desktop' })
  it.open()
  await it.clock.advance(MINUTE)
  expect(it.received.map((e: any) => [e.target_id, e.transport, e.message.endsWith(e.target_id === CHAT ? TEXT : '另一件事')])).toEqual([[CHAT, undefined, true], [second, 'desktop', true]])
})

test('a later message that arrives ends the waiting', async ($, on) => {
  const it = await world($, on)
  await it.say('先看结论：不同意。')
  it.open()
  const answer = await it.say()
  expect(answer.isError).toBe(undefined)
  expect(answer.context[0]).toContain('不再单独补发')
  await it.clock.advance(MINUTE)
  await it.pass(DAY)
  expect(it.received.map((e: any) => e.message)).toEqual([TEXT])
  expect(it.notes()).toEqual([])
})

test('sending the same message by hand ends the waiting without a word', async ($, on) => {
  const it = await world($, on)
  await it.say()
  it.open()
  const answer = await it.say()
  expect(answer.context).toBe(undefined)
  await it.clock.advance(MINUTE)
  await it.pass(DAY)
  expect(it.received.length).toBe(1)
})

// A sending that takes until the test ends it.
const slow = (it: any) => {
  const held: any = {}
  it.script.push(() => new Promise(resolve => { held.end = resolve }))
  return held
}

test('a message sent by hand lets the one under way finish first', async ($, on) => {
  const it = await world($, on)
  await it.say('先看结论：不同意。')
  it.open()
  const first = slow(it)
  await it.clock.advance(18 * SECOND)
  expect(it.sends.length).toBe(2)
  const answer = it.say()
  await it.clock.advance(2 * SECOND)
  expect(it.sends.length).toBe(2)
  first.end({ isSent: true, answer: yes() })
  await it.clock.advance(SECOND)
  expect((await answer).context).toBe(undefined)
  await it.clock.advance(MINUTE)
  await it.pass(HOUR)
  expect(it.sends.length).toBe(3)
  expect(it.received.map((e: any) => e.message.endsWith('不同意。'))).toEqual([true, false])
})

test('nothing kept sets out beside a message sent by hand', async ($, on) => {
  const it = await world($, on)
  await it.say('先看结论：不同意。')
  it.open()
  await it.clock.advance(10 * SECOND)
  const byHand = slow(it), answer = it.say()
  await it.clock.advance(30 * SECOND)
  expect(it.sends.length).toBe(2)
  byHand.end({ isSent: true, answer: yes() })
  await it.clock.settle()
  expect((await answer).context[0]).toContain('不再单独补发')
  await it.clock.advance(MINUTE)
  expect(it.received.map((e: any) => e.message)).toEqual([TEXT])
  await it.prompt()
  expect([...it.disk.keys()]).toEqual([HOST])
})

test('a message sent by hand waits its turn when one under way takes long', async ($, on) => {
  const it = await world($, on)
  await it.say('先看结论：不同意。')
  it.open()
  const first = slow(it)
  await it.clock.advance(18 * SECOND)
  const early = it.say()
  await it.clock.advance(6 * SECOND)
  expect((await early).text).toContain('已经存下')
  expect(it.sends.length).toBe(2)
  expect(it.json().items.length).toBe(1)
  first.end({ isSent: true, answer: yes() })
  await it.clock.advance(4 * SECOND)
  expect(it.json().items[0].text).toBe(TEXT)
  await it.clock.advance(30 * SECOND)
  expect(it.received.map((e: any) => e.message.endsWith('不同意。'))).toEqual([true, false])
})

test('an unrelated abandoned claim cannot block a new message after five minutes', async ($, on) => {
  const it = await world($, on)
  it.put(MINE, waiting({ session: ME, next: START + DAY }))
  it.put(MINE.replace(/json$/, 'sending'), `${OTHER} bbbbbbbb-0000-4000-8000-000000000000`, START - 6 * MINUTE)
  await it.clock.advance(4 * SECOND)
  it.isOpen = true
  const answer = it.say('更正：不同意。')
  await it.clock.advance(6 * SECOND)
  expect((await answer).context[0]).toContain('不再单独补发')
  expect(it.received.map((e: any) => e.message)).toEqual(['更正：不同意。'])
})

// The bridge has an immutable batch. New arrivals stay separate even if the sender exits.
for (const [what, outcome, said] of [['arrives', yes(), '已在'], ['is of unknown outcome', no('delivery_unconfirmed', 'unknown'), '可能到了']] as [string, any, string][]) {
  test(`what is kept while an earlier message ${what} goes out alone`, async ($, on) => {
    const it = await world($, on)
    await it.say('先看结论：不同意。')
    it.open()
    const earlier = slow(it)
    await it.clock.advance(20 * SECOND)
    const before = it.json().message_id
    const answer = it.say()
    await it.clock.advance(6 * SECOND)
    expect((await answer).text).toContain('已经存下')
    expect(it.json().message_id).toBe(before)
    expect(it.json().later).toMatchObject([{ text: TEXT }])
    earlier.end({ isSent: true, answer: outcome })
    await it.clock.advance(MINUTE)
    expect(it.received.map((e: any) => [e.message.includes('不同意。'), e.message.includes(TEXT)])).toEqual([[true, false], [false, true]])
    await it.prompt()
    expect(it.notes().length).toBe(2)
    expect(it.notes()[0]).toContain(said)
    expect([...it.disk.keys()]).toEqual([HOST])
  })
}

test('two messages sent at once are kept in the order they were written', async ($, on) => {
  const it = await world($, on)
  const first = slow(it), one = it.say('第一条')
  await it.clock.advance(SECOND)
  await it.say('第二条')
  first.end(no())
  await one
  expect(it.json().items.map((item: any) => item.text)).toEqual(['第一条', '第二条'])
})

test('a file that is busy for a moment holds nothing up', async ($, on) => {
  const it = await world($, on)
  await it.say('先看结论：不同意。')
  it.busy = 2
  const answer = it.say()
  await it.clock.advance(SECOND)
  await answer
  expect(it.disk.has(MINE.replace(/json$/, 'sending'))).toBe(false)
  it.open()
  it.onList = () => { it.busy = 2 }
  await it.clock.advance(25 * SECOND)
  expect(it.received.length).toBe(1)
  await it.prompt()
  expect([...it.disk.keys()]).toEqual([HOST])
})

test('looks again before sending, as another conversation can have just done so', async ($, on) => {
  const it = await world($, on)
  await it.say()
  it.open()
  it.onList = () => it.put(MINE, { ...it.json(), state: 'sent', ended: START + MINUTE })
  await it.clock.advance(MINUTE)
  expect(it.sends.length).toBe(1)
  await it.prompt()
  expect([...it.disk.keys()]).toEqual([HOST])
  expect(it.notes().length).toBe(1)
})

for (const isOpen of [true, false]) {
  test(`tells of a sending of unknown outcome before the next message ${isOpen ? 'arrives' : 'is kept'}`, async ($, on) => {
    const it = await world($, on)
    it.put(MINE, { state: 'unsure', session: ME, target_id: CHAT, message_id: 'a', items: [{ at: START - HOUR, text: '不同意。' }], ended: START })
    if (isOpen) it.open()
    const answer = it.say()
    await it.clock.advance(SECOND)
    expect((await answer).context?.length).toBe(isOpen ? undefined : 1)
    await it.prompt()
    expect(it.notes()[0]).toContain('可能到了，也可能没到')
    expect(it.json()?.items.map((item: any) => item.text)).toEqual(isOpen ? undefined : [TEXT])
  })
}

for (const [why, more, reply] of [
  ['the user stopped it', {}, no('cancelled')],
  ['the user refused it', {}, { deny: 'The user does not want this.' }],
  ['access was denied', {}, no('access_denied')],
  ['the chat is unknown', {}, no('target_unavailable')],
  ['its outcome is unknown', {}, no('delivery_unconfirmed', 'unknown')],
  ['it went to the terminal', { transport: 'terminal' }, no()],
  ['it went to another app', { app: 'opencode' }, no()],
  ['a subagent sent it', { agentId: 'a1' }, no()],
] as [string, any, any][]) {
  test(`leaves the answer alone when ${why}`, async ($, on) => {
    const it = await world($, on)
    it.script.push(reply)
    const answer = await it.say(TEXT, more)
    expect(answer.text).toBe(reply.text ?? reply.deny)
    if (reply.deny) expect(answer.isError).toBe(true)
    expect(answer.context).toBe(undefined)
    it.open()
    await it.clock.advance(40 * SECOND)
    await it.pass(HOUR)
    expect(it.sends.length).toBe(1)
    expect([...it.disk.keys()]).toEqual([HOST])
  })
}

test('does nothing outside the desktop app', async ($, on) => {
  const it = await world($, on, { entrypoint: 'cli' })
  expect((await it.say()).context).toBe(undefined)
  it.put(THEIRS, { state: 'waiting', session: OTHER, target_id: CHAT, message_id: 'a', items: [{ at: START, text: TEXT }], host: 1, tries: 0, next: START })
  it.open()
  await it.clock.advance(MINUTE)
  await it.pass(HOUR)
  expect(it.sends.length).toBe(1)
})

test('reports the failure when the message cannot be kept', async ($, on) => {
  const it = await world($, on)
  it.isBroken = true
  const answer = it.say()
  await it.clock.advance(3 * SECOND)
  expect((await answer).context[0]).toContain('没有存下')
})

test('stops when Codex refuses for good, and says why', async ($, on) => {
  const it = await world($, on)
  await it.say()
  it.open()
  it.script.push(...Array(9).fill(0).map(() => no('target_unavailable')))
  await it.pass(5 * MINUTE, 10 * SECOND)
  await it.pass(HOUR)
  expect(it.sends.length).toBe(6)
  await it.prompt()
  expect(it.disk.has(MINE)).toBe(false)
  expect(it.notes()[0]).toContain('target_unavailable')
  expect(it.notices.length).toBe(1)
})

test('stops after a week and says so', async ($, on) => {
  const it = await world($, on)
  await it.say()
  await it.pass(7 * DAY - HOUR, 3 * HOUR)
  expect(it.disk.has(MINE)).toBe(true)
  await it.pass(2 * HOUR)
  const count = it.sends.length
  await it.prompt()
  expect(it.disk.has(MINE)).toBe(false)
  expect(it.notes()[0]).toContain('等了 7 天')
  it.open()
  await it.clock.advance(MINUTE)
  expect(it.sends.length).toBe(count)
})

test('deleting the file calls it off', async ($, on) => {
  const it = await world($, on)
  await it.say()
  it.disk.delete(MINE)
  it.open()
  await it.clock.advance(MINUTE)
  expect(it.sends.length).toBe(1)
  expect(it.notes()).toEqual([])
})

const waiting = (more = {}) => ({ state: 'waiting', session: OTHER, target_id: CHAT, message_id: 'aaaaaaaa-0000-4000-8000-000000000000', items: [{ at: START, text: TEXT }], host: START - DAY, tries: 0, next: START + 15 * SECOND, ...more })

test('steps in for a conversation that is not running, and leaves the telling to it', async ($, on) => {
  const it = await world($, on)
  it.put(THEIRS, waiting({ next: START + HOUR }))
  it.open()
  await it.clock.advance(32 * SECOND)
  expect(it.received).toEqual([])
  await it.clock.advance(4 * SECOND)
  expect(it.received.length).toBe(1)
  expect(it.received[0].message).toContain(`要回复时请发给原来的对话 ${OTHER}，不要发给代发的对话。`)
  expect(it.received[0].message.endsWith(`\n\n${TEXT}`)).toBe(true)
  await it.pass(DAY)
  expect(it.received.length).toBe(1)
  expect(it.json(THEIRS)).toMatchObject({ state: 'sent' })
  expect(it.notes()).toEqual([])
  await it.pass(30 * DAY, DAY)
  expect(it.disk.has(THEIRS)).toBe(false)
})

for (const [state, reply, more, said] of [
  ['unsure', { isSent: true, answer: no('delivery_unconfirmed', 'unknown') }, {}, '不确定到了没有'],
  ['refused', no('target_unavailable'), { host: START, tries: 4, refusals: 4 }, '没能补发成功'],
  ['expired', undefined, { items: [{ at: START - 8 * DAY, text: TEXT }] }, '等了 7 天'],
] as [string, any, any, string][]) {
  test(`shows the user what became of it when the conversation that wrote it is not running: ${state}`, async ($, on) => {
    const it = await world($, on)
    it.put(HOST, {}, START)
    it.put(THEIRS, waiting({ next: START, ...more }))
    it.script.push(reply)
    await it.clock.advance(MINUTE)
    await it.pass(HOUR)
    expect(it.json(THEIRS).state).toBe(state)
    expect(it.notices.length).toBe(1)
    expect(it.notices[0]).toContain(said)
    expect(it.notices[0]).toContain('原来的 Claude 对话')
    expect(it.notes()).toEqual([])
  })
}

test('a conversation without the bridge leaves the sending to others', async ($, on) => {
  const it = await world($, on, { hasTool: false })
  it.put(THEIRS, waiting())
  it.open()
  await it.clock.advance(MINUTE)
  await it.pass(HOUR)
  expect(it.sends).toEqual([])
  expect([...it.disk.keys()].sort()).toEqual([THEIRS, HOST].sort())
})

test('hears later what another conversation did for it', async ($, on) => {
  const it = await world($, on)
  it.put(MINE, waiting({ session: ME, state: 'sent', reason: 'submitted', ended: START + HOUR }))
  await it.clock.advance(4 * SECOND)
  await it.prompt()
  expect(it.disk.has(MINE)).toBe(false)
  expect(it.notes()[0]).toContain('已在 12 月 28 日 19:56 自动补发')
  expect(it.sends).toEqual([])
})

test('goes on under the same id with a sending it did not finish', async ($, on) => {
  const it = await world($, on)
  const record = waiting({ session: ME })
  it.put(MINE, record)
  it.put(MINE.replace(/json$/, 'sending'), `${ME} ${record.message_id}`, START - HOUR)
  it.open()
  await it.clock.advance(MINUTE)
  expect(it.received.map((e: any) => e.message_id)).toEqual([record.message_id])
  await it.prompt()
  expect([...it.disk.keys()]).toEqual([HOST])
})

test('does not repeat what another conversation may have sent halfway', async ($, on) => {
  const it = await world($, on)
  const record = waiting({ session: ME })
  it.put(MINE, record)
  it.put(MINE.replace(/json$/, 'sending'), `${OTHER} ${record.message_id}`)
  it.open()
  await it.pass(4 * MINUTE, 10 * SECOND)
  expect(it.disk.has(MINE)).toBe(true)
  await it.pass(2 * MINUTE, 10 * SECOND)
  expect(it.sends).toEqual([])
  await it.prompt()
  expect(it.notes()[0]).toContain('可能到了，也可能没到')
  expect([...it.disk.keys()]).toEqual([HOST])
})

test('a claim left behind by an earlier sending only delays the next', async ($, on) => {
  const it = await world($, on)
  it.put(MINE, waiting({ session: ME }))
  it.put(MINE.replace(/json$/, 'sending'), `${OTHER} bbbbbbbb-0000-4000-8000-000000000000`)
  it.open()
  await it.pass(6 * MINUTE, 10 * SECOND)
  expect(it.received.length).toBe(1)
  it.put(THEIRS.replace(/json$/, 'sending'), `${OTHER} cccccccc-0000-4000-8000-000000000000`)
  await it.pass(6 * MINUTE, 10 * SECOND)
  await it.prompt()
  expect([...it.disk.keys()]).toEqual([HOST])
})

test('a damaged file gives way to the next message', async ($, on) => {
  const it = await world($, on)
  it.put(MINE, '')
  const answer = it.say()
  await it.clock.advance(2 * SECOND)
  expect((await answer).context.length).toBe(1)
  expect(it.json().items.length).toBe(1)
  expect([...it.disk.keys()].some(x => x.endsWith('.damaged'))).toBe(true)
  it.open()
  await it.clock.advance(MINUTE)
  expect(it.received.length).toBe(1)
})

test('leaves out what the bridge would find too long, the oldest first', async ($, on) => {
  const it = await world($, on)
  const long = (letter: string) => letter.repeat(15_000) // 45,000 bytes
  await it.say(long('甲'))
  await it.say(long('乙'))
  await it.say('最后的结论')
  it.open()
  await it.clock.advance(MINUTE)
  const [{ message }] = it.received
  expect(message).toContain('更早的 1 条太长，没有放进来')
  expect(message).toContain('下面 2 条')
  expect(message.includes('甲'.repeat(9))).toBe(false)
  expect(message.endsWith('最后的结论')).toBe(true)
  await it.prompt()
  expect(it.notes()[0]).toContain('最早的 1 段')
  expect(it.notices[0]).toContain('没有发出')
})

test('sends a message as long as the bridge allows without the heading', async ($, on) => {
  const it = await world($, on)
  const text = 'a'.repeat(65_536)
  await it.say(text)
  it.open()
  await it.clock.advance(MINUTE)
  expect(it.received[0].message === text).toBe(true)
})

for (const seconds of [2, 7, 26]) {
  test(`a manual repeat during or after automatic delivery is blocked (${seconds}s)`, async ($, on) => {
    const it = await world($, on)
    await it.say()
    it.open()
    const held = slow(it)
    await it.clock.advance(18 * SECOND)
    if (seconds > 20) held.end({ isSent: true, answer: yes() })
    await it.clock.advance(seconds * SECOND)
    const manual = it.say()
    if (seconds === 2) held.end({ isSent: true, answer: yes() })
    await it.clock.advance(6 * SECOND)
    expect((await manual).deny ?? (await manual).text).toContain('不用再发')
    if (seconds === 7) held.end({ isSent: true, answer: yes() })
    await it.clock.advance(MINUTE)
    await it.prompt()
    expect(it.received.length).toBe(1)
    expect(it.notes()[0]).toContain('自动补发到原来的')
  })
}

test('a missing acknowledgement survives idle time and a dropped prompt', async ($, on) => {
  const it = await world($, on)
  await it.say()
  it.open()
  it.script.push(no('delivery_unconfirmed', 'unknown'))
  await it.clock.advance(MINUTE)
  expect(it.json().state).toBe('unsure')
  it.drop = true
  await it.prompt()
  expect(it.disk.has(MINE)).toBe(true)
  it.drop = false
  await it.prompt()
  expect(it.notes()[0]).toContain('可能到了，也可能没到')
  expect(it.notes()[0]).toContain('先恢复')
  expect(it.notes()[0]).toContain(CHAT)
  expect(it.disk.has(MINE)).toBe(false)
})

test('a later manual send with an unknown result pauses the old message', async ($, on) => {
  const it = await world($, on)
  await it.say('旧结论')
  it.open()
  it.script.push({ isSent: true, answer: no('delivery_unconfirmed', 'unknown') })
  const answer = await it.say()
  expect(answer.context[0]).toContain('不再单独补发')
  await it.pass(HOUR)
  expect(it.received.map((e: any) => e.message)).toEqual([TEXT])
  await it.prompt()
  expect(it.notes()[0]).toContain('可能到了，也可能没到')
})

test('a second refusal cannot prove the first unanswered attempt did not arrive', async ($, on) => {
  const it = await world($, on)
  await it.say()
  it.open()
  it.script.push({ result: {}, isError: true, text: 'connection lost' }, no())
  await it.clock.advance(MINUTE)
  await it.pass(HOUR)
  expect(it.json().state).toBe('unsure')
  expect(it.sends.length).toBe(3)
  expect(it.sends[1].message_id).toBe(it.sends[2].message_id)
})

test('a late new message never revives a batch left in flight by another sender', async ($, on) => {
  const it = await world($, on)
  const batch = waiting({ session: ME })
  it.put(MINE, batch)
  it.put(MINE.replace(/json$/, 'sending'), `${OTHER} ${batch.message_id}`, START - 4 * MINUTE)
  const second = it.say('新结论')
  await it.clock.advance(7 * SECOND)
  expect((await second).deny ?? (await second).text).toContain('已经存下')
  it.open()
  await it.pass(4 * MINUTE, 10 * SECOND)
  expect(it.received.length).toBe(1)
  expect(it.received[0].message.endsWith('新结论')).toBe(true)
  expect(it.received[0].message.includes(TEXT)).toBe(false)
  await it.prompt()
  expect(it.notes()[0]).toContain('可能到了，也可能没到')
})

test('ordinary waits reset consecutive refusals even after many offline attempts', async ($, on) => {
  const it = await world($, on)
  it.put(MINE, waiting({ session: ME, next: START, tries: 22, refusals: 3 }))
  it.script.push(no('protocol_incompatible'), no('caller_unverified'), no('target_unverified'), no('protocol_incompatible'))
  await it.pass(110 * MINUTE, 5 * MINUTE)
  expect(it.json().state).toBe('waiting')
  expect(it.json().refusals).toBe(1)
  it.open()
  await it.clock.advance(25 * SECOND)
  expect(it.received.length).toBe(1)
})

test('a failed host stat does not turn a half hour wait into a retry loop', async ($, on) => {
  const it = await world($, on)
  it.put(MINE, waiting({ session: ME, next: START + 30 * MINUTE, tries: 22 }))
  it.statFails = 1
  await it.clock.advance(50 * SECOND)
  expect(it.sends).toEqual([])
  await it.pass(HOUR)
  expect(it.sends.length).toBe(2)
})

test('after a month offline a waiting message expires with a notice', async ($, on) => {
  const it = await world($, on)
  const old = START - 40 * DAY
  it.put(MINE, waiting({ session: ME, items: [{ at: old, text: TEXT }] }), old)
  it.put(OUTBOX + '\\other.json', 'unrelated', old)
  it.open()
  await it.clock.advance(9 * SECOND)
  expect(it.json().state).toBe('expired')
  expect(it.received.length).toBe(0)
  expect(it.notices.length).toBe(1)
  expect(it.disk.has(OUTBOX + '\\other.json')).toBe(true)
  await it.prompt()
  expect(it.notes()[0]).toContain('等了 7 天')
})

test('a newer message does not extend the seven day limit for earlier text', async ($, on) => {
  const it = await world($, on)
  it.put(MINE, waiting({ session: ME, items: [{ at: START - 8 * DAY, text: '旧结论' }, { at: START, text: TEXT }] }))
  it.open()
  await it.clock.advance(MINUTE)
  expect(it.received.length).toBe(1)
  expect(it.received[0].message.includes('旧结论')).toBe(false)
  await it.prompt()
  expect(it.notes().length).toBe(2)
  expect(it.notes()[0]).toContain('等了 7 天')
})

test('damaged data is preserved with a warning and no send', async ($, on) => {
  const it = await world($, on)
  it.put(MINE, '{"items":', START - HOUR)
  it.open()
  await it.clock.advance(20 * SECOND)
  const copy = [...it.disk].find(([name]) => name.endsWith('.damaged'))
  expect(copy?.[1].text).toBe('{"items":')
  expect(it.notices.length).toBe(1)
  expect(it.sends.length).toBe(0)
})

test('a single oversized message is never promised for later', async ($, on) => {
  const it = await world($, on)
  const answer = await it.say('汉'.repeat(22000))
  expect(answer.context[0]).toContain('缩短')
  expect(it.disk.has(MINE)).toBe(false)
})

test('a refusal to send is final and is not tried in a different conversation', async ($, on) => {
  const it = await world($, on)
  await it.say()
  it.open()
  it.script.push(no('access_denied'))
  await it.clock.advance(MINUTE)
  expect(it.json().state).toBe('refused')
  expect(it.sends.length).toBe(2)
})

test('an explicit tool denial after the initial approval stops the automatic call', async ($, on) => {
  const it = await world($, on)
  await it.say()
  it.allow = false
  it.open()
  await it.clock.advance(MINUTE)
  expect(it.sends.length).toBe(1)
  expect(it.json().state).toBe('refused')
  expect(it.json().reason).toBe('denied')
})
