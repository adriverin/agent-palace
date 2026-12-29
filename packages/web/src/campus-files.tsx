// A campus as a file: made by the daemon, looked through by the user, and saved by the browser.
// An import goes the other way: the daemon says what is in the file, and the user what it means here.
import { useId, useMemo, useRef, useState } from 'react';
import { generate, type CampusCheck, type CampusExport, type CampusLevel, type CampusMap, type TownPlace } from '@acc/campus/world';
import { Problem, useActs, useAction, useStore } from './bits.tsx';
import { MiniMap } from './campus-controls.tsx';
import { connection } from './connection.ts';
import { icons } from './icons.tsx';
import { ModelField } from './models.tsx';
import { agentName } from './model.ts';
import { FolderInput } from './new-project.tsx';

const levels: [CampusLevel, string, string][] = [
  ['blueprint', 'Blueprint', 'Places, tasks and kinds of agents.'],
  ['template', 'Template', 'Also prompts, models, tools and the order of agents.'],
  ['snapshot', 'Snapshot', 'Also progress, summaries and conversations.'],
];
const some = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;
const Notes = ({ lines }: { lines: string[] }) => (lines.length ? <ul className="campus-notes">{lines.map((s, i) => <li key={i}>{s}</li>)}</ul> : null);

// The window in which one chooses where to save. Not in every browser. A download by link would need an address of the
// kind that the rules for this page forbid (`wire.ts`), or a second way out of the app that is not encrypted.
type Picker = (o: { suggestedName: string }) => Promise<FileSystemFileHandle>;
const picker = (window as Window & { showSaveFilePicker?: Picker }).showSaveFilePicker;

export function Export({ towns }: { /** All that are on the campus. */ towns: TownPlace[] }) {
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
    <p className="why">Accounts and settings are never in the file. Folders, passwords and your name are masked, but no filter finds everything: read the file before you share it.</p>
    <fieldset disabled={busy} className="campus-export" onChange={() => { set(undefined); say(''); }}>
      <legend>Contents</legend>
      {levels.map(([key, name, about]) => <label key={key} className="option"><input type="radio" name="level" checked={level === key} onChange={() => pick(key)} /><span>{name}<small>{about}</small></span></label>)}
      <label>Projects<select value={project} onChange={(e) => choose(e.target.value)}>
        <option value="">All projects</option>
        {towns.filter((t) => t.project).map((t) => <option key={t.id}>{t.project}</option>)}
      </select></label>
      <label className="option"><input type="checkbox" checked={names} onChange={(e) => keep(e.target.checked)} /><span>Names of agents<small>Often the beginning of a prompt, so they can say more than you want.</small></span></label>
    </fieldset>
    {!made ? <div className="buttons end"><button className="primary" disabled={busy} onClick={() => void run(async () => {
      set(await connection.call('campus_export', { level, keepNames: names, ...(project ? { projects: [project] } : {}) }));
    })}>{busy ? 'Creating' : 'Create file'}</button></div> : <>
      <p><strong>{some(made.file.projects.length, 'project')}, {some(made.file.agents.length, 'agent')}</strong></p>
      {made.left.length > 0 && <div><strong>Left out or masked</strong><Notes lines={made.left} /></div>}
      <details open={!picker}><summary>Read the file</summary><textarea aria-label="The file" readOnly rows={8} value={text} onFocus={(e) => e.target.select()} /></details>
      <p>{made.file.level === 'blueprint' ? <><strong>Only names, signs and task descriptions.</strong> Check them before you share it.</>
        : <><strong>Read it before you share it.</strong> It has prompts{made.file.level === 'snapshot' && ', summaries and conversations'} in it. Passwords, keys, addresses and folders were masked where they were found. A customer’s name, or a password within a sentence, can still be there.</>}</p>
      <div className="buttons end">
        {done && <span className="why" role="status">{done}</span>}
        <button disabled={busy} onClick={() => void run(async () => { await navigator.clipboard.writeText(text); say('Copied.'); })}>Copy</button>
        {picker && <button disabled={busy} className="primary" onClick={save}>Save as…</button>}
      </div>
      {!picker && <p className="why">This browser cannot save files. Copy it into a .json file, or use Chrome.</p>}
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
      if (new TextEncoder().encode(JSON.stringify(file)).length > largest) throw new Error('This file is too large (4 MB at most).');
      set({ name: from.name, file, report: await connection.call('campus_check', { file }) });
    });
  };
  const wrong = checked?.report.problems ?? [];
  return <>
    <p className="why">Adds its projects, tasks and agents to yours. No agent starts until you start it.</p>
    <div className="row">
      <button type="button" disabled={busy} onClick={() => input.current?.click()}>{icons.folder}Choose file</button>
      <span className="why" role="status">{busy ? 'Checking' : checked?.name}</span>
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
    <div className="row">{icons.check}<p role="status">{result.projects.join(', ')} imported, with {some(result.planned, 'card')}. Nothing has started.</p>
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
              <label>Name<input type="text" required value={p.name} onChange={(e) => change({ name: e.target.value })} />{about.taken && <small>“{p.from}” exists already, so this needs another name.</small>}</label>
              <div className="folder-field"><label htmlFor={`${id}-${i}`}>Folder</label><FolderInput id={`${id}-${i}`} value={p.folder} onChange={(folder) => change({ folder })} /></div>
            </>}
          </fieldset>
        );
      })}
      {report.agents.map((a) => (
        <label key={a.id}>Agent for “{a.id}” ({some(a.count, 'agent')})
          <select required disabled={busy} value={agents[a.id]} onChange={(e) => setAgents({ ...agents, [a.id]: e.target.value })}>
            <option value="">Choose…</option>{adapters.map((x) => <option key={x.id} value={x.id}>{agentName(x.id)}</option>)}
          </select>
        </label>
      ))}
      {report.models.map((m) => <ModelField key={m.id} label={`Model for “${m.id}”`} agent={agents[m.agent] ?? ''} value={models[m.id] ?? ''} onChange={(to) => setModels({ ...models, [m.id]: to })} />)}
      <p className="why">Read each prompt before you start it. Someone else may have written it.</p>
      <Problem>{error}</Problem>
      <div className="buttons end"><button className="primary" disabled={busy || !taken.length}>{busy ? 'Importing' : 'Import'}</button></div>
    </form>
  );
}
