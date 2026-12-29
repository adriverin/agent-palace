import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, afterEach, test } from 'node:test';
import WebSocket from 'ws';
import { introduce, type Code } from '@acc/core/channel';
import { FakeAdapter } from '@acc/core/testing';
import { Client, Hub, serve, Store, type ServerOptions } from '../src/index.ts';
import { isFor, namesIn } from '../src/network.ts';

const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'acc-net-')));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
for (const [f, text] of [['index.html', '<html>'], ['app.js', '1'], ['app.css', ''], ['icon.svg', '<svg/>'], ['icon.png', 'x']] as const) fs.writeFileSync(path.join(dir, f), text);
const closing: (() => unknown)[] = [];
afterEach(async () => { for (const f of closing.splice(0).reverse()) await f(); });

const network = { port: 0, listen: '127.0.0.1', names: async () => ({ near: ['mac.local', '127.0.0.1'], tailscale: ['mac.tailnet.example', '100.101.102.103'] }) };
async function app(o: Partial<ServerOptions> = {}, file = ':memory:') {
  const store = new Store(file), hub = new Hub(store, [new FakeAdapter('fake')]);
  await hub.start();
  // Never on a real network: the tests must not be reachable from it.
  const server = await serve(hub, { port: 0, token: 'secret', web: dir, network, ...o });
  server.ready();
  const mac = await Client.connect({ port: server.port, token: 'secret' });
  const stop = async () => { mac.close(); await hub.stop(); await server.close(); };
  closing.push(stop);
  return { hub, server, mac, store, stop, at: `127.0.0.1:${server.port}` };
}
interface Device { ws: WebSocket; ended: Promise<number>; code: Code; raw: Buffer[]; next(ok: (m: any) => boolean): Promise<any>; call(method: string, params?: object): Promise<any>; /** Why it did not get in. */ refused?: number }
/** A device: what its page does. */
async function device(host: string, id: string, key: string, headers: { origin?: string } = {}): Promise<Device> {
  const ws = new WebSocket(`ws://${host}/ws`, { origin: headers.origin ?? `http://${host}` });
  closing.push(() => ws.terminate());
  const ended = new Promise<number>((r) => (ws.on('close', r), ws.on('error', () => r(-1)), ws.on('unexpected-response', (_, res) => r(res.statusCode!))));
  const code = await Promise.race([introduce(ws as unknown as globalThis.WebSocket, id, key), ended]);
  if (typeof code === 'number') return { ended, refused: code } as never as Device;
  const got: any[] = [], raw: Buffer[] = [];
  ws.onmessage = (m) => { raw.push(Buffer.from(m.data as ArrayBuffer)); got.push(JSON.parse(code.open(m.data as ArrayBuffer))); };
  const next = async (ok: (m: any) => boolean) => { for (let i = 0; i < 200; i++) { const m = got.find(ok); if (m) return m; await new Promise((r) => setTimeout(r, 5)); } throw new Error(`nothing: ${JSON.stringify(got).slice(0, 200)}`); };
  let n = 0;
  const call = async (method: string, params: object = {}) => { const mine = ++n; ws.send(code.seal(JSON.stringify({ id: mine, method, params }))); return next((m) => m.id === mine); };
  return { ws, ended, code, raw, next, call };
}
const parts = (link: string) => { const u = new URL(link), [id, key] = u.hash.slice('#pair='.length).split('.'); return { host: u.host, id: id!, key: key! }; };
async function paired(mac: Client, name = 'iPhone') {
  const { host, id, key } = parts((await mac.call('invite')).links[1]), d = await device(host, id, key);
  d.ws.send(d.code.seal(JSON.stringify({ name })));
  return { host, ...(await d.next((m) => m.key)) as { id: string; key: string } };
}

