// The files with instructions that agents read: CLAUDE.md, AGENTS.md and the like, for a project and for the user.
import { useEffect, useId, useRef, useState } from 'react';
import type { GuideFile, GuideList } from '@acc/daemon/hub';
import { lineDiff } from '@acc/core/line-diff';
import { Diff, Problem, useStore } from './bits.tsx';
import { CallError, connection } from './connection.ts';
import { Dialog } from './dialogs.tsx';
import { LongText } from './field.tsx';
import { icons, Kind } from './icons.tsx';
import { agentName, projectFolders, visible } from './model.ts';

/** Changes that are not saved, by the path of the file. They stay when the sheet closes. `was`: the version they were made from. */
const begun = new Map<string, { text: string; was: string }>();
const list = (names: string[], last = 'and') => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} ${last} ${names.at(-1)}`);
const some = (names: string[]) => (names.length > 4 ? `${names.slice(0, 3).join(', ')} and ${names.length - 3} more` : list(names));

export function GuidesSheet({ project: first, onClose }: { project: string; onClose: () => void }) {
  const { sessions, projects, link } = useStore(), all = [...new Set([first, ...projectFolders(sessions.values(), projects).map((f) => f.project)])].filter(Boolean).sort((a, b) => a.localeCompare(b));
  const [project, setProject] = useState(first), [data, setData] = useState<GuideList | null>(null), [chosen, choose] = useState(''), [error, setError] = useState(''), [, redraw] = useState(0), sheet = useRef<HTMLDivElement>(null);
  // Where the file is below the list, on a phone, it would open out of sight.
  useEffect(() => {
    const [which, edit] = chosen ? ['.which', '.edit'].map((s) => sheet.current!.querySelector(s)) : [];
    if (which && edit && edit.getBoundingClientRect().top >= which.getBoundingClientRect().bottom) edit.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  }, [chosen]);
  useEffect(() => {
    if (link !== 'online') return;
    let current = true;
    const load = () => connection.call('guides', { project }).then((d: GuideList) => { if (current) { setData(d); setError(''); } }, (e: Error) => current && setError(e.message));
    void load();
    // Somebody may have changed them in an editor meanwhile.
    addEventListener('focus', load);
    return () => { current = false; removeEventListener('focus', load); };
  }, [project, link]);
  const files = data?.files ?? [], file = files.find((f) => f.id === chosen) ?? files.find((f) => f.exists) ?? files[0];
  const group = (of: GuideFile['of'], title: string) => {
    const mine = files.filter((f) => f.of === of);
    return mine.length > 0 && (
      <section>
        <h3>{title}</h3>
        <ul>{mine.map((f) => <li key={f.id}><Row file={f} current={f === file} onChoose={() => choose(f.id)} /></li>)}</ul>
      </section>
    );
  };
  return (
    <Dialog title="Instructions for agents" onClose={onClose}>
      <div className="guides" ref={sheet}>
        <div className="which">
          {all.length > 0 && <label><span className="hidden">Project</span><select aria-label="Project" value={project} onChange={(e) => { setData(null); setProject(e.target.value); }}>{!first && <option value="">No project</option>}{all.map((p) => <option key={p} value={p}>{p}</option>)}</select></label>}
          {group('project', 'In this project')}
          {data && project && !data.folder && <p className="why">Its folder is not known yet. Start an agent in it first.</p>}
          {group('own', 'Yours, for all projects')}
        </div>
        {file ? <Editor key={file.path} project={project} folder={data!.folder} file={file} same={files.filter((f) => (f.target ?? f.path) === (file.target ?? file.path))} onSaved={setData} onDraft={() => redraw((n) => n + 1)} /> : !error && <p className="empty">{data ? 'No agent that is available here says which files it reads.' : 'Looking for the files.'}</p>}
      </div>
      <Problem>{error}</Problem>
    </Dialog>
  );
}

const readersOf = (f: GuideFile) => f.readers.filter((r) => r.read).map((r) => r.id);
function Row({ file: f, current, onChoose }: { file: GuideFile; current: boolean; onChoose: () => void }) {
  const by = readersOf(f), draft = begun.has(f.path), state = draft ? 'Not saved' : !f.exists ? (f.target ? 'Broken link' : 'Not there yet') : f.target ? `Link to ${f.target.slice(f.target.lastIndexOf('/') + 1)}` : '';
  return (
    <button type="button" aria-current={current} onClick={onChoose}>
      <span><strong>{f.name}</strong>{f.of === 'own' && <span>{agentName(f.readers[0]!.id)}</span>}{state && <small className={draft ? 'draft' : ''}>{state}</small>}</span>
      <span className="by" title={by.length ? `Read by ${list(by.map(agentName))}` : 'No agent reads it'}>{by.map((id) => <Kind key={id} id={id} size={18} />)}</span>
    </button>
  );
}

function Editor({ project, folder, file: f, same, onSaved, onDraft }: { project: string; folder: string; file: GuideFile; same: GuideFile[]; onSaved: (all: GuideList) => void; onDraft: () => void }) {
  const { sessions, adapters } = useStore(), id = useId(), field = useRef<HTMLTextAreaElement>(null);
  const [draft, setDraft] = useState(() => begun.get(f.path)), [busy, setBusy] = useState(false), [error, setError] = useState(''), [saved, setSaved] = useState(false);
  const keep = (d: { text: string; was: string } | undefined) => { if (d) begun.set(f.path, d); else begun.delete(f.path); setDraft(d); onDraft(); };
  const text = draft?.text ?? f.text, other = !!draft && draft.was !== f.version, open = f.exists || !!draft;
  const type = (now: string) => { setSaved(false); keep(now === f.text && f.exists && !other ? undefined : { text: now, was: draft?.was ?? f.version }); };
  const save = async () => {
    if (!draft || busy || other) return;
    setBusy(true);
    setError('');
    try {
      const all: GuideList = await connection.call('save_guide', { project, id: f.id, text: draft.text, was: draft.was });
      // What was typed meanwhile stays, and is a change of the new version.
      const now = begun.get(f.path), next = all.files.find((x) => x.id === f.id)!;
      keep(now && now.text !== draft.text ? { text: now.text, was: next.version } : undefined);
      onSaved(all);
      setSaved(true);
    } catch (e) {
      // Which file it is now is shown below, so nothing more has to be said.
      if (e instanceof CallError && e.code === 'changed') await connection.call('guides', { project }).then(onSaved, () => {});
      else setError((e as Error).message);
    }
    setBusy(false);
  };
  // One that is a link has the text of the other, so whoever reads that one gets it as well.
  const by = [...new Set(same.flatMap(readersOf))], not = adapters.filter((a) => a.health.ok && f.of === 'project' && !by.includes(a.id) && (f.readers.some((r) => r.id === a.id && !r.read) || (a.provider !== 'acp' && !f.readers.some((r) => r.id === a.id))));
  const notes = [...new Set(f.readers.flatMap((r) => r.note ?? []))].map((n) => { const of = f.readers.filter((r) => r.note === n); return `${of.length < f.readers.length ? `${list(of.map((r) => agentName(r.id)))}: ` : ''}${n}`; });
  // They have read it already.
  const told = [...sessions.values()].map((i) => i.session).filter((s) => by.includes(s.adapterId) && s.prompt && visible(s, 'open', '') && (f.of === 'own' || s.cwd === folder || s.cwd.startsWith(`${folder}/`)));
  return (
    <form className="edit" aria-label={f.name} onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <div className="about">
        <p className="path" title={f.path}>{f.path}</p>
        {f.target && <p className="path" title={f.target}>{icons.next}{f.target}</p>}
        <p>{by.length ? `Read by ${list(by.map(agentName))}` : 'No agent reads it at the moment'}{not.length > 0 && `, not by ${list(not.map((a) => agentName(a.id)), 'or')}`}.{f.name === 'AGENTS.md' && f.of === 'project' && ' Many other agents read it, too.'}</p>
        {notes.map((n) => <p key={n} className="why">{n}</p>)}
      </div>
      {f.locked ? <p className="why careful">{f.locked}</p> : !open ? (
        <div className="none"><p>There is no such file yet.</p><button type="button" onClick={() => { keep({ text: f.begin ?? '', was: '' }); setTimeout(() => field.current?.focus()); }}>{icons.plus}Create {f.name}</button></div>
      ) : (
        <>
          <label className="hidden" htmlFor={id}>Text of {f.name}</label>
          <LongText id={id} field={field} rows={14} spellCheck={false} data-focus="" placeholder="What every agent should know: how to build and test, and what to leave alone." value={text} onChange={(e) => type(e.target.value)}
            onKeyDown={(e) => { if ((e.metaKey || e.ctrlKey) && e.key === 's') { e.preventDefault(); void save(); } }} />
          {other && (
            <div className="confirm" role="alert">
              <p><strong>{f.version ? 'This file was changed elsewhere while you were writing.' : 'This file was removed elsewhere while you were writing.'}</strong> Nothing has been overwritten. Below, lines with − are only in the file, and lines with + only in your text.</p>
              <Diff text={lineDiff(f.text, text) || 'Both are the same.'} />
              <div className="buttons">
                <button type="button" onClick={() => keep(undefined)}>Use the file, drop mine</button>
                <button type="button" onClick={() => keep({ text, was: f.version })}>Go on with my text</button>
              </div>
            </div>
          )}
          <p className="why">Agents read it when their conversation begins.{told.length > 0 && ` ${some(told.map((s) => s.name || 'Untitled'))} ${told.length === 1 ? 'has' : 'have'} begun already, so a change reaches ${told.length === 1 ? 'it' : 'them'} only in a new conversation, for example after “Clear context”.`}</p>
          <Problem>{error}</Problem>
          <div className="buttons end">
            {saved && !draft && <span className="sent" role="status">{icons.check}Saved</span>}
            {draft && !other && <button type="button" disabled={busy} onClick={() => keep(undefined)}>{f.exists ? 'Discard changes' : 'Do not create it'}</button>}
            <button className="primary" disabled={!draft || busy || other}>{busy ? 'Saving' : f.exists ? 'Save' : 'Create'}</button>
          </div>
        </>
      )}
    </form>
  );
}
