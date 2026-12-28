import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { usePlace } from './address.ts';
import { ActsContext, Clock, IconButton, useMedia, useStore, type Acts, type Where } from './bits.tsx';
import { connection, here } from './connection.ts';
import { LeadSheet, PastConversations, SettingsSheet, TaskSheet, wantsNotice } from './dialogs.tsx';
import { Dock } from './dock.tsx';
import { Door } from './door.tsx';
import { moveDraft } from './drafts.ts';
import { Guide } from './guide.tsx';
import { Hub, icons } from './icons.tsx';
import { Inbox } from './inbox.tsx';
import { Launch } from './launch.tsx';
import { Limits } from './limits.tsx';
import { chatScope, chatTarget, isLead, isWorker, projectOf, sortInbox, storedProject, type Item, type Target } from './model.ts';
import { More } from './more.tsx';
import { NewProject } from './new-project.tsx';
import { ThenSheet } from './next.tsx';
import { PhoneSheet } from './phone.tsx';
import { Panel, type Tab } from './panel.tsx';
import { PlannedPanel } from './planned.tsx';
import { Projects, ProjectTitle } from './projects.tsx';
import { useWidth } from './resize.tsx';
import { Stage, type View } from './stage.tsx';

/** What the column at the side shows. */
type Part = 'projects' | 'notifications';
type Sheet = { kind: 'launch'; where?: Where } | { kind: 'then'; from: string; to: string } | { kind: 'task'; project: string; name?: string; onCreated?: (name: string) => void } | { kind: 'lead'; directs?: string; prompt?: string } | { kind: 'project'; name?: string } | { kind: 'past' } | { kind: 'settings' } | { kind: 'phone' } | { kind: 'guide' };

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
  const [part, setPart] = useState<Part>(() => (localStorage.getItem('acc-part') === 'notifications' ? 'notifications' : 'projects'));
  const [bar, setBar] = useState<HTMLElement | null>(null);
  const [to, setTo] = useState<Target[] | null>(null);
  const [focus, setFocus] = useState(0);
  /** The conversation about a project is unfolded above the message bar. */
  const [talk, setTalk] = useState(false);
  // On a small screen, the canvas would leave no room to scroll the page.
  const small = useMedia('(max-width: 760px)'), narrow = useMedia('(max-width: 1240px)');
  const app = useRef<HTMLDivElement>(null);
  const width = useWidth(app, tab);

  const now = useRef({ ...place, talk });
  now.current = { ...place, talk };
  const go = useCallback((name: string | null) => {
    if (name !== null) localStorage.setItem('acc-project', name);
    move({ project: name, agent: null });
    // The bar talks about what is in view.
    setTalk(false);
    setTo((t) => (t && chatScope(t) !== null ? null : t));
  }, [move]);
  const open = useCallback((key: string | null, show: Tab = 'conversation', aside = false) => {
    const { sessions, planned } = connection.getState(), i = key ? sessions.get(key) : undefined, later = key ? planned.get(key) : undefined, s = i?.session, at = now.current.project;
    if (s?.chat && !aside) {
      setTo([chatTarget(s.directs ?? '')]);
      setTalk(true);
      return move({ project: at, agent: null }); // on a small screen, the panel would hide it
    }
    // It is at one place or the other. Else the first Escape would close the one that cannot be seen.
    if (s?.chat) setTalk(false);
    // The canvas follows to the project of the agent, but never away from all projects.
    move({ project: at === null ? at : i && isWorker(i) ? projectOf(i.session) : later ? projectOf(later) : at, agent: key });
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
    then: (ends) => setSheet({ kind: 'then', ...ends }),
    lead: (o) => setSheet({ kind: 'lead', ...(now.current.project ? { directs: storedProject(now.current.project) } : {}), ...o }),
    task: (of) => setSheet({ kind: 'task', ...of }),
    project: (name) => setSheet({ kind: 'project', ...(name ? { name } : {}) }),
  }), [open, go]);
  const { blocking, results } = sortInbox([...state.inbox.values()]), waiting = blocking.length;

  useEffect(() => localStorage.setItem('acc-side', shut ? 'closed' : 'open'), [shut]);
  useEffect(() => void (document.title = `${waiting ? `(${waiting}) ` : ''}Control Centre`), [waiting]);
  useEffect(() => {
    const keys = (e: KeyboardEvent) => {
      if (document.querySelector('dialog[open], :popover-open')) return;
      if (e.key === 'Escape' && now.current.talk) return setTalk(false);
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
  // A card that is open stays open when its agent starts.
  useEffect(() => {
    connection.onBecame = (from, to) => {
      moveDraft(from, to);
      if (now.current.agent !== from) return;
      move({ project: now.current.project, agent: to });
      setTab('conversation');
    };
  }, [move]);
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
  const item = selected ? state.sessions.get(selected) : undefined, card = selected && !item ? state.planned.get(selected) : undefined, opened = !!(item || card), away = state.link !== 'online', done = () => setSheet(null);
  // Until someone is chosen, a message is about what is in view. An orchestrator for that gets it, if there is one.
  const scope = storedProject(project ?? ''), directs = (i: Item) => i.session.directs === scope || !i.session.directs || !state.supportsChat;
  const lead = [...state.sessions.values()].filter((i) => isLead(i) && directs(i) && i.session.taskState !== 'done').sort((a, b) => b.session.lastEventAt - a.session.lastEventAt)[0];
  const usual = lead ? [lead.session.key] : state.supportsChat ? [chatTarget(scope)] : [];
  const receivers = to?.filter((t) => t === 'all' || /^(project|task|chat):/.test(t) || state.sessions.has(t)) ?? [];
  const turn = (p: Part) => { localStorage.setItem('acc-part', p); setPart(p); };
  const choose = (v: View) => { localStorage.setItem('acc-view', v); setView(v); };
  // On a phone, what needs the user is on the first page, and each project has its own.
  const inbox = small && project === null && waiting + results.length > 0, side = !small && !shut;
  // The column lies over a canvas, which has room to spare, but stands beside a list.
  const over = !small && project !== null && view === 'canvas' && !(narrow && opened);
  return (
    <Clock>
      <ActsContext value={acts}>
        <div ref={app} className={`app ${opened ? 'with-panel' : ''} ${side && !over ? '' : 'wide'} ${over ? 'over' : ''} ${width.set ? 'sized' : ''}`}>
          <header className="topbar">
            {!small && <IconButton className={shut && waiting ? 'waits' : ''} label={shut ? `Show projects and notifications${waiting ? `, ${waiting} waiting for you` : ''}` : 'Hide projects and notifications'} title={`${shut ? 'Show' : 'Hide'} projects and notifications (⌘B)`} aria-expanded={!shut} onClick={() => setShut(!shut)}>{icons.side}{shut && waiting > 0 && <span className="badge-count">{waiting}</span>}</IconButton>}
            <h1 title="Control Centre"><Hub size={24} /><span className="hidden">Control Centre</span></h1>
            <ProjectTitle project={project} drops={!side} count={small} />
            {small ? <span className="spring" /> : <div className="bar-slot" ref={setBar} inert={state.link === 'offline'} />}
            <More choices={[
              { label: 'Past conversations', icon: icons.past, disabled: away, run: () => setSheet({ kind: 'past' }) },
              ...(here ? [{ label: 'Open on a phone', icon: icons.phone, disabled: away, run: () => setSheet({ kind: 'phone' }) }] : []),
              { label: 'Settings', icon: icons.settings, disabled: away, run: () => setSheet({ kind: 'settings' }) },
              { label: 'How it works', icon: icons.info, run: () => setSheet({ kind: 'guide' }) },
            ]} />
            <button className="primary" aria-label="New agent" disabled={away} onClick={() => acts.launch()}>{icons.plus}<span>New agent</span></button>
          </header>
          {state.link === 'offline' && <p className="banner" role="alert">{here ? <>Not connected to the background process. What you see may be out of date. Trying again; if it was stopped, run <code>npm start</code>.</> : 'Not connected to your Mac. Trying again. It has to be awake, and this device on the same network or, like the Mac, connected to Tailscale.'}</p>}
          {state.startsSubtasks === false && !state.older && !away && <p className="banner calm" role="status">There is a new version. Subtasks can be seen and started once Control Centre is started again: press Ctrl+C where it runs, then run <code>npm start</code>.</p>}
          {state.older && !away && <p className="banner calm" role="status">There is a new version. Agents can be planned once Control Centre is started again: press Ctrl+C where it runs, then run <code>npm start</code>. Everything else works as before.</p>}
          <main inert={state.link === 'offline'}>
            {side && (
              <div className="side">
                <div className="segments" role="group" aria-label="In this column">
                  <button aria-pressed={part === 'projects'} onClick={() => turn('projects')}>Projects</button>
                  <button aria-pressed={part === 'notifications'} onClick={() => turn('notifications')}>Notifications<span aria-live="polite">{waiting > 0 ? <span className="badge-count">{waiting}<span className="hidden"> waiting for you</span></span> : results.length > 0 && <span className="n">{results.length}</span>}</span></button>
                </div>
                {part === 'projects' ? <Projects project={project} /> : <Inbox />}
                <Limits />
              </div>
            )}
            {inbox && <Inbox />}
            {small && project === null && !opened && <Limits />}
            {!(narrow && opened) && (
              <div className="middle">
                <Stage project={project} view={view} {...(small ? {} : { onView: choose, bar })} covered={side} selected={selected} />
                {state.sessions.size + state.projects.length > 0 && <Dock to={receivers.length ? receivers : usual} onTo={setTo} focus={focus} scope={scope} talk={talk} onTalk={setTalk} aside={selected} />}
              </div>
            )}
            {item && <Panel key={item.session.key} item={item} tab={tab} onTab={setTab} onClose={() => open(null)}>{!small && (!narrow || side) && width.handle}</Panel>}
            {card && <PlannedPanel key={card.key} planned={card} onClose={() => open(null)}>{!small && (!narrow || side) && width.handle}</PlannedPanel>}
          </main>
          {sheet?.kind === 'launch' && <Launch {...(sheet.where ? { where: sheet.where } : {})} onClose={done} />}
          {sheet?.kind === 'then' && <ThenSheet from={sheet.from} to={sheet.to} onClose={done} />}
          {sheet?.kind === 'task' && <TaskSheet project={sheet.project} name={sheet.name ?? ''} onCreated={sheet.onCreated} onClose={done} />}
          {sheet?.kind === 'lead' && <LeadSheet directs={sheet.directs ?? ''} prompt={sheet.prompt ?? ''} onClose={done} />}
          {sheet?.kind === 'project' && <NewProject {...(sheet.name ? { name: sheet.name } : {})} onClose={done} />}
          {sheet?.kind === 'past' && <PastConversations onClose={done} />}
          {sheet?.kind === 'settings' && <SettingsSheet onClose={done} />}
          {sheet?.kind === 'phone' && <PhoneSheet onClose={done} />}
          {sheet?.kind === 'guide' && <Guide onClose={done} />}
        </div>
      </ActsContext>
    </Clock>
  );
}
