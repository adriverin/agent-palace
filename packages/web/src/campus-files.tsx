// A campus as a file: made by the daemon, looked through by the user, and saved by the browser.
// An import goes the other way: the daemon says what is in the file, and the user what it means here.
import { useId, useMemo, useRef, useState } from 'react';
import { generate, type CampusCheck, type CampusExport, type CampusLevel, type CampusMap, type World } from '@acc/campus/world';
import { Problem, useActs, useAction, useStore } from './bits.tsx';
import { MiniMap } from './campus-controls.tsx';
import { connection } from './connection.ts';
import { icons } from './icons.tsx';
import { ModelField } from './models.tsx';
import { agentName } from './model.ts';
import { FolderInput } from './new-project.tsx';

const levels: [CampusLevel, string, string][] = [
  ['blueprint', 'Blueprint', 'The places, the tasks, and which kind of agent works where.'],
  ['template', 'Template', 'Also prompts, models, names of tools, and what comes after what.'],
  ['snapshot', 'Snapshot', 'Also how far everything is, summaries, and the conversations that are still there.'],
];
const some = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;
const Notes = ({ lines }: { lines: string[] }) => (lines.length ? <ul className="campus-notes">{lines.map((s, i) => <li key={i}>{s}</li>)}</ul> : null);

// The window in which one chooses where to save. Not in every browser. A download by link would need an address of the
// kind that the rules for this page forbid (`wire.ts`), or a second way out of the app that is not encrypted.
type Picker = (o: { suggestedName: string }) => Promise<FileSystemFileHandle>;
const picker = (window as Window & { showSaveFilePicker?: Picker }).showSaveFilePicker;

export function Export({ world }: { world: World }) {
  const [level, pick] = useState<CampusLevel>('blueprint'), [names, keep] = useState(false), [project, choose] = useState('');
  const [made, set] = useState<CampusExport>(), [done, say] = useState(''), { run, busy, error } = useAction();
  const text = made ? `${JSON.stringify(made.file, null, 2)}\n` : '', name = `${project || 'campus'}-${level}.json`;
  const save = () => void run(async () => {
    try {
      const out = await (await picker!.call(window, { suggestedName: name })).createWritable();
      await out.write(text);
      await out.close();
      say('Saved.');
    } catch (e) { if ((e as Error).name !== 'AbortError') throw e; }
  });
  return <>
    <p className="why">A file with your campus, to keep in Git, to share, or to start another one from. Accounts and settings are never in it. What looks like a folder, a password or your name is masked, but no filter finds everything, so read the file before you share it.</p>
    <fieldset disabled={busy} className="campus-export" onChange={() => { set(undefined); say(''); }}>
      <legend>What is in it</legend>
      {levels.map(([key, name, about]) => <label key={key} className="option"><input type="radio" name="level" checked={level === key} onChange={() => pick(key)} /><span>{name}<small>{about}</small></span></label>)}
      <label>Projects<select value={project} onChange={(e) => choose(e.target.value)}>
        <option value="">All projects</option>
        {[...new Set(world.buildings.flatMap((b) => (b.project && !b.archived ? [b.project] : [])))].sort().map((p) => <option key={p}>{p}</option>)}
      </select></label>
      <label className="option"><input type="checkbox" checked={names} onChange={(e) => keep(e.target.checked)} /><span>With the names of the agents<small>The name of an agent is often the beginning of its prompt, so it can say more than you want.</small></span></label>
    </fieldset>
    {!made ? <div className="buttons end"><button className="primary" disabled={busy} onClick={() => void run(async () => {
      set(await connection.call('campus_export', { level, keepNames: names, ...(project ? { projects: [project] } : {}) }));
    })}>{busy ? 'Making the file' : 'Make the file'}</button></div> : <>
      <p><strong>{some(made.file.projects.length, 'project')}, {some(made.file.agents.length, 'agent')}</strong></p>
      {made.left.length > 0 && <div><strong>Left out or masked</strong><Notes lines={made.left} /></div>}
      <details open={!picker}><summary>Read the file</summary><textarea aria-label="The file" readOnly rows={8} value={text} onFocus={(e) => e.target.select()} /></details>
      <p>{made.file.level === 'blueprint' ? <><strong>Has only names, signs and descriptions of tasks.</strong> Look through them before you give it to somebody.</>
        : <><strong>Read it before you give it to somebody.</strong> It has prompts{made.file.level === 'snapshot' && ', summaries and conversations'} in it. Only what looks like a password, a key, an address or a folder was masked. The name of a customer, or a password within a sentence, can still be there.</>}</p>
      <div className="buttons end">
        {done && <span className="why" role="status">{done}</span>}
        <button disabled={busy} onClick={() => void run(async () => { await navigator.clipboard.writeText(text); say('Copied.'); })}>Copy</button>
        {picker && <button disabled={busy} className="primary" onClick={save}>Save as…</button>}
      </div>
      {!picker && <p className="why">This browser cannot save it by itself. Copy it into a file that ends in .json, or do this in Chrome.</p>}
    </>}
    <Problem>{error}</Problem>
  </>;
}

/** The most that a page can send at once, with some room for what goes around the file. */
const largest = 4 * 1024 * 1024 - 65536;

