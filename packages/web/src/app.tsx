import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { usePlace } from './address.ts';
import { ActsContext, Clock, IconButton, useMedia, useStore, type Acts, type Where } from './bits.tsx';
import { connection, here } from './connection.ts';
import { LeadSheet, PastConversations, SettingsSheet, TaskSheet, wantsNotice } from './dialogs.tsx';
import { Dock } from './dock.tsx';
import { Door } from './door.tsx';
import { Guide } from './guide.tsx';
import { Hub, icons } from './icons.tsx';
import { Inbox } from './inbox.tsx';
import { Launch } from './launch.tsx';
import { Limits } from './limits.tsx';
import { projectOf, sortInbox, storedProject, type Target } from './model.ts';
import { ThenSheet } from './next.tsx';
import { PhoneSheet } from './phone.tsx';
import { Panel, type Tab } from './panel.tsx';
import { ProjectMenu, Projects } from './projects.tsx';
import { useWidth } from './resize.tsx';
import { SubtaskSheet } from './subtasks.tsx';
import { Stage, type View } from './stage.tsx';

type Sheet = { kind: 'launch'; where?: Where } | { kind: 'plan'; key: string } | { kind: 'then'; from: string; to: string } | { kind: 'task'; project: string; name?: string; onCreated?: (name: string) => void } | { kind: 'subtask'; project: string; name: string; id?: string } | { kind: 'lead'; directs?: string; prompt?: string } | { kind: 'past' } | { kind: 'settings' } | { kind: 'phone' } | { kind: 'guide' };

