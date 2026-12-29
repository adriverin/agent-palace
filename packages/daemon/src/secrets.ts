// Takes out of a text what must not leave this Mac. It goes by how things look, so it is a net and not a
// wall: a password that looks like a word gets through. That is why the user is told to read a file first.
import { execFile } from 'node:child_process';
import os from 'node:os';
import { fullName } from './system.ts';
import { visible } from './unseen.ts';

/** What was taken out, by kind, to tell the user. */
export type Found = Map<'secret' | 'person' | 'folder' | 'unseen', number>;

const word = String.raw`(?:passw(?:or)?[dt]|passwd|passphrase|passcode|kennwort|mot de passe|contrase[nñ]a|wachtwoord)`;
const name = String.raw`(?:api[_-]?key|access[_-]?key|private[_-]?key|secret|token|${word}|pwd|credentials?|ticket|session[_-]?id|cookie|mnemonic|seed[_-]?phrase)[\w.-]{0,40}`;
const is = String.raw`["'\x60]?\s*(?::=|=>|[:=])\s*`;

/** Says about what a pattern found whether it is one. `after`: what comes right behind it in the text. */
type Test = (value: string, after: string, before: string) => boolean;
const mixed: Test = (v) => /[a-z]/i.test(v) && /\d/.test(v);
/** Of digits and the letters a to f, by chance. */
const hex: Test = (v, _, before) => mixed(v, '', '') && new Set(v.toLowerCase()).size > 7 && !fingerprint.test(before);
/** What people write in front of the number of a commit or the sum of a file. */
const fingerprint = /(?:commits?|revisions?|rev|sha-?\d*|md5|hash|checksum|digest|integrity|etag|head|merge|revert|cherry-pick|checkout|reset|rebase|show|diff|tree|blob|parent|index|from|onto|\.\.)["'`)\]}]?[\s:=/@"'`([{-]{0,4}$/i;
/** Follows "the password is", but only says something about it. */
const about = /^(?:required|incorrect|invalid|missing|stored|needed|always|correct|expired|hashed|encrypted|optional|masked|hidden|unknown|changed|checked|visible|entered|already|written|accepted|rejected|validated|compared|generated|printed|passed|erforderlich|gespeichert|falsch)[.,;:!?)]*$/i;

/**
 * The group is what goes. Without one, all of it does. What comes before the part that has to be there is never of
 * any length: that would be tried again from each letter, and a long word would keep the whole app waiting.
 */