test('the network is closed until the user opens it, and only this Mac can', async () => {
  const { mac, hub, server } = await app();
  await assert.rejects(mac.call('invite'), /is off/);
  await assert.rejects(mac.call('network', {}), /true or false/);
  await mac.call('network', { on: true });
  assert.equal(hub.settings.network, true);
  const { links } = await mac.call('invite');
  assert.match(links[0], /^http:\/\/mac\.local:\d+\/#pair=[0-9a-f]{8}\.[0-9a-f]{32}$/);
  const { host } = parts(links[1]), get = (headers: http.OutgoingHttpHeaders, url = '/') => new Promise<number>((r) => http.get(`http://${host}${url}`, { headers }, (res) => (res.resume(), r(res.statusCode!))));
  assert.deepEqual([await get({}), await get({ host: `MAC.local:${server.network.port}` }), await get({ host: `evil.example:${server.network.port}` })], [200, 200, 403]);
  for (const url of ['/login', '/ask', '/token']) assert.equal(await get({}, url), 404, url);
  await mac.call('network', { on: false });
  await assert.rejects(fetch(`http://${host}/`));
  assert.equal(hub.settings.network, false);
});

test('Tailscale: its names lead here too, and only addresses that it calls its own', async () => {
  const { mac, server } = await app();
  await mac.call('network', { on: true });
  const { links, tailscale } = await mac.call('invite'), code = links[0].split('#')[1];
  assert.deepEqual(tailscale, ['mac.tailnet.example', '100.101.102.103'].map((n) => `http://${n}:${server.network.port}/#${code}`), 'one code, whichever way the phone takes');
  const { host } = parts(links[1]), as = await new Promise<number>((r) => http.get(`http://${host}/`, { headers: { host: `Mac.Tailnet.example:${server.network.port}` } }, (res) => (res.resume(), r(res.statusCode!))));
  assert.equal(as, 200);

  const names = { near: ['mac.local', '192.168.1.5'], tailscale: ['mac.tailnet.example', '100.101.102.103'] }, off = { ...names, tailscale: [] };
  assert.equal(isFor('mac.tailnet.example:7420', '100.101.102.103', names, 7420), true);
  assert.equal(isFor('100.101.102.103:7420', '::ffff:100.101.102.103', names, 7420), true);
  assert.equal(isFor('evil.example:7420', '100.101.102.103', names, 7420), false);
  assert.equal(isFor('mac.tailnet.example:80', '100.101.102.103', names, 7420), false);
  // The same kind of address, but from an internet provider: strangers are behind it.
  assert.equal(isFor('mac.local:7420', '100.70.1.2', names, 7420), false);
  assert.equal(isFor('mac.local:7420', '100.101.102.103', off, 7420), false);
  assert.equal(isFor('mac.local:7420', '192.168.1.5', off, 7420), true);
});

test('Tailscale: what it says about this Mac is read, whatever state it is in', () => {
  const status = (o: object = {}) => JSON.stringify({ BackendState: 'Running', Self: { DNSName: 'Mac.tailnet.example.', TailscaleIPs: ['100.101.102.103', 'fd7a:115c:a1e0::1234'] }, CurrentTailnet: { MagicDNSEnabled: true }, ...o });
  assert.deepEqual(namesIn(status()), ['mac.tailnet.example', '100.101.102.103']);
  assert.deepEqual(namesIn(status({ CurrentTailnet: { MagicDNSEnabled: false } })), ['100.101.102.103'], 'a name that nobody can look up is of no use');
  for (const none of [status({ BackendState: 'Stopped' }), status({ BackendState: 'NeedsLogin', Self: null }), status({ Self: { TailscaleIPs: null } }), '', 'The Tailscale GUI failed to start']) assert.deepEqual(namesIn(none), []);
});

test('the Mac stays awake just as long as the door is open', async () => {
  const told: string[] = [], { mac, stop } = await app({ network: { ...network, awake: () => (told.push('awake'), () => told.push('may sleep')) } });
  assert.deepEqual(told, []);
  await mac.call('network', { on: true });
  await mac.call('network', { on: true });
  assert.deepEqual(told, ['awake']);
  await mac.call('network', { on: false });
  assert.deepEqual(told, ['awake', 'may sleep']);
  await mac.call('network', { on: true });
  await stop();
  closing.pop();
  assert.deepEqual(told, ['awake', 'may sleep', 'awake', 'may sleep']);
});

test('a phone is let in by a code that works once, and everything it says and hears is sealed', async () => {
  const { mac, hub } = await app();
  await mac.call('network', { on: true });
  const { links } = await mac.call('invite'), { host, id, key } = parts(links[1]);
  const first = await device(host, id, key);
  first.ws.send(first.code.seal(JSON.stringify({ name: '  My   phone ' })));
  const own = await first.next((m) => m.key);
  assert.notEqual(own.key, key, 'the code was on a screen, its own key was not');
  assert.equal(await first.ended, 1000);
  assert.equal((await device(host, id, key)).refused, 4401, 'used up');
  assert.deepEqual([...hub.devices.values()].map((d) => d.name), ['My phone']);

  const phone = await device(host, own.id, own.key), session = await hub.launch('fake', { cwd: dir, prompt: 'run make deploy', name: 'Topsecret' });
  const { result } = await phone.call('snapshot');
  assert.equal(result.sessions[0].session.name, 'Topsecret');
  assert.ok(!JSON.stringify(result.devices).includes(own.key), 'nobody is told the keys');
  await phone.call('respond', { key: session, requestId: hub.sessions.get(session)!.requests[0]!.id, answer: { type: 'decision', decision: 'allow' } });
  await phone.next((m) => m.change?.type === 'session' && m.change.session.execution === 'idle');
  assert.ok(phone.raw.length > 2 && phone.raw.every((b) => !b.includes('Topsecret') && !b.includes('session')));
  for (const method of ['invite', 'network', 'remove_device', 'login_link']) assert.match((await phone.call(method, { on: true, id: own.id })).error.message, /Unknown method/, method);
});

test('without the right key nobody gets in, and nothing recorded can be used again', async () => {
  const { mac, hub } = await app();
  await mac.call('network', { on: true });
  const { host, id, key } = await paired(mac);
  const wrong = await device(host, id, '0'.repeat(64));
  wrong.ws.send(wrong.code.seal(JSON.stringify({ id: 1, method: 'snapshot' })));
  assert.equal(await wrong.ended, 4401);
  assert.equal(wrong.raw.length, 0, 'it was told nothing');
  assert.equal((await device(host, 'nobody', key)).refused, 4401);
  assert.equal((await device(host, id, key, { origin: 'http://evil.example' })).refused, 403);
  // What someone heard on the network, sent once more.
  const a = await device(host, id, key), heard = a.code.seal(JSON.stringify({ id: 1, method: 'snapshot' })) as Uint8Array;
  a.ws.send(heard);
  await a.next((m) => m.id === 1);
  const b = await device(host, id, key);
  b.ws.send(heard);
  assert.equal(await b.ended, 4401);
  // The key for this Mac opens nothing from outside.
  const c = new WebSocket(`ws://${host}/ws`, { headers: { authorization: 'Bearer secret' }, origin: `http://${host}` });
  c.on('error', () => {});
  const end = new Promise((r) => c.on('close', r));
  await new Promise((r) => c.on('open', r));
  c.send(JSON.stringify({ id: 1, method: 'snapshot' }));
  assert.equal(await end, 4401);
  assert.equal(hub.devices.size, 1);
});

test('a device is known after a restart, and out at once when it is removed or leaves', async () => {
  const file = path.join(dir, 'devices.db'), one = await app({}, file);
  await one.mac.call('network', { on: true });
  const { id, key } = await paired(one.mac), other = await paired(one.mac, 'iPad');
  await one.stop();
  closing.pop();
  const { hub, mac, server } = await app({}, file);
  for (let i = 0; i < 100 && !server.network.port; i++) await new Promise((r) => setTimeout(r, 5));
  const { host } = parts((await mac.call('invite')).links[1]), phone = await device(host, id, key), pad = await device(host, other.id, other.key);
  assert.equal((await phone.call('ping')).result, null);
  await pad.call('ping');
  await mac.call('remove_device', { id });
  assert.equal(await phone.ended, 4401);
  assert.equal((await device(host, id, key)).refused, 4401);
  pad.ws.send(pad.code.seal(JSON.stringify({ id: 9, method: 'leave' })));
  assert.equal(await pad.ended, 4401);
  assert.equal(hub.devices.size, 0);
});

test('the command line lists devices without their keys, and cuts one off when it is clear which', async () => {
  const { mac, hub, server } = await app(), home = fs.mkdtempSync(path.join(dir, 'home-'));
  fs.writeFileSync(path.join(home, 'token'), 'secret');
  fs.writeFileSync(path.join(home, 'daemon.json'), JSON.stringify({ port: server.port }));
  const acc = (...args: string[]) => new Promise<{ code: number | null; out: string; err: string }>((r) => {
    const p = spawn(process.execPath, [path.resolve(import.meta.dirname, '../src/cli.ts'), 'devices', ...args], { env: { ...process.env, ACC_HOME: home } });
    let out = '', err = '';
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => (err += d));
    p.on('close', (code) => r({ code, out, err }));
  });
  assert.equal((await acc()).out, 'No device may connect.\n');
  await mac.call('network', { on: true });
  const one = await paired(mac), two = await paired(mac), pad = await paired(mac, 'Work iPad\x1b[2J'), phone = await device(one.host, one.id, one.key);
  await phone.call('ping');
  const { out, code } = await acc();
  assert.equal(code, 0);
  assert.deepEqual(out.trim().split('\n').map((l) => l.replace(/\d{4}-\d\d-\d\d \d\d:\d\d/, 'DAY').replace(/\d+s ago/, 'AGO').split(/ {2,}/)), [[one.id, 'iPhone'], [two.id, 'iPhone'], [pad.id, 'Work iPad[2J']].map((l) => [...l, 'paired DAY', 'last connected AGO']));
  for (const secret of [one.key, two.key, pad.key, 'secret', '\x1b']) assert.ok(!out.includes(secret));

  const both = await acc('remove', 'iphone');
  assert.deepEqual([both.code, hub.devices.size], [1, 3], 'two have this name');
  assert.ok(both.out.includes(one.id) && both.out.includes(two.id) && !both.out.includes(pad.id));
  assert.match(both.err, /2 devices are called "iphone", so none was removed/);
  for (const wrong of ['iPho', one.id.slice(0, 8), 'nobody']) assert.match((await acc('remove', wrong)).err, /No device has the name or id/, wrong);
  assert.equal((await acc('remove')).code, 1);
  assert.equal(hub.devices.size, 3);
  assert.equal(phone.ws.readyState, WebSocket.OPEN);

  assert.match((await acc('remove', one.id)).out, /^Removed iPhone/);
  assert.equal(await phone.ended, 4401, 'also the connection that was open');
  assert.equal((await device(one.host, one.id, one.key)).refused, 4401);
  await acc('remove', 'work', 'ipad[2j');
  assert.deepEqual([...hub.devices.keys()], [two.id]);
  await mac.call('network', { on: false });
  assert.match((await acc()).out, /Access from the network is off/);
});

