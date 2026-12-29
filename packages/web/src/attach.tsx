// Files that go with a prompt: with a button, dropped, or pasted. A browser does not say where a file lies, so
// this Mac gets a copy, in pieces, over the same connection as everything else. That way it also works from a phone.
import { useEffect, useId, useRef, useState, useSyncExternalStore, type ClipboardEvent, type RefObject } from 'react';
import { IconButton, Problem, useAction, useStore } from './bits.tsx';
import { connection, here } from './connection.ts';
import { icons } from './icons.tsx';
import { Picture } from './pictures.tsx';

/** What fits in a message. In base64 it becomes a third longer. */
const piece = 512 * 1024;
const isImage = (name: string) => /\.(png|jpe?g|gif|webp)$/i.test(name);
const nameOf = (path: string) => path.slice(path.lastIndexOf('/') + 1);
/** The window of the system opens on the Mac itself, so it is of no use on a phone. */
const onMac = () => here && /Mac/.test(navigator.userAgent); // only asked once everything is loaded: connection.ts needs drafts.ts, and that needs this file

interface Attached {
  id: number;
  name: string;
  /** Where it lies on the Mac. Missing as long as it is on its way. */
  path?: string;
  /** This app made the copy, so it can remove it. */
  copied?: true;
  /** It stands on a card that has not started. */
  kept?: true;
  /** How much of it has arrived, from 0 to 1. */
  part?: number;
  problem?: string;
  /** To show it, and to try again. */
  file?: File;
  shown?: string;
}

// They outlive what they were added in, like a draft: one can look at something else while a file is on its way.
const all = new Map<string, Attached[]>(), listeners = new Set<() => void>(), none: Attached[] = [];
let count = 0;
const listOf = (key: string) => all.get(key) ?? none;
function put(key: string, next: Attached[]) {
  if (next.length) all.set(key, next);
  else all.delete(key);
  for (const l of listeners) l();
}
/** By its own number, because its key can change on the way: a card becomes an agent. */
function change(id: number, what: Partial<Attached>) {
  for (const [key, list] of all) if (list.some((a) => a.id === id)) return put(key, list.map((a) => (a.id === id ? { ...a, ...what } : a))), true;
  return false;
}
const forget = (a: Attached) => { if (a.shown) URL.revokeObjectURL(a.shown); };
const isPath = (path: string): Attached => ({ id: ++count, name: nameOf(path), path });
export const hasFiles = (key: string) => all.has(key);
/** What a card had is sent when it starts. Only what was added since goes on. */
export function moveFiles(from: string, to: string) {
  const list = listOf(from).filter((a) => !a.kept);
  put(from, []);
  if (list.length) put(to, [...listOf(to), ...list]);
}

const base64 = (b: Blob) => new Promise<string>((done, fail) => {
  const r = new FileReader();
  r.onload = () => done((r.result as string).slice((r.result as string).indexOf(',') + 1));
  r.onerror = () => fail(new Error('The browser cannot read it. A folder cannot be added, only its files.'));
  r.readAsDataURL(b);
});
async function upload(id: number, file: File) {
  change(id, { part: 0, problem: undefined! });
  try {
    let at = 0, known: string | undefined;
    for (;;) {
      const data = file.size ? await base64(file.slice(at, at + piece)) : '';
      const r = await connection.call('upload', { ...(known ? { id: known } : { name: file.name, size: file.size }), at, data });
      if (r.path) {
        if (!change(id, { path: r.path, name: r.name, copied: true, part: 1 })) void connection.call('unupload', { path: r.path }).catch(() => {}); // taken back meanwhile
        return;
      }
      ({ id: known, at } = r);
      if (!change(id, { part: at / file.size })) return;
    }
  } catch (e) {
    change(id, { problem: (e as Error).message });
  }
}