const patterns: (RegExp | [RegExp, Test])[] = [
  /-----BEGIN [A-Z0-9 ]{0,40}PRIVATE KEY[A-Z ]{0,20}-----[\s\S]*?(?:-----END [A-Z0-9 ]{0,40}PRIVATE KEY[A-Z ]{0,20}-----|$)/g,
  // Keys that say what they are.
  /\bsk-(?:ant-|proj-|or-|svcacct-)?[A-Za-z0-9_-]{16,}/g,
  /\b(?:sk|rk|pk|whsec)_(?:live_|test_)?[A-Za-z0-9]{16,}/g,
  /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}|\bgithub_pat_[A-Za-z0-9_]{20,}|\bglpat-[\w-]{16,}/g,
  /\bxox[a-z]-[A-Za-z0-9-]{10,}|https:\/\/hooks\.slack\.com\/[^\s"'<>)]+/g,
  /\b(?:AKIA|ASIA|AROA)[A-Z0-9]{16}\b|\bAIza[\w-]{30,}|\bya29\.[\w-]{20,}/g,
  /\b(?:npm|hf|dop_v1|shpat|pplx|gsk|r8|lin_api|secret|ntn)_[A-Za-z0-9]{20,}|\bpypi-[\w-]{20,}|\bSG\.[\w-]{16,}\.[\w-]{16,}|\bAGE-SECRET-KEY-[A-Z0-9]+/g,
  /(?<![\w-])eyJ[\w-]{8,}\.[\w-]{8,}(?:\.[\w-]*)?/g,
  /\b\d{8,10}:[A-Za-z0-9_-]{35}\b/g,
  // In an address: scheme://name:password@host.
  /[a-z][a-z0-9+.-]{0,20}:\/\/[^\s:/@"']{0,200}:([^\s@"']{1,300})@/gi,
  /\b(?:Bearer|Basic)\s+([\w.~+/=-]{8,})/gi,
  // To a command: curl -u name:password, sshpass -p password, mysql -ppassword.
  [/(?<![\w-])(?:-[a-z]{0,5}u|--user|--proxy-user)[ =]?(?:"[^:"/\n]{1,100}:(?!\/\/)([^"\n]{2,300})"|'[^:'/\n]{1,100}:(?!\/\/)([^'\n]{2,300})'|[^\s:"'/]{1,100}:(?!\/\/)([^\s"']{3,300}))/gi, (v) => !/^\d+$/.test(v)],
  /\b(?:sshpass|mysql|mysqldump|mysqladmin|mariadb|mongosh?|redis-cli)\b[^\n]{0,200}?\s(?:-p|-a)[ =]?(?:"([^"\n]{3,300})"|'([^'\n]{3,300})'|([^\s"'-][^\s"']{2,300}))/g,
  new RegExp(String.raw`\b(?:mnemonic|seed[ _-]?phrase|recovery phrase)\b\W{1,12}((?:[a-z]{3,8}\s+){11,23}[a-z]{3,8})`, 'gi'),
  // <password>value</password>
  new RegExp(String.raw`${name}(?:\s[^<>]{0,200})?>([^<>\n]{3,300})</`, 'gi'),
  // name = value, "name": "value", --name value. A name in capitals counts as much. Between quotation marks a password can have spaces.
  new RegExp(String.raw`${word}[\w.-]{0,40}${is}(?:"([^"\n]{4,300})"|'([^'\n]{4,300})')`, 'gi'),
  new RegExp(String.raw`${name}${is}["'\x60]?(?!\s)([^\s"'\x60,;)}\]]{6,})`, 'gi'),
  // The names of settings that end like STRIPE_KEY and SMTP_PASS. Written in other ways, many a key is only one of a table.
  new RegExp(String.raw`(?<=[A-Z0-9]_|\b_)(?<!\b(?:PRIMARY|FOREIGN|UNIQUE|SORT|CACHE|PARTITION|PUBLIC|HOT|MAP|ROW|GROUP)_)(?:KEY|PASS|AUTH|PW|CREDS?|SALT|PIN)${is}["'\x60]?(?!\s)([^\s"'\x60,;)}\]]{4,})`, 'g'),
  [new RegExp(String.raw`(?:(?<=[a-z0-9])(?:Key|Pass|Auth|Pw)|(?<=[a-z0-9_][_-]|\b_)(?:key|pass|auth|pw))${is}["'\x60]?(?!\s)([^\s"'\x60,;)}\]]{8,})`, 'g'), mixed],
  /\bPIN(?: code)?\s*(?:[:=]|is|ist)\s*(\d{4,8})\b/g,
  new RegExp(String.raw`--?[\w-]{0,40}${name}\s+["']?([^\s"'-][^\s"']{5,})`, 'gi'),
  // In a sentence. With something in between, only what does not look like a word.
  [new RegExp(String.raw`\b${word}\s+(?:is|ist|was|war|lautet|est|es)\b\s*:?\s*["'\x60]?([^\s"'\x60]{6,})`, 'gi'), (v) => !about.test(v)],
  [new RegExp(String.raw`\b${word}\b[^.\n:=]{1,60}?\s(?:is|ist|was|war|lautet)\b\s*:?\s*["'\x60]?([^\s"'\x60]{6,})`, 'gi'), mixed],
  // 32 bytes in hexadecimal: how the keys of wallets look, and also fingerprints of files, which nobody will miss.
  /\b(?:0x)?[0-9a-f]{64}\b/gi,
  // Shorter ones are the numbers of commits just as often, so those stay where the text calls them that. With 0x and 40
  // digits it is the address of an account, which is no secret.
  [/(?<![\w-])((?:[0-9a-f]{32}|[0-9a-f]{40}|[0-9a-f]{48}|[0-9a-f]{56}|[0-9a-f]{96}|[0-9a-f]{128}))(?![\w-])/gi, hex],
];
/** Long and without any order in it: letters of both kinds and digits, as chance would have them. */
const jumble = /(?<![\w/.+-])[A-Za-z0-9_+-]{32,}={0,2}(?![\w/])/g;
function random(s: string): boolean {
  if (!/[a-z]/.test(s) || !/[A-Z]/.test(s) || !/\d/.test(s)) return false;
  const n = new Map<string, number>();
  for (const c of s) n.set(c, (n.get(c) ?? 0) + 1);
  return [...n.values()].reduce((h, k) => h - (k / s.length) * Math.log2(k / s.length), 0) > 4;
}
/** Stands for a value that is elsewhere, or was taken out already. A password can begin with `$` or `{`, too, so it has to look like a name. */
function standsFor(v: string, after: string): boolean {
  if (/^(?:<.*>|\*+|x+|\.+|undefined|null|none|true|false|string|(?:process|import\.meta)\.env\S*|os\.environ\S*)$/i.test(v)) return true;
  if (/^\{(?:secret|user|email|computer|folder|project:)/.test(v)) return true;
  // $(command), ${NAME}, $NAME, and $dbPassword.
  if (/^\$(?:\(|\{\{?[\w.:?-]*$|[A-Z][A-Z0-9_]*$)/.test(v) || /^\$\w*(?:pass|pwd|secret|token|key|auth|cred|user)\w*$/i.test(v)) return true;
  return /^\{\{?[\w.:-]+$/.test(v) && after.startsWith('}');
}
const mail = /[\w.+-]{1,64}@[\w-]{1,63}(?:\.[\w-]{1,63}){1,8}/g;
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** Too general to say who somebody is. */
const anyone = /^(?:root|admin|administrator|user|users|guest|test|dev|developer|me|mac|home|runner|build|local|system)$/i;

/** A name however it is put together: First Last, first.last, first-last2, and Last, First. */
function person(name: string): RegExp[] {
  const plain = name.normalize('NFD').replace(/\p{M}/gu, ''), parts = (s: string) => s.split(/[\s._,-]+/).filter(Boolean).map(escape), all = new Set([parts(name), parts(plain)].flatMap((p) => [p, ...(p.length > 1 ? [[p.at(-1)!, ...p.slice(0, -1)]] : [])]).map((p) => p.join(String.raw`[\s._,-]{0,3}`)));
  return [...all].map((p) => new RegExp(String.raw`(?<![\p{L}\p{N}])${p}\d{0,8}(?![\p{L}\p{N}])`, 'giu'));
}

// --- folders ----------------------------------------------------------------

/** What everybody has under their home folder. It says nothing about anybody. */
const usual = /^(?:Desktop|Documents|Downloads|Pictures|Movies|Music|Public|Applications|CloudStorage|Mobile\\? Documents|com~apple~CloudDocs)$/;
/** `~/` is also how the pages of some frameworks call the top of their own code. */
const code = /^(?:assets|components|composables|hooks|layouts|lib|middleware|models|pages|plugins|routes|server|services|stores?|styles|types|utils)$/;
const segment = String.raw`(?:[^\s/"'\x60:;,)\]}\\<>|*?]|\\ )+`;
/** Every way to write a home folder is `~` by then. The mark says that this was counted already: no text has it any more. */
const mark = '\x01', tilde = String.raw`(?:~\x01?|\$HOME|\$\{HOME\})`;
/** On another disk, whose name can have spaces, or at home. */
const places = new RegExp(String.raw`(?<![\w./~-])/Volumes/(?:[^\s/"'\x60]+(?: [^\s/"'\x60]+){0,4}(?=/)|${segment})(?:/${segment})*/?|((?<![\w/~])${tilde}|~\x01)/((?:Library/Mobile\\? Documents/)?${segment}(?:/${segment})*/?)`, 'g');
/** Between quotation marks any folder can have spaces in its name. */
const quoted = new RegExp(String.raw`(?<=(["'\x60]))(${tilde})/([^"'\x60\n]{1,300})(?=\1)`, 'g');
/** A folder that is no project here, without the names that somebody gave to it and to those around it. The file at its end stays, because its name says what the text is about. */
function elsewhere(all: string, home: string | undefined, path = ''): string {
  let own = (home ? path : all).split('/').filter(Boolean);
  if (home) {
    // What a program put there, such as ~/.ssh/config.
    if (own[0]!.startsWith('.') || code.test(own[0]!) || (own[0] === 'Library' && !usual.test(own[1] ?? ''))) return all;
    own = own.slice(own[0] === 'Library' ? 1 : 0);
    own = own.slice(own.findIndex((s) => !usual.test(s)) < 0 ? own.length : own.findIndex((s) => !usual.test(s)));
  } else own = own.slice(1);
  const last = own.at(-1) ?? '', [, file, stop = ''] = /^(.*[^.]\.[A-Za-z0-9]{1,8})(\.?)$/.exec(last) ?? [undefined, undefined, /\.*$/.exec(last)![0]];
  if (home && (!own.length || (own.length === 1 && file))) return all;
  return `{folder}${file ? `/${file}` : ''}${stop}`;
}

export interface Private {
  /** Folders of projects, by path, and what they are called instead. */
  folders?: Iterable<[path: string, name: string]>;
  /** Words that stand for something else here, such as the id of an account. */
  words?: Iterable<[word: string, instead: string]>;
  home?: string;
  /** Names of the user. */
  names?: string[];
  host?: string;
}
const ask = (command: string, args: string[]) => new Promise<string>((res) => void execFile(command, args, { cwd: os.homedir(), timeout: 5000 }, (e, out) => res(e ? '' : out.trim())));
/** Whose names and folders must not get out: by the account, and the full name in the settings of the system and of Git. */
export async function owner(): Promise<Private> {
  const names = await Promise.all([fullName(os.userInfo().username), ask('git', ['config', 'user.name'])]);
  return { home: os.homedir(), names: [os.userInfo().username, ...names], host: os.hostname().replace(/\.(local|lan|home|fritz\.box)$/i, '') };
}

/** Gives a function that cleans one text and counts in `found` what it took out. */
export function cleaner({ folders = [], words = [], home = '', names = [], host = '' }: Private, found: Found = new Map()): (text: string) => string {
  const count = (kind: 'secret' | 'person' | 'folder', instead: string) => (found.set(kind, (found.get(kind) ?? 0) + 1), instead);
  const edge = (w: string) => new RegExp(`(?<![A-Za-z0-9])${escape(w)}(?![A-Za-z0-9])`, 'gi');
  const atHome = home.length > 1 ? new RegExp(`${escape(home)}(?![^\\s/"'\`:;,)\\]}\\\\.]|\\.[^\\s])`, 'g') : null, form = (p: string) => (home.length > 1 && p.startsWith(`${home}/`) ? `${tilde}${escape(p.slice(home.length))}` : escape(p));
  // The longest first, because one can be inside another. Those at home are compared as `~/…`, which every other form becomes first.
  const paths = [...folders].filter(([p]) => p.split('/').length > 2 && p !== home).sort((a, b) => b[0].length - a[0].length || (a[0] < b[0] ? -1 : 1));
  const ours = paths.map(([p, n]): [RegExp, string] => [new RegExp(`${form(p)}(?![\\w-])`, 'g'), n]);
  // How Claude Code calls the folder in which it keeps the conversations of a project.
  const flat = new Map(paths.map(([p, n]) => [p.replace(/[^A-Za-z0-9]/g, '-'), n]));
  const people = [...new Set(names.map((n) => n.trim()))].filter((n) => n.length > 2 && !anyone.test(n)).sort((a, b) => b.length - a.length).flatMap(person), computer = host.length > 3 && !anyone.test(host) ? edge(host) : null;
  const other = [...words].sort((a, b) => b[0].length - a[0].length).map(([w, instead]): [RegExp, string] => [edge(w), instead]);
  return (text) => {
    // Half a character, which a name can have that was cut off, is none, and one that does not show could hide a key from what follows.
    const { text: seen, hidden } = visible(text.toWellFormed());
    if (hidden) found.set('unseen', (found.get('unseen') ?? 0) + hidden);
    let t = seen;
    for (const x of patterns) {
      const [p, test] = Array.isArray(x) ? x : [x, null];
      t = t.replace(p, (all: string, ...more: unknown[]) => {
        const at = more.findIndex((m) => typeof m === 'number'), from = more[at] as number, whole = more[at + 1] as string, inner = more.slice(0, at).find((g) => typeof g === 'string') as string | undefined;
        if (inner === undefined) return count('secret', '{secret}');
        const start = all.lastIndexOf(inner), end = start + inner.length, after = all.slice(end) || whole.slice(from + all.length, from + all.length + 3), before = all.slice(0, start) || whole.slice(Math.max(0, from - 30), from);
        if (standsFor(inner, after) || (test && !test(inner, after, before))) return all;
        if (/^[\d.,_]+[km]?$/i.test(inner) && /tokens\W*$/i.test(before)) return all; // how many there are
        return count('secret', `${all.slice(0, start)}{secret}${all.slice(end)}`);
      });
    }
    t = t.replace(jumble, (s) => (random(s) ? count('secret', '{secret}') : s));
    t = t.replace(mail, () => count('person', '{email}'));
    // First every full path to a home folder becomes `~`, then what lies under it gets another name.
    const once = (all: string, instead: string) => (all.includes(mark) ? instead : count('folder', instead));
    if (atHome) t = t.replace(atHome, () => count('folder', `~${mark}`));
    t = t.replace(/\/(?:Users|home)\/(?!Shared\b)[^\s/"'`:;,)\]}\\]+/g, () => count('folder', `~${mark}`));
    for (const [p, n] of ours) t = t.replace(p, (all) => once(all, n));
    const away = (all: string, home?: string, path?: string) => { const now = elsewhere(all, home, path); return now === all ? all : once(all, now); };
    t = t.replace(quoted, (all: string, _: string, home: string, path: string) => away(all, home, path)).replace(places, away).replaceAll(mark, '');
    t = t.replace(/(?<![\w-])-(?:Users-|Volumes-|home-\w+-)[\w-]+/g, (s) => count('folder', flat.get(s) ?? '{folder}'));
    for (const p of people) t = t.replace(p, () => count('person', '{user}'));
    if (computer) t = t.replace(computer, () => count('person', '{computer}'));
    for (const [w, instead] of other) t = t.replace(w, instead);
    return t;
  };
}