test('a browser on another computer comes in through a port that SSH forwards, if the number is the same', async () => {
  const { mac, server, at } = await app();
  // What `ssh -L` does: it passes on bytes, and the app sees a connection from this computer.
  const forward = net.createServer((s) => { const on = net.connect(server.port, '127.0.0.1'); s.on('error', () => {}).pipe(on.on('error', () => {})).pipe(s); });
  await new Promise<void>((r) => forward.listen(0, '127.0.0.1', r));
  closing.push(() => new Promise((r) => forward.close(r)));
  const { port } = forward.address() as net.AddressInfo;
  /** `shown`: what stands in the address bar there. */
  const post = (shown: string, code: string) => new Promise<{ status: number; text: string }>((r) => {
    const q = http.request({ port, host: '127.0.0.1', path: '/login', method: 'POST', agent: false, headers: { host: shown, origin: `http://${shown}` } }, (res) => { let text = ''; res.on('data', (d) => (text += d)).on('end', () => r({ status: res.statusCode!, text })); });
    q.end(JSON.stringify({ code }));
  });
  const code = (await mac.call('login_link')).url.split('#login=')[1];
  assert.equal((await post(`127.0.0.1:${port}`, code)).status, 403, 'another number');
  const { status, text } = await post(at, code);
  assert.deepEqual([status, JSON.parse(text)], [200, { token: 'secret' }]);
  const open = (origin: string) => new Promise<WebSocket | number>((r) => {
    const ws = new WebSocket(`ws://${at}/ws`, ['acc', JSON.parse(text).token], { origin, createConnection: () => net.connect(port, '127.0.0.1') });
    ws.on('open', () => r(ws)).on('error', () => {}).on('unexpected-response', (_, res) => r(res.statusCode!));
  });
  assert.equal(await open('http://evil.example'), 401);
  const ws = await open(`http://${at}`) as WebSocket;
  const call = (method: string, params = {}) => new Promise<any>((r) => { ws.on('message', (d) => { const m = JSON.parse(d.toString()); if (m.id === method) r(m); }); ws.send(JSON.stringify({ id: method, method, params })); });
  assert.equal((await call('network', { on: true })).error, undefined);
  assert.equal((await call('invite')).result.links.length, 2, 'from there it lets a phone in');
  ws.terminate();
});