export interface Files {
  key: string;
  list: Attached[];
  /** Where they lie, once all are there. */
  paths: string[];
  /** One is still on its way or did not arrive, so the prompt has to wait. */
  waits: boolean;
  /** For a call: nothing if there are none. */
  given: () => { files?: string[] };
  add: (files: File[]) => void;
  link: (paths: string[]) => void;
  remove: (a: Attached) => void;
  /** They have been sent. What was added meanwhile stays. */
  sent: (paths?: string[]) => void;
  /** Takes back what was not sent. */
  drop: () => void;
  /** These are on the card now. What is still on its way stays. */
  keep: (paths: string[]) => void;
  props: { onPaste: (e: ClipboardEvent) => void };
}
/** The files of one prompt. `key`: as for its draft. `zone`: files can be dropped on what this is in, as far as `within` says. */
export function useFiles(key: string, zone: RefObject<HTMLElement | null>, within = ''): Files {
  const list = useSyncExternalStore((l) => { listeners.add(l); return () => void listeners.delete(l); }, () => listOf(key));
  const add = (files: File[]) => {
    const fresh = files.map((file): Attached => ({ id: ++count, name: file.name || 'Image', file, part: 0, ...(file.type.startsWith('image/') ? { shown: URL.createObjectURL(file) } : {}) }));
    put(key, [...listOf(key), ...fresh]);
    // One after the other: all at once would only be slower for each.
    void (async () => { for (const a of fresh) await upload(a.id, a.file!); })();
  };
  const link = (paths: string[]) => put(key, [...listOf(key), ...paths.filter((p, n) => paths.indexOf(p) === n && !listOf(key).some((a) => a.path === p)).map(isPath)]);
  const latest = useRef({ add, link });
  latest.current = { add, link };
  useEffect(() => {
    const el = within ? zone.current?.closest<HTMLElement>(within) ?? zone.current : zone.current;
    if (!el) return;
    /** Every part of it that the pointer comes over reports for itself. */
    let over = 0;
    const has = (e: DragEvent) => !!e.dataTransfer && [...e.dataTransfer.types].some((t) => t === 'Files' || t === 'text/uri-list');
    const mark = (n: number) => { over = Math.max(0, n); el.classList.toggle('dropping', over > 0); };
    const enter = (e: DragEvent) => { if (has(e)) mark(over + 1); }, leave = (e: DragEvent) => { if (has(e)) mark(over - 1); };
    const move = (e: DragEvent) => { if (!has(e)) return; e.preventDefault(); e.stopPropagation(); e.dataTransfer!.dropEffect = 'copy'; };
    const drop = (e: DragEvent) => {
      if (!has(e)) return;
      mark(0);
      // Some programs say where the file lies. Then the agent gets to work with the file itself.
      const paths = e.dataTransfer!.getData('text/uri-list').split(/\r?\n/).filter((u) => /^file:\/\/(localhost)?\//.test(u)).map((u) => decodeURIComponent(new URL(u).pathname)), files = [...e.dataTransfer!.files];
      if (!paths.length && !files.length) return; // a link
      e.preventDefault();
      e.stopPropagation();
      if (paths.length && here) latest.current.link(paths);
      else latest.current.add(files);
    };
    el.addEventListener('dragenter', enter); el.addEventListener('dragleave', leave); el.addEventListener('dragover', move); el.addEventListener('drop', drop);
    return () => { mark(0); el.removeEventListener('dragenter', enter); el.removeEventListener('dragleave', leave); el.removeEventListener('dragover', move); el.removeEventListener('drop', drop); };
  }, [within]);
  const paths = list.flatMap((a) => a.path ?? []);
  return {
    key, list, paths, waits: paths.length < list.length, add, link, given: () => (paths.length ? { files: paths } : {}),
    remove: (a) => { put(key, listOf(key).filter((x) => x.id !== a.id)); forget(a); if (a.copied && a.path) void connection.call('unupload', { path: a.path }).catch(() => {}); },
    sent: (gone = paths) => { const was = listOf(key); was.filter((a) => a.path && gone.includes(a.path)).forEach(forget); put(key, was.filter((a) => !a.path || !gone.includes(a.path))); },
    drop: () => { for (const a of listOf(key)) { forget(a); if (a.copied && a.path) void connection.call('unupload', { path: a.path }).catch(() => {}); } put(key, []); },
    keep: (on) => put(key, onCard(key, on)),
    props: {
      onPaste: (e) => {
        const files = [...e.clipboardData.files], text = e.clipboardData.getData('text/plain').trim();
        // Text from a document comes with a picture of itself.
        if (!files.length || (text && e.clipboardData.types.includes('text/html'))) return;
        e.preventDefault();
        const at = new Date(), clock = [at.getHours(), at.getMinutes(), at.getSeconds()].map((n) => String(n).padStart(2, '0')).join('.');
        // Every screenshot is called the same.
        add(files.map((f, n) => (/^image\.\w+$/.test(f.name) ? new File([f], `Screenshot ${clock}${n ? ` ${n + 1}` : ''}${f.name.slice(5)}`, { type: f.type }) : f)));
      },
    },
  };
}

/** For a sheet: what was not sent when it closes is not needed any more. */
export function useSheetFiles(key: string, zone: RefObject<HTMLElement | null>): Files {
  const files = useFiles(key, zone, 'dialog'), latest = useRef(files);
  latest.current = files;
  useEffect(() => () => latest.current.drop(), []);
  return files;
}
const onCard = (key: string, paths: string[]): Attached[] => { const was = listOf(key); return [...paths.map((path): Attached => ({ ...(was.find((a) => a.path === path) ?? isPath(path)), kept: true })), ...was.filter((a) => !a.kept && !(a.path && paths.includes(a.path)))]; };
/** For a card that has not started: its files are kept with it, as its prompt is. `on`: what the card says. */
export function useCardFiles(key: string, zone: RefObject<HTMLElement | null>, on: string[], save: (files: string[]) => void): Files {
  // Before anything is shown. Some may have arrived while the card was closed.
  useState(() => { const list = onCard(key, on); if (list.length) all.set(key, list); });
  const files = useFiles(key, zone, '.panel'), mine = files.paths.join('\n'), card = on.join('\n'), begun = useRef(false);
  // Someone else can change the card, such as a phone.
  useEffect(() => { if (begun.current) files.keep(on); begun.current = true; }, [card]);
  useEffect(() => {
    if (mine === card) return;
    save(files.paths);
    files.keep(files.paths);
  }, [mine]);
  return files;
}

// A file that is dropped beside would otherwise take the place of the whole page.
for (const what of ['dragover', 'drop'] as const) addEventListener(what, (e) => { if (e.dataTransfer?.types.includes('Files') && !e.defaultPrevented) { e.preventDefault(); e.dataTransfer.dropEffect = 'none'; } });

/** What was added, to look at and to take back. */
export function Chips({ files }: { files: Files }) {
  if (!files.list.length) return null;
  return <ul className="files" aria-label="Files">{files.list.map((a) => <Chip key={a.id} of={a} onRemove={() => files.remove(a)} />)}</ul>;
}
function Chip({ of: a, onRemove }: { of: Attached; onRemove: () => void }) {
  const loads = !a.path && !a.problem;
  return (
    <li className={a.problem ? 'bad' : ''} title={a.problem ?? a.path ?? a.name}>
      {(a.shown || (a.path && isImage(a.name))) && !a.problem ? <Picture name={a.name} {...(a.shown ? { src: a.shown } : { load: { method: 'preview', params: { path: a.path! } } })} /> : <span className="kind">{icons.file}</span>}
      <span className="about"><span className="name">{a.name}</span>{a.problem ? <small role="alert">{a.problem}</small> : loads && <progress aria-label={`Adding ${a.name}`} value={a.part ?? 0} />}</span>
      {a.problem && a.file && <IconButton label={`Try again: ${a.name}`} onClick={() => void upload(a.id, a.file!)}>{icons.again}</IconButton>}
      <IconButton label={`Remove ${a.name}`} onClick={onRemove}>{icons.close}</IconButton>
    </li>
  );
}

/** The button, and what it opens: files of this device, files of the Mac, or a path in the folder of the agent. */
export function AttachButton({ open, onOpen, disabled, wide }: { open: boolean; onOpen: (open: boolean) => void; disabled?: boolean; /** With its name. */ wide?: boolean }) {
  if (!useStore().supportsFiles) return null;
  const about = 'Add files. You can also drop them here, or paste a screenshot.';
  if (wide) return <button type="button" className="attach wide" title={about} aria-expanded={open} onClick={() => onOpen(!open)}>{icons.clip}Add files</button>;
  return <IconButton className="attach" label="Add files" title={about} aria-expanded={open} disabled={!!disabled} onClick={() => onOpen(!open)}>{icons.clip}</IconButton>;
}
export function AttachMore({ files, cwd = '', onClose }: { files: Files; cwd?: string; onClose: () => void }) {
  const input = useRef<HTMLInputElement>(null), box = useRef<HTMLDivElement>(null), id = useId(), { run, busy, error } = useAction();
  const [typed, setTyped] = useState(''), [found, setFound] = useState<string[]>([]), folder = cwd.trim().replace(/(.)\/+$/, '$1');
  useEffect(() => {
    let current = true;
    if (!typed.trim() || !folder || /^[/~]/.test(typed)) return setFound([]);
    const wait = setTimeout(() => void connection.call('files', { cwd: folder, typed }).then((f: string[]) => current && setFound(f.slice(0, 6)), () => {}), 120);
    return () => { current = false; clearTimeout(wait); };
  }, [typed, folder]);
  useEffect(() => box.current?.querySelector('button')?.focus(), []);
  const pick = (path: string) => { files.link([/^[/~]/.test(path) || !folder ? path : `${folder}/${path}`]); setTyped(''); onClose(); };
  const choose = () => void run(async () => { const { files: chosen } = await connection.call('choose_files', { start: folder }); if (chosen.length) { files.link(chosen); onClose(); } });
  return (
    <div className="attach-more" ref={box} role="group" aria-label="Add files" onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onClose(); } }}>
      <div className="row">
        <button type="button" title="The agent gets a copy" onClick={() => input.current!.click()}>{icons.clip}{onMac() ? 'Add a copy…' : 'Photos and files…'}</button>
        {onMac() && <button type="button" disabled={busy} title="Opens a window of macOS. The agent gets the path and works with the file itself." onClick={choose}>{icons.folder}{busy ? 'Choosing' : 'Link files on this Mac…'}</button>}
        <span className="spring" />
        <IconButton label="Close adding files" onClick={onClose}>{icons.close}</IconButton>
      </div>
      <input ref={input} type="file" multiple hidden aria-label="Files to add" onChange={(e) => { const list = [...e.target.files!]; e.target.value = ''; if (list.length) { files.add(list); onClose(); } }} />
      <div className="row">
        <label className="hidden" htmlFor={id}>Path of a file</label>
        <input id={id} type="text" spellCheck={false} autoComplete="off" autoCapitalize="off" placeholder={folder ? `Or a file in ${nameOf(folder)}, by name or path` : 'Or its full path on the Mac'} value={typed} onChange={(e) => setTyped(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); if (typed.trim()) pick(found.length && !found.includes(typed.trim()) ? found[0]! : typed.trim()); } }} />
      </div>
      {found.length > 0 && <ul className="found" aria-label="Files found">{found.map((f) => <li key={f}><button type="button" title={f} onClick={() => pick(f)}><span>{nameOf(f)}</span><small>{f.slice(0, -nameOf(f).length - 1)}</small></button></li>)}</ul>}
      <Problem>{error}</Problem>
    </div>
  );
}