export function App() {
  const state = useStore();
  const [place, move] = usePlace(), { project, agent: selected } = place;
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [tab, setTab] = useState<Tab>('conversation');
  const [view, setView] = useState<View>(() => {
    const saved = localStorage.getItem('acc-view');
    return saved === 'list' || saved === 'kanban' ? saved : 'canvas';
  });
  const [shut, setShut] = useState(() => localStorage.getItem('acc-side') === 'closed');
  const [to, setTo] = useState<Target[] | null>(null);
  const [focus, setFocus] = useState(0);
  // On a small screen, the canvas would leave no room to scroll the page.
  const small = useMedia('(max-width: 760px)'), narrow = useMedia('(max-width: 1240px)');
  const app = useRef<HTMLDivElement>(null);
  const width = useWidth(app, tab);

  const now = useRef(place);
  now.current = place;
  const go = useCallback((name: string | null) => {
    if (name !== null) localStorage.setItem('acc-project', name);
    move({ project: name, agent: null });
  }, [move]);
  const open = useCallback((key: string | null, show: Tab = 'conversation') => {
    const s = key ? connection.getState().sessions.get(key)?.session : undefined, at = now.current.project;
    // The canvas follows to the project of the agent, but never away from all projects.
    move({ project: at !== null && s && s.directs === null ? projectOf(s) : at, agent: key });
    setTab(show);
  }, [move]);
  const acts = useMemo((): Acts => ({
    open, go,
    write: (t) => { setTo(t); setFocus((n) => n + 1); },
    launch: (where) => {
      // The project in view, else the one of the open agent, else the last one that was in view.
      const s = connection.getState().sessions.get(now.current.agent ?? '')?.session, last = localStorage.getItem('acc-project');
      const name = now.current.project ?? (s && s.directs === null ? projectOf(s) : last);
      if (where && connection.getState().older) delete where.after;
      setSheet({ kind: 'launch', ...(where ? { where } : name !== null ? { where: { project: storedProject(name) } } : {}) });
    },
    plan: (key) => setSheet({ kind: 'plan', key }),
    then: (ends) => setSheet({ kind: 'then', ...ends }),
    lead: (o) => setSheet({ kind: 'lead', ...(now.current.project ? { directs: storedProject(now.current.project) } : {}), ...o }),
    subtask: (of) => setSheet({ kind: 'subtask', ...of }),
    task: (of) => setSheet({ kind: 'task', ...of }),
  }), [open, go]);
  const { blocking, results } = sortInbox([...state.inbox.values()]), waiting = blocking.length;

  useEffect(() => localStorage.setItem('acc-side', shut ? 'closed' : 'open'), [shut]);
  useEffect(() => void (document.title = `${waiting ? `(${waiting}) ` : ''}Control Centre`), [waiting]);
  useEffect(() => {
    const keys = (e: KeyboardEvent) => {
      if (document.querySelector('dialog[open]')) return;
      if (e.key === 'Escape' && now.current.agent) open(null);
      if (e.key.toLowerCase() === 'k' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); setFocus((n) => n + 1); }
      // Not with Ctrl, which moves the cursor in a text on a Mac.
      if (e.key.toLowerCase() === 'b' && e.metaKey && !e.shiftKey && !e.altKey) { e.preventDefault(); setShut((s) => !s); }
    };
    addEventListener('keydown', keys);
    return () => removeEventListener('keydown', keys);
  }, [open]);
  useEffect(() => {
    connection.onOpened = (i) => {
      if (!wantsNotice() || !document.hidden) return;
      const n = new Notification(i.title, { body: connection.getState().sessions.get(i.sessionKey)?.session.name ?? '', tag: i.key });
      n.onclick = () => (window.focus(), open(i.sessionKey), n.close());
    };
  }, [open]);
  // The keyboard of a phone covers the page instead of making it smaller.
  useEffect(() => {
    const v = window.visualViewport;
    if (!small || !v) return;
    const fit = () => { app.current?.style.setProperty('--screen', `${v.height}px`); if (v.offsetTop) scrollTo(0, 0); };
    fit();
    v.addEventListener('resize', fit);
    return () => { v.removeEventListener('resize', fit); app.current?.style.removeProperty('--screen'); };
  }, [small, state.link === 'locked']);

  if (state.link === 'locked') return <Door />;
  const item = selected ? state.sessions.get(selected) : undefined, away = state.link !== 'online', done = () => setSheet(null);
  // Until someone is chosen, a message goes to the orchestrator, if there is one.
  const lead = [...state.sessions.values()].filter((i) => i.session.directs !== null && i.session.taskState !== 'done').sort((a, b) => b.session.lastEventAt - a.session.lastEventAt)[0];
  const receivers = to?.filter((t) => t === 'all' || /^(project|task):/.test(t) || state.sessions.has(t)) ?? [];
  const choose = (v: View) => { localStorage.setItem('acc-view', v); setView(v); };
  // On a phone, what needs the user is on the first page, and each project has its own.
  const inbox = waiting + results.length > 0 && !(small && project !== null), side = !small && !shut;
  const planned = sheet?.kind === 'plan' ? state.planned.get(sheet.key) : undefined;
  // The button in the column goes with it, so the one that brings it back is next.
  const toggle = () => { setShut(!shut); app.current?.querySelector<HTMLElement>('.topbar .icon')?.focus(); };
  return (
    <Clock>
      <ActsContext value={acts}>
        <div ref={app} className={`app ${item ? 'with-panel' : ''} ${side ? '' : 'wide'} ${width.set ? 'sized' : ''}`}>
          <header className="topbar">
            {!small && <IconButton className={shut && waiting ? 'waits' : ''} label={shut ? `Show projects and inbox${waiting ? `, ${waiting} waiting for you` : ''}` : 'Hide projects and inbox'} title={`${shut ? 'Show' : 'Hide'} projects and inbox (⌘B)`} aria-expanded={!shut} onClick={toggle}>{icons.side}{shut && waiting > 0 && <span className="badge-count">{waiting}</span>}</IconButton>}
            <h1><Hub size={26} /><span>Control Centre</span></h1>
            {!side && <ProjectMenu project={project} count={small} />}
            <span className="spring" />
            <span className="tools">
              <IconButton label="How it works" onClick={() => setSheet({ kind: 'guide' })}>{icons.info}</IconButton>
              {here && <IconButton label="Open on a phone" disabled={away} onClick={() => setSheet({ kind: 'phone' })}>{icons.phone}</IconButton>}
              <IconButton label="Past conversations" disabled={away} onClick={() => setSheet({ kind: 'past' })}>{icons.past}</IconButton>
              <IconButton label="Settings" disabled={away} onClick={() => setSheet({ kind: 'settings' })}>{icons.settings}</IconButton>
              <button className="primary" aria-label="New agent" disabled={away} onClick={() => acts.launch()}>{icons.plus}<span>New agent</span></button>
            </span>
          </header>
          {state.link === 'offline' && <p className="banner" role="alert">{here ? <>Not connected to the background process. What you see may be out of date. Trying again; if it was stopped, run <code>npm start</code>.</> : 'Not connected to your Mac. Trying again. It has to be awake and on the same network.'}</p>}
          {state.supportsSubtasks === false && !state.older && !away && <p className="banner calm" role="status">Restart Control Centre with <code>npm start</code> to enable subtasks.</p>}
          {state.older && !away && <p className="banner calm" role="status">There is a new version. Agents can be planned once Control Centre is started again: press Ctrl+C where it runs, then run <code>npm start</code>. Everything else works as before.</p>}
          <main inert={state.link === 'offline'}>
            {side ? <div className="side"><h2>Projects<button className="link" title="Hide this column (⌘B)" onClick={toggle}>{icons.side}Hide</button></h2><Projects project={project} />{inbox && <Inbox />}<Limits /></div> : small && inbox && <Inbox />}
            {small && project === null && !item && <Limits />}
            {!(narrow && item) && (
              <div className="middle">
                <Stage project={project} view={view} {...(small ? {} : { onView: choose })} selected={selected} />
                {state.sessions.size > 0 && <Dock to={receivers.length ? receivers : lead ? [lead.session.key] : []} onTo={setTo} focus={focus} />}
              </div>
            )}
            {item && <Panel key={item.session.key} item={item} tab={tab} onTab={setTab} onClose={() => open(null)}>{!small && (!narrow || side) && width.handle}</Panel>}
          </main>
          {sheet?.kind === 'launch' && <Launch {...(sheet.where ? { where: sheet.where } : {})} onClose={done} />}
          {planned && <Launch key={planned.key} planned={planned} onClose={done} />}
          {sheet?.kind === 'then' && <ThenSheet from={sheet.from} to={sheet.to} onClose={done} />}
          {sheet?.kind === 'subtask' && <SubtaskSheet {...sheet} onClose={done} />}
          {sheet?.kind === 'task' && <TaskSheet project={sheet.project} name={sheet.name ?? ''} onCreated={sheet.onCreated} onClose={done} />}
          {sheet?.kind === 'lead' && <LeadSheet directs={sheet.directs ?? ''} prompt={sheet.prompt ?? ''} onClose={done} />}
          {sheet?.kind === 'past' && <PastConversations onClose={done} />}
          {sheet?.kind === 'settings' && <SettingsSheet onClose={done} />}
          {sheet?.kind === 'phone' && <PhoneSheet onClose={done} />}
          {sheet?.kind === 'guide' && <Guide onClose={done} />}
        </div>
      </ActsContext>
    </Clock>
  );
}