test('another browser on this Mac is let in by the person at it, one question at a time', async () => {
  const asked: string[] = [];
  let answer = Promise.withResolvers<boolean>();
  const { at } = await app({ ask: (n) => (asked.push(n), answer.promise) });
  const ask = (number: unknown, origin = `http://${at}`) => fetch(`http://${at}/ask`, { method: 'POST', body: JSON.stringify({ number }), headers: { origin } });
  assert.equal((await ask('1234', 'https://evil.example')).status, 403);
  assert.equal((await ask('12"; do evil')).status, 404);
  assert.deepEqual(asked, [], 'none of these reached the person');
  const first = ask('1234');
  while (!asked.length) await new Promise((r) => setTimeout(r, 5));
  assert.equal((await ask('5678')).status, 429);
  answer.resolve(true);
  assert.deepEqual(await (await first).json(), { token: 'secret' });
  answer = Promise.withResolvers();
  answer.resolve(false);
  assert.equal((await ask('1111')).status, 403);
  assert.equal((await ask('2222')).status, 429, 'after a refusal nobody is asked again at once');
  assert.deepEqual(asked, ['1234', '1111']);
  const moved = await fetch(`http://${at.replace('127.0.0.1', 'localhost')}/`, { redirect: 'manual' });
  assert.deepEqual([moved.status, moved.headers.get('location')], [302, `http://${at}/`]);
  // fetch does not let one choose the host.
  const as = (host: string, path = '/') => new Promise<http.IncomingMessage>((r) => http.get(`http://${at}${path}`, { headers: { host: `${host}:${at.split(':')[1]}` } }, r)).then((r) => (r.resume(), [r.statusCode, r.headers.location]));
  assert.deepEqual(await as('My-Mac.local'), [302, `http://${at}/`], 'its own name leads to the same page');
  assert.deepEqual([await as('evil.example'), await as('My-Mac.local', '/app.js'), await as('evil.example.local')], [[403, undefined], [403, undefined], [403, undefined]]);
  assert.equal((await (await app()).mac.call('snapshot')).settings.network, false);
});

test('a phone sees the campus and can change it, as the page on the Mac can', async () => {
  const { mac, hub } = await app();
  await mac.call('network', { on: true });
  await hub.launch('fake', { cwd: dir, prompt: 'say hi', task: 'Checkout' });
  hub.campus.look();
  const { host, id, key } = await paired(mac), phone = await device(host, id, key), { campus } = (await phone.call('snapshot')).result, building = campus.buildings.find((b: { id: string }) => b.id.startsWith('b:'));
  assert.ok(building);
  assert.equal((await phone.call('campus_edit', { edits: [{ type: 'rename', id: building.id, name: 'The mill' }] })).error, undefined);
  assert.equal((await phone.next((m) => m.change?.type === 'campus')).change.campus.buildings.find((b: { id: string }) => b.id === building.id).label, 'The mill');
  const { file } = (await phone.call('campus_export', { level: 'blueprint' })).result;
  assert.deepEqual((await phone.call('campus_check', { file })).result.problems, []);
});
