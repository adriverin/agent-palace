// What macOS and Linux do in different ways, when it is small.
import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import type { NetworkInterfaceInfo } from 'node:os';

const onMac = process.platform === 'darwin';
/** What a command says, or nothing if it is not there or fails. */
const said = (command: string, args: string[]) => new Promise<string>((r) => void execFile(command, args, { timeout: 5000 }, (e, out) => r(e ? '' : out.trim())));

/** Whether a browser could open here. Over SSH or on a server there is none. */
export const hasDesktop = (env = process.env, mac = onMac) => mac || !!(env.DISPLAY || env.WAYLAND_DISPLAY);

/** `browser`: an app of the Mac, such as "Google Chrome", or a command on Linux, such as firefox. */
export const opening = (url: string, browser = '', mac = onMac): [command: string, args: string[]] =>
  mac ? ['open', browser ? ['-a', browser, url] : [url]] : [browser || 'xdg-open', [url]];
/** Opens a page. False if that did not work. On Linux the command can go on for as long as the browser does, and the browser must outlive us. */
export const openPage = (url: string, browser?: string, [command, args] = opening(url, browser), patience = 3000): Promise<boolean> =>
  new Promise((done) => {
    const p = spawn(command, args, { stdio: 'ignore', detached: true }), wait = setTimeout(() => done(true), patience);
    const end = (well: boolean) => { clearTimeout(wait); done(well); };
    p.on('error', () => end(false));
    p.on('exit', (code) => end(code === 0));
    p.unref();
  });
/** For a terminal, where no browser can be opened. */
export const linkText = (url: string) => `Open this link in a browser on this computer to sign in. It works once, within a minute:\n\n  ${url}\n\nFor a new one, run: npm run acc -- link\nIf your browser is on another computer, see “Agents on another computer” in README.md.`;

/** What this computer is called in the network at home. Linux has such a name only while Avahi runs, and Avahi may have chosen another one than the system. */
export async function localName(): Promise<string> {
  const name = onMac ? `${await said('scutil', ['--get', 'LocalHostName'])}.local`
    : /"(.*)"/.exec(await said('busctl', ['--system', '--auto-start=no', 'call', 'org.freedesktop.Avahi', '/', 'org.freedesktop.Avahi.Server', 'GetHostNameFqdn']))?.[1] ?? '';
  return /^[a-z0-9-]+\.local$/i.test(name) ? name.toLowerCase() : '';
}
/** Where other devices come in. macOS keeps a port of this computer alone apart from the same one for the whole network, Linux does not. */
export const networkPort = (port: number, mac = onMac) => (mac ? port : port + 1);
/** Linux shows also those that only containers and virtual machines have. */
const real = (name: string) => onMac || fs.existsSync(`/sys/class/net/${name}/device`);
/** The addresses of this computer. Those that others can reach come first, because the page offers the first one. */
export const addresses = (all: NodeJS.Dict<NetworkInterfaceInfo[]>, isReal = real): string[] =>
  Object.entries(all).map(([name, x]) => ({ name, x: x ?? [], last: isReal(name) ? 0 : 1 })).sort((a, b) => a.last - b.last || a.name.localeCompare(b.name, undefined, { numeric: true }))
    .flatMap(({ x }) => x.filter((a) => a.family === 'IPv4' && !a.internal).map((a) => a.address));

/** The full name in a line of `getent passwd`. Commas end it. */
export const nameIn = (line: string) => line.split(':')[4]?.split(',')[0]?.trim() ?? '';
/** The full name of the user, as the system knows it. */
export const fullName = async (user: string): Promise<string> => (onMac ? said('id', ['-F']) : nameIn(await said('getent', ['passwd', user])));
