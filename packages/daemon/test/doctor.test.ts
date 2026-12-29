import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { notShown } from '@acc/core';
import { setUp } from '../src/config.ts';
import { codexIn, examine, isConnected, missing, notesIn, programsIn, report, socketsInLsof, socketsInSs, strangers, thisComputer, type Computer, type Program } from '../src/doctor.ts';

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'acc-doctor-')));
after(() => fs.rmSync(root, { recursive: true, force: true }));
let n = 0;
/** A user with these Claude accounts, and a folder for the app. */
function someone(...accounts: string[]) {
  const user = path.join(root, `user${++n}`), home = path.join(user, 'app');
  fs.mkdirSync(user);
  const account = (d: string) => {
    fs.mkdirSync(path.join(user, d, 'sessions'), { recursive: true });
    fs.writeFileSync(path.join(user, d === '.claude' ? '.claude.json' : `${d}/.claude.json`), '{}');
  };
  for (const d of accounts) account(d);
  const file = path.join(home, 'config.json'), saved = () => JSON.parse(fs.readFileSync(file, 'utf8')), save = (c: object) => fs.writeFileSync(file, JSON.stringify(c));
  return { user, home, account, saved, save };
}

// --- what runs ---

const uid = 501, mb = '/Users/ada/.local/bin/claude';
const ps = `
  501  100    50 06-11:59:27 ttys031  claude
  501  101     1 05-08:02:35 ??       ${mb} daemon run --json-path /x
  501  102   101 06-00:26:37 ttys034  claude bg-spare --bg-spare /tmp/a.sock
  501  103   101    01:02:03 ?        claude bg-spare --bg-spare /tmp/b.sock
  501  104    60       00:03 ttys001  claude
  501  105    60       10:03 pts/3    claude --resume secret-prompt
  502  106    60       10:03 pts/4    claude
  501  200     1 25-18:48:11 ??       /c/bin/codex app-server daemon pid-update-loop
  501  201   200 06-09:58:50 ??       /c/bin/codex app-server --listen unix:// --managed-daemon
  501  202   201    12:37:34 ??       /c/bin/codex-code-mode-host
  501  203   201    12:37:34 ??       /c/bin/codex exec something
  501  204    70 13-15:11:59 ttys021  /c/bin/codex
  501  205    70    11:00:00 ttys022  /c/bin/codex --no-daemon
  501  206    71    11:00:00 ??       /e/codex app-server --analytics
  501  207    70    11:00:00 ttys023  node /c/bin/codex --no-daemon
  501  208    70    11:00:00 ttys023  /c/bin/codex login
  501  300    80       20:00 ttys040  node --no-warnings /opt/bin/gemini
  501  301   300       20:00 ttys040  node --no-warnings /opt/bin/gemini
  501  302    43       20:00 ttys030  node /opt/bin/gemini --acp
  501  303    81       20:00 ttys041  cursor-agent
`;
const programs = programsIn(ps, uid);

test('the list of programs is read as macOS and Linux print it', () => {
  const p = programs.find((x) => x.pid === 100)!;
  assert.deepEqual(p, { pid: 100, parent: 50, seconds: 6 * 86_400 + 11 * 3600 + 59 * 60 + 27, tty: 'ttys031', args: ['claude'] });
  assert.deepEqual([101, 103, 105].map((pid) => programs.find((x) => x.pid === pid)!.tty), ['', '', 'pts/3']);
  assert.equal(programs.some((x) => x.pid === 106), false, 'of another user');
});

test('sessions that Claude leaves out of its list are told apart', () => {
  const parked = { pid: 100, sessionId: 'a', kind: 'interactive', parkedJobId: 'j1' };
  const why = (notes: object[], listed: object[]) => missing(notes as never, listed as never, programs).map((m) => [m.note.pid, m.why]);
  assert.deepEqual(why([parked, { pid: 102, kind: 'bg', jobId: 'j1' }], [{ pid: 102, id: 'j1' }]), [[100, 'parked']], 'its job is shown');
  assert.deepEqual(why([parked], []), [[100, 'left']], 'its job has ended');
  assert.deepEqual(why([{ pid: 105 }, { pid: 104 }, { pid: 103, kind: 'bg' }, { pid: 999 }, { pid: 204 }], []), [[105, 'unknown']], 'not one that began just now, one kept ready, one that ended, or another program with its number');
  assert.deepEqual(why([{ pid: 105 }], [{ pid: 105 }]), []);
  assert.deepEqual(strangers(programs, new Set([100])).map((p) => p.pid), [105]);
});

