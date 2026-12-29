import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { pictureSides } from '@acc/core';
import { appHome } from '../src/config.ts';
import { addresses, hasDesktop, linkText, nameIn, networkPort, opening, openPage } from '../src/system.ts';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'acc-system-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));

test('the data stays where it is on macOS, and follows the XDG convention on Linux', () => {
  const home = os.homedir();
  assert.equal(appHome({}, true), `${home}/Library/Application Support/AgentControlCentre`);
  assert.equal(appHome({ XDG_DATA_HOME: '/data' }, true), `${home}/Library/Application Support/AgentControlCentre`);
  assert.equal(appHome({}, false), `${home}/.local/share/agent-control-centre`);
  assert.equal(appHome({ XDG_DATA_HOME: '/data' }, false), '/data/agent-control-centre');
  for (const none of ['', 'data']) assert.equal(appHome({ XDG_DATA_HOME: none }, false), `${home}/.local/share/agent-control-centre`);
  for (const mac of [true, false]) assert.equal(appHome({ ACC_HOME: '/tmp/x', XDG_DATA_HOME: '/data' }, mac), '/tmp/x');
});

test('a page opens in the usual browser or in another one, where there is a desktop', async () => {
  assert.deepEqual([hasDesktop({}, true), hasDesktop({}, false), hasDesktop({ DISPLAY: '' }, false), hasDesktop({ DISPLAY: ':0' }, false), hasDesktop({ WAYLAND_DISPLAY: 'wayland-0' }, false)], [true, false, false, true, true]);
  assert.deepEqual([opening('u', '', true), opening('u', 'Google Chrome', true)], [['open', ['u']], ['open', ['-a', 'Google Chrome', 'u']]]);
  assert.deepEqual([opening('u', '', false), opening('u', 'firefox', false)], [['xdg-open', ['u']], ['firefox', ['u']]]);
  const as = (command: string, ...args: string[]) => openPage('u', '', [command, args], 300);
  assert.deepEqual([await as('/bin/sh', '-c', 'exit 0'), await as('/bin/sh', '-c', 'exit 3'), await as(path.join(dir, 'none')), await as('/bin/sh', '-c', 'sleep 2')], [true, false, false, true]);
  assert.match(linkText('http://127.0.0.1:1/#login=x'), /^ {2}http:\/\/127\.0\.0\.1:1\/#login=x$/m);
});

test('the addresses that others can reach come before those of containers', () => {
  const of = (address: string, internal = false) => [{ address, internal, family: 'IPv4' }, { address: 'fe80::1', internal, family: 'IPv6' }] as never;
  const all = { docker0: of('172.17.0.1'), eth10: of('10.0.0.10'), eth2: of('10.0.0.2'), lo: of('127.0.0.1', true), tailscale0: of('100.64.0.1') };
  assert.deepEqual(addresses(all, (n) => n.startsWith('eth')), ['10.0.0.2', '10.0.0.10', '172.17.0.1', '100.64.0.1']);
});

test('other devices come in on the same port, or on Linux on the next one', () => {
  assert.deepEqual([networkPort(7420, true), networkPort(7420, false)], [7420, 7421]);
});

test('the full name is read from a line of the system', () => {
  assert.equal(nameIn('ada:x:1000:1000:Ada Lovelace,Room 1,,:/home/ada:/bin/bash'), 'Ada Lovelace');
  assert.deepEqual([nameIn('ada:x:1000:1000::/home/ada:/bin/sh'), nameIn('')], ['', '']);
});

test('a picture says how large it is', () => {
  const sides = (...b: number[]) => pictureSides(Uint8Array.from(b)), text = (s: string) => [...s].map((c) => c.charCodeAt(0));
  assert.deepEqual(sides(0x89, ...text('PNG\r\n\x1a\n'), 0, 0, 0, 13, ...text('IHDR'), 0, 0, 11, 184, 0, 0, 2, 88), [3000, 600]);
  assert.deepEqual(sides(...text('GIF89a'), 0x40, 1, 0xf0, 0), [320, 240]);
  const webp = (kind: string, ...b: number[]) => sides(...text(`RIFF\0\0\0\0WEBP${kind}`), 0, 0, 0, 0, ...b);
  assert.deepEqual(webp('VP8X', 0, 0, 0, 0, 0xb7, 0x0b, 0, 0x57, 2, 0), [3000, 600]);
  assert.deepEqual(webp('VP8 ', 0, 0, 0, 0x9d, 1, 0x2a, 0xb8, 0x0b, 0x58, 2), [3000, 600]);
  assert.deepEqual(webp('VP8L', 0x2f, 0xb7, 0xcb, 0x95, 0), [3000, 600]);
  assert.deepEqual(sides(0xff, 0xd8, 0xff, 0xe0, 0, 4, 1, 2, 0xff, 0xff, 0xc2, 0, 17, 8, 2, 88, 11, 184), [3000, 600]);
  assert.deepEqual([sides(0xff, 0xd8, 0xff, 0xe0, 0, 4), sides(0x89, ...text('PNG\r\n')), sides(1, 2, 3)], [null, null, null], 'cut off, or none');
});

test('the command line gives a link that signs a browser in once', async () => {
  const at = (f: string) => path.resolve(import.meta.dirname, '../src', f), env = { ...process.env, ACC_HOME: dir, ACC_PORT: '0', DISPLAY: '', WAYLAND_DISPLAY: '' };
  const link = () => spawnSync(process.execPath, [at('cli.ts'), 'link'], { env, encoding: 'utf8' }), none = link();
  assert.deepEqual([none.status, none.stdout], [1, '']);
  assert.match(none.stderr, /^The daemon is not running/m);
  fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({ port: 0, codex: false, claude: [] }));
  // Never with --open on a Mac: it would open the browser of whoever runs the tests.
  const daemon = spawn(process.execPath, [at('main.ts'), ...(process.platform === 'darwin' ? [] : ['--open'])], { env, stdio: ['ignore', 'pipe', 'inherit'] });
  let said = '';
  daemon.stdout.on('data', (d) => (said += d));
  try {
    const until = process.platform === 'darwin' ? /Open it in any browser/ : /#login=/;
    for (let i = 0; i < 200 && !until.test(said); i++) await new Promise((r) => setTimeout(r, 50));
    assert.match(said, until);
    const { stdout } = link(), [, origin, code] = /(http:\/\/127\.0\.0\.1:\d+)\/#login=(\S+)/.exec(stdout) ?? [];
    const enter = () => fetch(`${origin}/login`, { method: 'POST', body: JSON.stringify({ code }), headers: { origin: origin! } });
    assert.deepEqual(await (await enter()).json(), { token: fs.readFileSync(path.join(dir, 'token'), 'utf8') });
    assert.equal((await enter()).status, 401, 'only once');
    if (process.platform !== 'darwin') assert.equal((await fetch(`${origin}/ask`, { method: 'POST', body: '{"number":"1234"}', headers: { origin: origin! } })).status, 404, 'nothing here can ask');
  } finally {
    daemon.kill();
    await once(daemon, 'exit');
  }
});
