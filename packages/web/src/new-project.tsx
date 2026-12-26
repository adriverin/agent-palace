import { useEffect, useId, useState, type FormEvent } from 'react';
import { Problem, useActs, useAction, useStore } from './bits.tsx';
import { connection, here } from './connection.ts';
import { Dialog, Switch } from './dialogs.tsx';
import { usualPlace, projectFolders } from './model.ts';

/** The window of the system opens on the Mac itself, so it is of no use on a phone. */
const hasFinder = here && /Mac/.test(navigator.userAgent);

/** A path, with suggestions while typing and, on the Mac, the usual window to choose a folder. */
function FolderField({ label, value, placeholder, note, onChange }: { label: string; value: string; placeholder: string; note: string; onChange: (path: string) => void }) {
  const [found, setFound] = useState<string[]>([]), id = useId();
  const { run, busy, error } = useAction();
  useEffect(() => {
    let current = true;
    if (/^[/~]/.test(value)) void connection.call('folders', { typed: value }).then((f) => current && setFound(f), () => {});
    return () => void (current = false);
  }, [value]);
  const choose = () => void run(async () => { const { folder } = await connection.call('choose_folder', { start: value.trim() }); if (folder) onChange(folder); });
  return (
    <div className="folder-field">
      <label htmlFor={id}>{label}</label>
      <div className="row">
        <input id={id} type="text" required list={`${id}-found`} spellCheck={false} autoComplete="off" placeholder={placeholder} value={value} onChange={(e) => onChange(e.target.value)} />
        {hasFinder && <button type="button" disabled={busy} title="Opens a window of macOS" onClick={choose}>{busy ? 'Choosing' : 'Choose…'}</button>}
      </div>
      <datalist id={`${id}-found`}>{found.map((f) => <option key={f} value={f} />)}</datalist>
      {note && <p className="why">{note}</p>}
      <Problem>{error}</Problem>
    </div>
  );
}

/** Adds a project: a folder that is made for it, or one that is there. No agent starts. */
export function NewProject({ name: begun = '', onClose }: { name?: string; onClose: () => void }) {
  const { sessions, projects } = useStore(), { go } = useActs(), { run, busy, error, setError } = useAction();
  const [makes, setMakes] = useState(true), [name, setName] = useState(begun), [git, setGit] = useState(true), [folder, setFolder] = useState('');
  const [parent, setParent] = useState(() => usualPlace(projectFolders(sessions.values(), projects)));
  const last = (path: string) => path.trim().replace(/\/+$/, '').split('/').at(-1) ?? '', turn = (to: boolean) => { setMakes(to); setError(''); };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      const added = await connection.call('add_project', makes ? { parent, name, git } : { folder });
      onClose();
      go(added.name);
    });
  };
  return (
    <Dialog title="New project" onClose={onClose}>
      <form className="task-form" onSubmit={submit}>
        <div className="segments" role="group" aria-label="Its folder">
          <button type="button" aria-pressed={makes} onClick={() => turn(true)}>Create a folder</button>
          <button type="button" aria-pressed={!makes} onClick={() => turn(false)}>Use a folder</button>
        </div>
        {makes ? (
          <>
            <label>Name<input type="text" required autoFocus spellCheck={false} autoComplete="off" placeholder="my-project" value={name} onChange={(e) => setName(e.target.value)} /></label>
            <FolderField label="Where" value={parent} placeholder="~/Desktop" note={name.trim() && parent.trim() ? `Makes the folder ${parent.trim().replace(/\/+$/, '')}/${name.trim()}` : ''} onChange={setParent} />
            <Switch label="Set up Git in it" note="Keeps a history, so that you can see what agents change, and they can commit it." on={git} onChange={setGit} />
          </>
        ) : <FolderField label="Folder" value={folder} placeholder="~/Desktop/my-project" note={last(folder) && last(folder) !== '~' ? `The project is called “${last(folder)}”, like its folder. Nothing in the folder is changed.` : 'The project is called like its folder. Nothing in the folder is changed.'} onChange={setFolder} />}
        <Problem>{error}</Problem>
        <div className="buttons end"><button type="button" onClick={onClose}>Cancel</button><button className="primary" disabled={busy}>{makes ? 'Create project' : 'Add project'}</button></div>
      </form>
    </Dialog>
  );
}
