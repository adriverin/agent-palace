// A scripted agent that speaks ACP over standard input and output, as real ones do.
// Its messages have the shape that OpenCode 2.6.7 sends. Conversations are kept in $STORE.
import fs from 'node:fs';
import readline from 'node:readline';
import { spawn } from 'node:child_process';

const { STORE = '', LACKS = '', LOGIN = '' } = process.env;
type Update = Record<string, unknown>;
const saved = (): Record<string, { cwd: string; updates: Update[] }> => (fs.existsSync(STORE) ? JSON.parse(fs.readFileSync(STORE, 'utf8')) : {});
const keep = (id: string, u: Update) => { const all = saved(); all[id]!.updates.push(u); fs.writeFileSync(STORE, JSON.stringify(all)); };
const write = (m: object) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...m })}\n`);
const update = (sessionId: string, u: Update) => { keep(sessionId, u); write({ method: 'session/update', params: { sessionId, update: u } }); };
const say = (id: string, messageId: string, ...parts: string[]) => { for (const text of parts) update(id, { sessionUpdate: 'agent_message_chunk', messageId, content: { type: 'text', text } }); };

let signedIn = !LOGIN, asked = 0, n = process.pid * 1000;
const waiting = new Map<number, (r: any) => void>();
let cancel: (() => void) | null = null;
const ask = (sessionId: string, toolCall: object, options: object[]) => {
  const id = asked++; // the first id is 0, as in OpenCode
  write({ id, method: 'session/request_permission', params: { sessionId, toolCall, options } });
  return new Promise<any>((r) => waiting.set(id, r)).then((r) => r.outcome);
};
const options = [{ optionId: 'once', kind: 'allow_once', name: 'Allow once' }, { optionId: 'always', kind: 'allow_always', name: 'Always allow' }, { optionId: 'reject', kind: 'reject_once', name: 'Reject' }];
const configOptions = [{ id: 'm', category: 'model', type: 'select', currentValue: 'local/small', options: [{ value: 'local/small', name: 'Small' }, { value: 'local/big', name: 'Big' }] }, { id: 't', category: 'thought_level', type: 'select', currentValue: 'low', options: [{ value: 'low', name: 'Low' }, { value: 'high', name: 'High' }] }];
const chosen: Record<string, string> = {};

async function turn(id: string, text: string, images: object[] = []): Promise<{ stopReason?: string; error?: object }> {
  ++n;
  for (const content of [{ type: 'text', text }, ...images]) keep(id, { sessionUpdate: 'user_message_chunk', messageId: `u${n}`, content });
  const cwd = saved()[id]!.cwd, [word, ...rest] = text.split(' '), arg = rest.join(' '), toolCallId = `call_${Date.now()}_${n}`;
  if (word === 'run' || word === 'edit') {
    const kind = word === 'run' ? 'execute' : 'edit', file = `${cwd}/${arg}`;
    update(id, { sessionUpdate: 'tool_call', toolCallId, name: word, title: word, kind, status: 'pending', locations: [], rawInput: {} });
    const rawInput = word === 'run' ? { command: arg, cwd } : { path: arg };
    const content = word === 'run' ? undefined : [{ type: 'diff', path: file, oldText: 'one\ntwo\nthree\n', newText: 'one\n2\nthree\n' }];
    update(id, { sessionUpdate: 'tool_call_update', toolCallId, status: 'in_progress', rawInput, locations: [{ path: word === 'run' ? cwd : file }] });
    const chosen = await Promise.race([ask(id, { toolCallId, title: arg, kind, status: 'pending', rawInput, locations: [{ path: word === 'run' ? cwd : file }], ...(content ? { content } : {}) }, options), new Promise<null>((r) => (cancel = () => r(null)))]);
    if (!chosen || chosen.outcome === 'cancelled') return { stopReason: 'cancelled' };
    if (chosen.optionId === 'reject') {
      update(id, { sessionUpdate: 'tool_call_update', toolCallId, status: 'failed', content: [{ type: 'content', content: { type: 'text', text: 'The user declined this tool call' } }] });
      return { stopReason: 'cancelled' };
    }
    update(id, { sessionUpdate: 'tool_call_update', toolCallId, status: 'completed', content: [{ type: 'content', content: { type: 'text', text: `did it (${chosen.optionId})` } }, ...(content ?? [])] });
    say(id, `a${n}`, 'do', 'ne');
    return { stopReason: 'end_turn' };
  }
  if (word === 'look') {
    update(id, { sessionUpdate: 'tool_call', toolCallId, title: 'screenshot', kind: 'other', status: 'completed', content: [{ type: 'content', content: { type: 'text', text: 'Here:' } }, { type: 'content', content: { type: 'image', mimeType: 'image/png', data: arg } }] });
    return { stopReason: 'end_turn' };
  }
  if (word === 'hang' || word === 'deaf') {
    update(id, { sessionUpdate: 'tool_call', toolCallId, title: 'sleep', kind: 'execute', status: 'in_progress', rawInput: { command: 'sleep 100' } });
    // A command that would outlive the agent if nobody ended it.
    if (arg) fs.writeFileSync(arg, String(spawn('sleep', ['100']).pid));
    return new Promise((r) => (cancel = word === 'deaf' ? () => {} : () => r({ stopReason: 'cancelled' })));
  }
  if (word === 'plan') update(id, { sessionUpdate: 'plan', entries: rest.map((content, i) => ({ content, priority: 'high', status: ['completed', 'in_progress', 'pending'][i] })) });
  if (word === 'die') { process.stderr.write('some noise\nout of memory\n'); process.exit(3); }
  if (word === 'fail') return { error: { code: -32603, message: 'Internal error', data: { message: 'The model is overloaded.' } } };
  if (word === 'stop') return { stopReason: arg };
  update(id, { sessionUpdate: 'agent_thought_chunk', messageId: `t${n}`, content: { type: 'text', text: 'hm' } });
  say(id, `a${n}`, 'You said: ', text);
  return { stopReason: 'end_turn' };
}

/** Real agents tell this once a session is open, some already while it opens. */
const offer = (sessionId: string) => write({ method: 'session/update', params: { sessionId, update: { sessionUpdate: 'available_commands_update', availableCommands: [{ name: 'init', description: 'Write AGENTS.md' }, { name: 'web', description: 'Search', input: { hint: 'query' } }] } } });
const place = (p: any) => { if (!Array.isArray(p.mcpServers) || !p.cwd) throw { code: -32602, message: 'Invalid params' }; };
const methods: Record<string, (p: any) => unknown> = {
  initialize: (p) => ({
    protocolVersion: LACKS === 'version' ? 99 : p.protocolVersion, agentInfo: { name: 'scripted', version: '1.2.3' }, authMethods: [{ id: 'old-login', description: "Run 'scripted login' first." }],
    agentCapabilities: { promptCapabilities: { image: LACKS !== 'images' }, loadSession: LACKS !== 'load', sessionCapabilities: LACKS === 'load' ? {} : { list: {}, close: {}, fork: {} } },
  }),
  authenticate: (p) => { if (LOGIN !== p.methodId) throw { code: -32000, message: 'Authentication required' }; signedIn = true; return {}; },
  'session/new': (p) => { place(p); const id = `s${process.pid}`; if (p.mcpServers.length) fs.writeFileSync(`${STORE}.tools`, JSON.stringify(p.mcpServers)); fs.writeFileSync(STORE, JSON.stringify({ ...saved(), [id]: { cwd: p.cwd, updates: [] } })); return { sessionId: id, configOptions }; },
  'session/fork': (p) => { place(p); const id = `f${process.pid}`, all = saved(); fs.writeFileSync(STORE, JSON.stringify({ ...all, [id]: { cwd: p.cwd, updates: all[p.sessionId]!.updates } })); return { sessionId: id, configOptions }; },
  'session/load': (p) => { place(p); const s = saved()[p.sessionId]; if (!s) throw { code: -32002, message: 'Resource not found' }; offer(p.sessionId); for (const u of s.updates) write({ method: 'session/update', params: { sessionId: p.sessionId, update: u } }); return { configOptions }; },
  'session/list': (p) => { const all = Object.entries(saved()), at = Number(p.cursor ?? 0); return { sessions: all.slice(at, at + 1).map(([sessionId, s]) => ({ sessionId, cwd: s.cwd, title: `About ${sessionId}`, updatedAt: new Date(2026, 0, at + 1).toISOString() })), ...(at + 1 < all.length ? { nextCursor: String(at + 1) } : {}) }; },
  'session/set_config_option': (p) => ((chosen[p.configId] = p.value), { configOptions: configOptions.map((o) => ({ ...o, currentValue: chosen[o.id] ?? o.currentValue })) }),
  'session/close': () => ({}),
};

if (LACKS === 'protocol') console.log('Welcome! What shall we build?');
else readline.createInterface({ input: process.stdin }).on('line', async (line) => {
  const m = JSON.parse(line);
  if (!m.method) { waiting.get(m.id)?.(m.result); return void waiting.delete(m.id); }
  if (m.method === 'session/cancel') return cancel?.();
  try {
    if (m.method.startsWith('session/') && !signedIn) throw { code: -32000, message: 'Authentication required' };
    const r: any = m.method === 'session/prompt' ? await turn(m.params.sessionId, m.params.prompt.filter((b: any) => b.type === 'text').map((b: any) => b.text).join('\n\n'), m.params.prompt.filter((b: any) => b.type === 'image')) : (methods[m.method] ?? (() => { throw { code: -32601, message: 'Method not found' }; }))(m.params);
    write(r.error ? { id: m.id, error: r.error } : { id: m.id, result: r });
    if (m.method === 'session/new') offer(r.sessionId);
  } catch (e) {
    write({ id: m.id, error: e });
  }
}).on('close', () => LACKS === 'eof' ? setInterval(() => {}, 1000) : process.exit());