test('notes of sessions are read, and what is being written is skipped', () => {
  const u = someone('.claude'), dir = path.join(u.user, '.claude');
  for (const [f, text] of [['1.json', '{"pid":1,"parkedJobId":"x"}'], ['2.json', '{"pi'], ['3.json', 'null'], ['1.abc.key', '{"pid":9}']]) fs.writeFileSync(path.join(dir, 'sessions', f!), text!);
  assert.deepEqual([notesIn(dir), notesIn(path.join(u.user, 'none'))], [[{ pid: 1, parkedJobId: 'x' }], []]);
});

const lsof = 'p201\nf7\nd0xe1\nn->0xd7\nf51\nd0x63\nn/private/tmp/x.sock\np204\nf17\nd0x2d\nn->0xfd\nf23\nd0x96\nn->0x63\np205\nf7\nd0xc2\nn->0xcb\n';
const ss = 'u_str ESTAB 0 0 /tmp/x.sock 63 * 96 users:(("codex",pid=201,fd=51))\nu_str ESTAB 0 0 * 96 * 63 users:(("codex",pid=204,fd=23),("codex",pid=209,fd=23))\nu_str LISTEN 0 128 /tmp/x.sock 11 * 0 users:(("codex",pid=201,fd=12))\nu_str ESTAB 0 0 * 5 * 6 users:(("codex",pid=205,fd=7))\n';
test('which Codex processes use the shared server, by their sockets', () => {
  const { servers, clients } = codexIn(programs);
  assert.deepEqual([servers.map((p) => p.pid), clients.map((p) => p.pid)], [[200, 201], [204, 205, 206]]);
  for (const s of [socketsInLsof(lsof), socketsInSs(ss)]) assert.deepEqual([204, 205, 206].map((pid) => isConnected(pid, [200, 201], s)), [true, false, false]);
});

// --- all together ---

function computer(u: ReturnType<typeof someone>, o: Partial<Computer> = {}): Computer {
  return {
    user: u.user, home: u.home, node: '24.0.0', env: {},
    said: async (c, a) => (a[0] === '--version' ? `${c} 2.1.358` : a[0] === 'auth' ? '{ "loggedIn": true }' : ''),
    programs: async () => [], agents: async () => [], codexServer: async () => ({ open: 2 }), sockets: async () => new Map(), folderOf: async () => path.join(u.user, 'work'), port: async () => 'free', ...o,
  };
}
const problems = async (c: Computer) => (await examine(c)).flatMap((p) => p.findings).flatMap((f) => (f.is === 'problem' ? [`${f.says} >> ${f.todo}`] : []));
const every = (u: { user: string }) => fs.readdirSync(u.user, { recursive: true }).map((f) => [f, fs.statSync(path.join(u.user, String(f))).mtimeMs]);

test('a computer in order has no problems, and doctor writes nothing, also before the first start', async () => {
  const u = someone('.claude', '.claude-work'), before = every(u);
  assert.deepEqual(await problems(computer(u)), []);
  setUp(u.home, u.user);
  const later = every(u), text = report(await examine(computer(u)));
  assert.notDeepEqual(later, before);
  assert.deepEqual(every(u), later);
  for (const t of ['Node 24.0.0', 'its port, 7420, is free', 'claude-work, in ~/.claude-work: signed in', 'The shared Codex server runs', '2 conversations open', 'No problems found', ...notShown.map((x) => x.what)]) assert.ok(text.toLowerCase().includes(t.toLowerCase()), `${t}\n${text}`);
});

