import { useEffect, useId, useRef, useState, type FormEvent, type Ref } from 'react';
import type { FolderState } from '@acc/daemon/hub';
import { Problem, useActs, useAction, useStore } from './bits.tsx';
import { connection, here } from './connection.ts';
import { Dialog, Switch } from './dialogs.tsx';
import { usualPlace, projectFolders } from './model.ts';

/** The window of the system opens on the Mac itself, so it is of no use on a phone. */
const hasFinder = here && /Mac/.test(navigator.userAgent);
const trimmed = (path: string) => path.trim().replace(/(.)\/+$/, '$1');

/** The path of a folder, with those that are there to pick from, or chosen in the window of the system. */
export function FolderInput({ id, value, onChange, field, button }: { id: string; value: string; onChange: (folder: string) => void; field?: Ref<HTMLInputElement>; button?: Ref<HTMLButtonElement> }) {
  const [found, setFound] = useState<string[]>([]), { run, busy, error } = useAction();
  useEffect(() => {
    let current = true;
    if (/^[/~]/.test(value)) void connection.call('folders', { typed: value }).then((f) => current && setFound(f), () => {});
    return () => void (current = false);
  }, [value]);
  const choose = () => void run(async () => { const r = await connection.call('choose_folder', { start: trimmed(value) }); if (r.folder) onChange(r.folder); });
  return (
    <>
      <div className="row">
        <input ref={field} id={id} type="text" required list={`${id}-found`} spellCheck={false} autoComplete="off" autoCapitalize="off" placeholder="~/Desktop/my-project" value={value} onChange={(e) => onChange(e.target.value)} />
        {hasFinder && <button ref={button} type="button" disabled={busy} title="Opens a window of macOS" onClick={choose}>{busy ? 'Choosing' : 'Choose…'}</button>}
      </div>
      <datalist id={`${id}-found`}>{found.map((f) => <option key={f} value={f} />)}</datalist>
      <Problem>{error}</Problem>
    </>
  );
}

/**
 * Adds a project by its folder: one that is there, or a new one. The window of macOS can make a new one,
 * and so does writing the path of one that is not there. No agent starts.
 */
export function NewProject({ name: begun = '', onClose }: { name?: string; onClose: () => void }) {
  const { sessions, projects } = useStore(), { go } = useActs(), id = useId(), adding = useAction();
  // Beside the other projects, where only a name is missing.
  const [place] = useState(() => `${usualPlace(projectFolders(sessions.values(), projects)) || '~'}/`);
  const [folder, setFolder] = useState(place + begun), [git, setGit] = useState(true);
  const [state, setState] = useState<FolderState | null>(null);
  const path = trimmed(folder), name = path.split('/').at(-1), chosen = !!path && path !== trimmed(place);
  const field = useRef<HTMLInputElement>(null), button = useRef<HTMLButtonElement>(null);
  // Not with autoFocus: a dialog that opens gives the focus to its first button. The name goes at the end of the path.
  useEffect(() => {
    if (button.current && !begun) return button.current.focus();
    field.current!.focus();
    field.current!.setSelectionRange(folder.length, folder.length);
  }, []);
  useEffect(() => {
    let current = true;
    setState(null);
    if (/^[/~]/.test(folder) && chosen) void connection.call('folder_state', { folder: path }).then((r) => current && setState(r.state), () => {});
    return () => void (current = false);
  }, [folder]);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void adding.run(async () => {
      const added = await connection.call('add_project', { folder: path, git });
      onClose();
      go(added.name);
    });
  };
  const note = !chosen ? (hasFinder ? 'Choose a folder, or make a new one in the same window. You can also write its path.' : 'Write the name of a folder after this. If there is none of that name, it is made.')
    : state === 'new' ? `Makes the folder ${path}`
    : state === 'empty' ? `The project is called “${name}”, like its folder.`
    : state === 'used' ? `The project is called “${name}”, like its folder. Nothing in the folder is changed.`
    : state === 'none' ? 'There is no such folder, and none to make it in.' : '';
  return (
    <Dialog title="New project" onClose={onClose}>
      <form className="task-form" onSubmit={submit}>
        <div className="folder-field">
          <label htmlFor={id}>Folder</label>
          <FolderInput id={id} value={folder} onChange={setFolder} field={field} button={button} />
          <p className="why" role="status">{note}</p>
        </div>
        {(state === 'new' || state === 'empty') && <Switch label="Set up Git in it" note="Keeps a history, so that you can see what agents change, and they can commit it." on={git} onChange={setGit} />}
        <Problem>{adding.error}</Problem>
        <div className="buttons end"><button type="button" onClick={onClose}>Cancel</button><button className="primary" disabled={adding.busy || !chosen}>Add project</button></div>
      </form>
    </Dialog>
  );
}