interface Checked { name: string; file: unknown; report: CampusCheck }
export function Import({ close }: { close: () => void }) {
  const [checked, set] = useState<Checked>(), { run, busy, error } = useAction(), input = useRef<HTMLInputElement>(null);
  const check = (from?: File) => {
    if (!from) return;
    set(undefined);
    void run(async () => {
      let file: unknown;
      try { file = JSON.parse(await from.text()); } catch { throw new Error('This is not a campus file: it is not JSON.'); }
      if (new TextEncoder().encode(JSON.stringify(file)).length > largest) throw new Error('This file is too large. A campus file has 4 MB at most.');
      set({ name: from.name, file, report: await connection.call('campus_check', { file }) });
    });
  };
  const wrong = checked?.report.problems ?? [];
  return <>
    <p className="why">Adds the buildings, tasks and agents of a campus file to yours. The agents arrive as cards that have not started, and only you can start them.</p>
    <div className="row">
      <button type="button" disabled={busy} onClick={() => input.current?.click()}>{icons.folder}{checked ? 'Choose another file' : 'Choose a file'}</button>
      <span className="why" role="status">{busy ? 'Looking through it' : checked?.name}</span>
      <input ref={input} className="hidden" tabIndex={-1} type="file" aria-label="Campus file" accept=".json,application/json" onChange={(e) => { check(e.target.files?.[0]); e.target.value = ''; }} />
    </div>
    <Problem>{error || wrong.join('\n')}</Problem>
    {checked && !wrong.length && <Preview key={checked.name} {...checked} close={close} />}
  </>;
}

/** What is in the file, and what the user has to say about it. */
function Preview({ file, report, close }: Checked & { close: () => void }) {
  const { adapters } = useStore(), { go } = useActs(), { run, busy, error } = useAction(), id = useId();
  const [result, set] = useState<{ projects: string[]; planned: number }>();
  const [projects, setProjects] = useState(() => report.projects.map((p) => ({ from: p.name, name: p.suggested, folder: '', take: true })));
  const [agents, setAgents] = useState<Record<string, string>>(() => Object.fromEntries(report.agents.map((a) => [a.id, a.suggested ?? ''])));
  const [models, setModels] = useState<Record<string, string>>(() => Object.fromEntries(report.models.map((m) => [m.id, m.id])));
  const world = useMemo(() => report.preview && generate(report.preview), [report]);
  const taken = projects.filter((p) => p.take);
  const submit = () => void run(async () => {
    const map: CampusMap = { projects: Object.fromEntries(taken.map((p) => [p.from, { name: p.name.trim(), folder: p.folder.trim() }])), agents, models };
    set(await connection.call('campus_import', { file, map }));
  });
  if (result) return (
    <div className="row">{icons.check}<p role="status">{result.projects.join(', ')} {result.projects.length === 1 ? 'is' : 'are'} here now, with {some(result.planned, 'card')} to start when you want. Nothing has started.</p>
      {result.projects[0] !== undefined && <button className="primary" onClick={() => { close(); go(result.projects[0]!); }}>Go there</button>}</div>
  );
  return (
    <form className="campus-import" onSubmit={(e) => { e.preventDefault(); submit(); }}>
      {world && <MiniMap world={world} names />}
      <Notes lines={report.notes} />
      {projects.map((p, i) => {
        const about = report.projects[i]!, change = (what: Partial<typeof p>) => setProjects(projects.map((x, n) => (n === i ? { ...x, ...what } : x)));
        return (
          <fieldset key={p.from} className="campus-mapping" disabled={busy}>
            <label className="option"><input type="checkbox" checked={p.take} onChange={(e) => change({ take: e.target.checked })} /><span>{p.from}<small>{some(about.tasks, 'task')}, {some(about.agents, 'agent')}</small></span></label>
            {p.take && <>
              <label>Name here<input type="text" required value={p.name} onChange={(e) => change({ name: e.target.value })} />{about.taken && <small>You have a project called “{p.from}” already, so this one needs another name.</small>}</label>
              <div className="folder-field"><label htmlFor={`${id}-${i}`}>Folder here</label><FolderInput id={`${id}-${i}`} value={p.folder} onChange={(folder) => change({ folder })} /></div>
            </>}
          </fieldset>
        );
      })}
      {report.agents.map((a) => (
        <label key={a.id}>Who works as “{a.id}” ({some(a.count, 'agent')})
          <select required disabled={busy} value={agents[a.id]} onChange={(e) => setAgents({ ...agents, [a.id]: e.target.value })}>
            <option value="">Choose one of yours</option>{adapters.map((x) => <option key={x.id} value={x.id}>{agentName(x.id)}</option>)}
          </select>
        </label>
      ))}
      {report.models.map((m) => <ModelField key={m.id} label={`Model in place of “${m.id}”`} agent={agents[m.agent] ?? ''} value={models[m.id] ?? ''} onChange={(to) => setModels({ ...models, [m.id]: to })} />)}
      <p className="why">Read the prompts before you start one. Someone else may have written them.</p>
      <Problem>{error}</Problem>
      <div className="buttons end"><button className="primary" disabled={busy || !taken.length}>{busy ? 'Importing' : 'Import'}</button></div>
    </form>
  );
}
