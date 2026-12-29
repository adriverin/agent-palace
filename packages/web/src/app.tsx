import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { rememberPlace, usePlace } from './address.ts';
import { ActsContext, Clock, IconButton, useMedia, useStore, type Acts, type Where } from './bits.tsx';
import type { CampusProps, Turn } from './campus.tsx';
import { connection, here } from './connection.ts';
import { LeadSheet, PastConversations, SettingsSheet, TaskSheet, wantsNotice } from './dialogs.tsx';
import { Dock } from './dock.tsx';
import { Door } from './door.tsx';
import { begun, draftOf, moveDraft } from './drafts.ts';
import { GuidesSheet } from './guides.tsx';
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

/** With its engine it is a file of its own, which is fetched when the campus is opened for the first time. */
const bundle = '/campus.js';
let loaded: typeof import('./campus.tsx') | undefined;
const styled = () => new Promise<unknown>((ok, no) => document.head.append(Object.assign(document.createElement('link'), { rel: 'stylesheet', href: '/campus.css', onload: ok, onerror: no })));
/** Without `lazy` and `Suspense`: they show that something loads for at least 300 ms, also if it is there at once. */
function Campus(props: CampusProps) {
  const [state, set] = useState<'loading' | 'ready' | 'failed'>(loaded ? 'ready' : 'loading');
  useEffect(() => {
    if (loaded) return;
    let current = true;
    Promise.all([import(bundle), styled()]).then(([all]) => { loaded = all; if (current) set('ready'); }, () => current && set('failed'));
    return () => void (current = false);
  }, []);
  if (state === 'failed') return <p className="problem" role="alert">The campus could not load. Switch to Dashboard or reload this page.</p>;
  return loaded ? <loaded.Campus {...props} /> : <p className="empty" role="status">Opening campus…</p>;
}

/** The world in which the character was last. Written by campus.tsx. */
const lastPlace = (): string | undefined => { try { return JSON.parse(localStorage.getItem('acc-campus-position') ?? '').place; } catch { return undefined; } };

/** What the column at the side shows. */
type Part = 'projects' | 'notifications';
type Sheet = { kind: 'launch'; where?: Where } | { kind: 'then'; from: string; to: string } | { kind: 'task'; project: string; name?: string; onCreated?: (name: string) => void } | { kind: 'lead'; directs?: string; prompt?: string; desk?: string } | { kind: 'project'; name?: string } | { kind: 'guides'; project: string } | { kind: 'past' } | { kind: 'settings' } | { kind: 'phone' } | { kind: 'guide' };