test('each problem is named with what to do', async () => {
  const u = someone('.claude', '.claude-work', '.claude2');
  setUp(u.home, u.user);
  u.save({ ...u.saved(), claude: [...u.saved().claude, { id: 'gone', configDir: path.join(u.user, '.claude-gone') }] });
  fs.writeFileSync(path.join(u.user, '.claude/sessions/100.json'), JSON.stringify({ pid: 100, cwd: path.join(u.user, 'secret-free'), parkedJobId: 'j1', name: 'secret name' }));
  fs.writeFileSync(path.join(u.user, '.claude/sessions/102.json'), JSON.stringify({ pid: 102, kind: 'bg', jobId: 'j1' }));
  const asked: string[] = [];
  const c = computer(u, {
    said: async (cmd, a, env) => (a[0] === '--version' ? '1.2.3' : cmd === 'codex' ? null : `{ "loggedIn": ${!env?.CLAUDE_CONFIG_DIR?.endsWith('-work')} }`),
    programs: async () => programs, port: async () => 'other', sockets: async () => socketsInLsof(lsof),
    agents: async (dir) => (asked.push(dir ?? ''), dir?.endsWith('claude2') ? [{ sessionId: 's', cwd: '/x', pid: 999 }] : dir ? [] : [{ sessionId: 'b', cwd: '/x', pid: 102, id: 'j1' }]),
  });
  const all = await problems(c), one = (r: RegExp) => assert.equal(all.filter((p) => r.test(p)).length, 1, `${r}\n${all.join('\n')}`);
  one(/Another program uses port 7420.*>> .*"port" in ~\/app\/config\.json/);
  one(/claude-work.*not signed in.*>> .*CLAUDE_CONFIG_DIR=.*\.claude-work claude auth login/);
  one(/gone: its folder ~\/\.claude-gone is gone.*accounts remove gone/s);
  one(/~\/\.claude2 is not used by the app, so 1 session there is not shown.*accounts add ~\/\.claude2/);
  one(/Codex is not signed in.*codex login/);
  one(/A Claude process belongs to none of the accounts above:\n +process 105 in terminal pts\/3, folder ~\/work, for 10 minutes >> .*accounts add/);
  one(/Codex terminal does not use the shared server.*process 205.*codex resume/);
  one(/Codex process does not use the shared server.*process 206.*an editor/);
  one(/1 terminal of gemini cannot be shown.*agents add gemini/);
  one(/1 terminal of cursor-agent.*agents add cursor/);
  assert.equal(all.length, 10, all.join('\n'));
  assert.equal(asked.some((d) => d.endsWith('gone')), false, 'asking would create the account');
  const text = report(await examine(c));
  assert.match(text, /· A Claude terminal shows only Claude's own list.*process 100 in terminal ttys031, folder ~\/secret-free, for 6 days/);
  assert.match(text, /10 things to look at/);
  for (const secret of ['secret name', 'secret-prompt', 'something']) assert.equal(text.includes(secret), false, secret);
});

test('what is not installed, does not answer or cannot be read', async () => {
  const u = someone('.claude');
  setUp(u.home, u.user);
  const none = await problems(computer(u, { said: async () => null, codexServer: async () => { throw new Error('no'); } }));
  assert.deepEqual(none.map((p) => p.slice(0, 26)), ['`claude` is not installed, ', '`codex` is not installed, '].map((t) => t.slice(0, 26)));
  const down = await problems(computer(u, { codexServer: async () => { throw new Error('The Codex server is not running. Open `codex` once to start it.'); }, agents: async () => { throw new Error('boom\nmore'); }, programs: async () => programs.filter((p) => p.pid === 204) }));
  assert.equal(down.length, 3, down.join('\n'));
  assert.match(down.join('\n'), /The Codex server is not running\. >> Open `codex` once.*\n.*Claude does not list the sessions of claude: boom >>.*\n.*Codex terminal does not use/);
  const text = report(await examine(computer(u, { programs: async () => programs, sockets: async () => null })));
  assert.match(text, /3 Codex processes run\. This computer does not say/);
  fs.writeFileSync(path.join(u.home, 'config.json'), '{ "port": ');
  assert.match((await problems(computer(u))).join('\n'), /cannot read ~\/app\/config\.json.*Correct that file/);
  u.save({ port: 'x', codex: false, claude: [] });
  assert.match((await problems(computer(u))).join('\n'), /"x" is not a port/);
});

test('a port is free, or somebody else has it', async () => {
  const s = net.createServer((x) => void x.destroy()).listen(0, '127.0.0.1');
  await new Promise((r) => s.once('listening', r));
  const { port } = s.address() as net.AddressInfo, c = thisComputer(root);
  assert.equal(await c.port(port), 'other');
  await new Promise((r) => s.close(r));
  assert.equal(await c.port(port), 'free');
  assert.ok((await c.programs()).some((p) => p.pid === process.pid));
  assert.equal(fs.realpathSync(await c.folderOf(process.pid)), fs.realpathSync(process.cwd()));
});