export function App() {
  const state = useStore();
  const [place, move] = usePlace(), { project, agent: selected } = place;
  useEffect(() => rememberPlace(place), [place.project, place.agent, place.campus]);
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [tab, setTab] = useState<Tab>('conversation');
  const [view, setView] = useState<View>(() => {
    const saved = localStorage.getItem('acc-view');
    return saved === 'list' || saved === 'kanban' ? saved : 'canvas';
  });
  const [shut, setShut] = useState(() => localStorage.getItem('acc-side') === 'closed');
  const [part, setPart] = useState<Part>(() => (localStorage.getItem('acc-part') === 'notifications' ? 'notifications' : 'projects'));
  const [bar, setBar] = useState<HTMLElement | null>(null);
  /** Kept with the message that was begun, or it would go to somebody else after a reload. */
  const [to, setTo] = useState<Target[] | null>(() => { try { return draftOf('dock') ? JSON.parse(localStorage.getItem('acc-to') ?? 'null') : null; } catch { return null; } });
  useEffect(() => localStorage.setItem('acc-to', JSON.stringify(to)), [to]);
  const [focus, setFocus] = useState(0);
  /** The conversation about a project is unfolded above the message bar. */
  const [talk, setTalk] = useState(false);
  // On a small screen, the canvas would leave no room to scroll the page.
  const small = useMedia('(max-width: 760px)'), narrow = useMedia('(max-width: 1240px)');
  // An older app behind this page knows no places. On a phone there is no room for it yet.
  const available = !!state.campus && !small, campus = available && !!place.campus;
  // The campus needs less room beside a conversation than cards do.
  const single = useMedia('(max-width: 999px)') || (!campus && narrow);
  /** The agent that was opened last, wherever that was. The character goes there, too. */
  const [turned, setTurned] = useState<Turn | null>(null), left = useRef<string | null>(null);
  /** How the cards were scrolled, for when they come back. */
  const cards = useRef({ project, scroll: 0 });
  const restored = useRef(false);
  useEffect(() => {
    if (!available) return;
    if (!restored.current && !location.hash && localStorage.getItem('acc-campus') === 'on') {
      // Back to the town where the character stood, if it is still there.
      const town = state.campus!.towns.find((t) => t.id === lastPlace() && !t.closed && !t.hidden);
      move({ project: town ? projectOf(town) : null, agent: null, campus: true }, true);
    }
    else localStorage.setItem('acc-campus', campus ? 'on' : 'off');
    restored.current = true;
  }, [available, campus]);
  const app = useRef<HTMLDivElement>(null);
  const width = useWidth(app, tab);

  const now = useRef({ ...place, talk });
  now.current = { ...place, talk };
  /** The message bar talks about what is in view. But a message that was begun, or a conversation that is open, stays with whom it is for while the character goes elsewhere. */
  const pinned = useRef(false), chosen = useRef(false), usually = useRef<Target[]>([]);
  const go = useCallback((name: string | null) => {
    if (name !== null) localStorage.setItem('acc-project', name);
    pinned.current = false;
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
    if (key && now.current.campus) setTurned({ agent: key });
    // The canvas follows to the project of the agent, but never away from all projects. On the campus, the character goes there, if it can.
    move({ project: at === null || now.current.campus ? at : i && isWorker(i) ? projectOf(i.session) : later ? projectOf(later) : at, agent: key });
    setTab(show);
  }, [move]);
  /** Both views show the same. The character stays where it was, unless the cards have shown something else since. */
  const swap = useCallback(() => {
    const { project, agent, campus } = now.current;
    if (campus) left.current = agent;
    else if (agent && left.current !== agent) setTurned({ agent });
    move({ project, agent, campus: !campus });
  }, [move]);
  const release = useCallback(() => {
    if (!pinned.current || now.current.talk || begun('dock')) return;
    pinned.current = false;
    setTo(null);
  }, []);
  useEffect(release, [talk, release]);
  /** The character went into a town, which is its project, or out to all of them. */
  const travel = useCallback((name: string | null, instead = false) => {
    if (name === now.current.project) return;
    if (name !== null) localStorage.setItem('acc-project', name);
    if (!now.current.talk && !begun('dock')) setTo((t) => (t && chatScope(t) !== null ? null : t));
    else if (!chosen.current) { pinned.current = true; setTo(usually.current); }
    move({ project: name, agent: now.current.agent }, instead);
  }, [move]);
  /** Chosen by the user, so it stays. */
  const choice = useCallback((t: Target[] | null) => { pinned.current = false; setTo(t); }, []);
  const acts = useMemo((): Acts => ({
    open, go,
    write: (t) => { choice(t); setFocus((n) => n + 1); },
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
    guides: (project) => setSheet({ kind: 'guides', project }),
    project: (name) => setSheet({ kind: 'project', ...(name ? { name } : {}) }),
  }), [open, go, choice]);
  const { blocking, results } = sortInbox([...state.inbox.values()]), waiting = blocking.length;

  useEffect(() => localStorage.setItem('acc-side', shut ? 'closed' : 'open'), [shut]);
  useEffect(() => void (document.title = `${waiting ? `(${waiting}) ` : ''}Control Centre`), [waiting]);
  useEffect(() => {
    const keys = (e: KeyboardEvent) => {
      if (document.querySelector('dialog[open], :popover-open')) return;
      if (available && e.key.toLowerCase() === 'g' && !e.repeat && !e.altKey && !e.ctrlKey && !e.metaKey && !e.isComposing &&
          !document.activeElement?.closest('input, textarea, select, [contenteditable], [role="textbox"]')) {
        e.preventDefault();
        swap();
      }
      if (e.key === 'Escape' && now.current.talk) return setTalk(false);
      if (e.key === 'Escape' && now.current.agent) open(null);
      if (e.key.toLowerCase() === 'k' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); setFocus((n) => n + 1); }
      // Not with Ctrl, which moves the cursor in a text on a Mac.
      if (e.key.toLowerCase() === 'b' && e.metaKey && !e.shiftKey && !e.altKey) { e.preventDefault(); setShut((s) => !s); }
    };
    addEventListener('keydown', keys);
    return () => removeEventListener('keydown', keys);
  }, [open, available, swap]);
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
  usually.current = usual;
  chosen.current = receivers.length > 0;
  const turn = (p: Part) => { localStorage.setItem('acc-part', p); setPart(p); };
  const choose = (v: View) => { localStorage.setItem('acc-view', v); setView(v); };
  // On a phone, what needs the user is on the first page, and each project has its own.
  const inbox = small && project === null && waiting + results.length > 0, side = !small && !shut;
  // The column lies over a canvas or a campus, which have room to spare, but stands beside a list.
  const over = !small && !(single && opened) && (campus || (project !== null && view === 'canvas'));
  return (
    <Clock>
      <ActsContext value={acts}>
        <div ref={app} className={`app ${campus ? 'on-campus' : ''} ${opened ? 'with-panel' : ''} ${side && !over ? '' : 'wide'} ${over ? 'over' : ''} ${width.set ? 'sized' : ''}`}>
          <header className="topbar">
            {!small && <IconButton className={shut && waiting ? 'waits' : ''} label={shut ? `Show projects and notifications${waiting ? `, ${waiting} waiting for you` : ''}` : 'Hide projects and notifications'} title={`${shut ? 'Show' : 'Hide'} projects and notifications (⌘B)`} aria-expanded={!shut} onClick={() => setShut(!shut)}>{icons.side}{shut && waiting > 0 && <span className="badge-count">{waiting}</span>}</IconButton>}
            <h1 title="Control Centre"><Hub size={24} /><span className="hidden">Control Centre</span></h1>
            <ProjectTitle project={project} drops={!side} count={small} />
            {small ? <span className="spring" /> : <div className="bar-slot" ref={setBar} inert={state.link === 'offline'} />}
            {available && <button className="game-switch" title={campus ? 'Dashboard (G)' : 'Game Visualisation (G)'} aria-label={campus ? 'Dashboard' : 'Game Visualisation'} onClick={swap}>
              {campus ? icons.grid : icons.map}<span>{campus ? 'Dashboard' : 'Game Visualisation'}</span>
            </button>}
            <More choices={[
              ...(state.supportsGuides ? [{ label: 'Instructions for agents', icon: icons.guide, disabled: away, run: () => acts.guides(scope) }] : []),
              { label: 'Past conversations', icon: icons.past, disabled: away, run: () => setSheet({ kind: 'past' }) },
              ...(here ? [{ label: 'Open on a phone', icon: icons.phone, disabled: away, run: () => setSheet({ kind: 'phone' }) }] : []),
              { label: 'Settings', icon: icons.settings, disabled: away, run: () => setSheet({ kind: 'settings' }) },
              { label: 'How it works', icon: icons.info, run: () => setSheet({ kind: 'guide' }) },
            ]} />
            <button className="primary" aria-label="New agent" disabled={away} onClick={() => acts.launch()}>{icons.plus}<span>New agent</span></button>
          </header>
          {state.link === 'offline' && <p className="banner" role="alert">{here ? <>Not connected to the background process. What you see may be out of date. Trying again; if it was stopped, run <code>npm start</code>.</> : 'Not connected to your Mac. Trying again. It has to be awake, and this device on the same network or, like the Mac, connected to Tailscale.'}</p>}
          {state.startsSubtasks === false && !state.older && !away && <p className="banner calm" role="status">There is a new version. The board of agents by task comes with it once Control Centre is started again: press Ctrl+C where it runs, then run <code>npm start</code>.</p>}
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
            {!(single && opened) && (
              <div className="middle">
                {campus ? <Campus bar={bar} covered={side} project={project} selected={selected} turn={turned} onTravel={travel} /> : <Stage kept={cards} project={project} view={view} {...(small ? {} : { onView: choose, bar })} covered={side} selected={selected} />}
                {state.sessions.size + state.projects.length > 0 && <Dock to={receivers.length ? receivers : usual} onTo={choice} focus={focus} scope={scope} talk={talk} onTalk={setTalk} onEmpty={release} aside={selected} />}
              </div>
            )}
            {item && <Panel key={item.session.key} item={item} tab={tab} onTab={setTab} onClose={() => open(null)}>{!small && (!single || side) && width.handle}</Panel>}
            {card && <PlannedPanel key={card.key} planned={card} onClose={() => open(null)}>{!small && (!single || side) && width.handle}</PlannedPanel>}
          </main>
          {sheet?.kind === 'launch' && <Launch {...(sheet.where ? { where: sheet.where } : {})} onClose={done} />}
          {sheet?.kind === 'then' && <ThenSheet from={sheet.from} to={sheet.to} onClose={done} />}
          {sheet?.kind === 'task' && <TaskSheet project={sheet.project} name={sheet.name ?? ''} onCreated={sheet.onCreated} onClose={done} />}
          {sheet?.kind === 'lead' && <LeadSheet directs={sheet.directs ?? ''} prompt={sheet.prompt ?? ''} desk={sheet.desk} onClose={done} />}
          {sheet?.kind === 'project' && <NewProject {...(sheet.name ? { name: sheet.name } : {})} onClose={done} />}
          {sheet?.kind === 'guides' && <GuidesSheet project={sheet.project} onClose={done} />}
          {sheet?.kind === 'past' && <PastConversations onClose={done} />}
          {sheet?.kind === 'settings' && <SettingsSheet onClose={done} />}
          {sheet?.kind === 'phone' && <PhoneSheet onClose={done} />}
          {sheet?.kind === 'guide' && <Guide campus={available} onClose={done} />}
        </div>
      </ActsContext>
    </Clock>
  );
}
