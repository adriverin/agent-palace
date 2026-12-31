import { createContext, useContext, useEffect, useRef, useState, useSyncExternalStore, type ButtonHTMLAttributes, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react';
import type { Session } from '@acc/core';
import { connection, type State } from './connection.ts';
import { icons, Sign } from './icons.tsx';
import type { Planned } from '@acc/daemon/hub';
import { toggle, useShown } from './filter.ts';
import { compose, countOf, goOn, inWords, shortName, standing, tallyOf, type Item, type Kind, type Progress, type Standing, type Target } from './model.ts';

export const useStore = (): State => useSyncExternalStore(connection.subscribe, connection.getState);

/** What agents are called for short, such as UTG-02. */
export function useCode(): (of: Session | Planned) => string {
  const state = useStore();
  return (of) => shortName(of, state);
}
/** So that one can say which. Nothing is shown for one that has no code. */
export const Code = ({ children }: { children: string }) => (children ? <span className="ident">{children}</span> : null);

const Now = createContext(Date.now());
export const useNow = () => useContext(Now);
export function Clock({ children }: { children: ReactNode }) {
  const [now, set] = useState(Date.now);
  useEffect(() => {
    const t = setInterval(() => set(Date.now()), 5000);
    return () => clearInterval(t);
  }, []);
  // A change that just arrived can be newer than the last tick.
  return <Now value={Math.max(now, Date.now())}>{children}</Now>;
}

export const useMedia = (query: string) =>
  useSyncExternalStore((l) => {
    const m = matchMedia(query);
    m.addEventListener('change', l);
    return () => m.removeEventListener('change', l);
  }, () => matchMedia(query).matches);

/** Runs one request at a time and keeps its error on screen. */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const run = async (f: () => Promise<unknown>): Promise<boolean> => {
    setBusy(true);
    setError('');
    try {
      await f();
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    } finally {
      setBusy(false);
    }
  };
  return { run, busy, error, setError };
}

/** How an agent stands, or one that has not started. */
export function useStanding(of: Session | Planned): Standing {
  return standing(of, useStore(), useNow());
}
/** The state in words, the same everywhere. The sign for it is in the avatar beside it. */
export function StatusLine({ session: of }: { session: Session | Planned }) {
  const at = useStanding(of), words = inWords(at);
  // Why it failed is the news of the card, and stands there.
  return <span className={`status ${at.kind}`} title={[words, at.why].join('\n')}><span>{at.kind === 'fail' ? at.word : words}</span>{at.time && <span className="time">{at.time}</span>}</span>;
}

/** For one that stopped although it was not through: with one press it goes on where it was. */
export function GoOn({ item, small = false }: { item: Item; small?: boolean }) {
  const { run, busy, error } = useAction(), { open } = useActs(), { waits } = useStanding(item.session), name = item.session.name || 'Untitled';
  if (waits?.for !== 'you' || waits.to !== 'go on') return null;
  // It was open here when the app stopped, so nobody has to say that it is not open elsewhere. Where something else has to be decided first, its panel asks.
  const { mode } = compose(item), ours = !!item.session.lastTurn?.stopped && item.session.connection !== 'live' && mode === 'confirm';
  const go = () => (mode === 'send' || ours ? void run(() => connection.call('send', { key: item.session.key, text: goOn, confirmed: ours })) : open(item.session.key));
  return small ? <IconButton label={error || `Let ${name} go on`} className="go-on" disabled={busy} onClick={go}>{icons.play}</IconButton>
    : <><button type="button" className="go-on" disabled={busy} title={`Sends “${goOn}”`} onClick={go}>{icons.play}{busy ? 'Going on' : 'Go on'}</button><Problem>{error}</Problem></>;
}

/** How a group of agents is split over the states, as a bar and in words. */
export function Split({ sessions }: { sessions: (Session | Planned)[] }) {
  const parts = tallyOf(sessions, useStore(), useNow()).filter((p) => p.kind !== 'done');
  if (!parts.length) return null;
  return (
    <div className="split">
      <Bar parts={parts} />
      <span className="legend">{parts.map((p) => <span key={p.kind}><Sign tone={p.kind} size={15} />{countOf(p.kind, p.n)}</span>)}</span>
    </div>
  );
}
const Bar = ({ parts }: { parts: { kind: Kind; n: number }[] }) => <span className="split-bar" aria-hidden="true">{parts.map((p) => <i key={p.kind} className={p.kind} style={{ flexGrow: p.n }} />)}</span>;

/**
 * How many are in which state, such as `2 working · 1 waits for you`. A click shows only those, and another one all again.
 * With more than `words` states there is only room for their signs and numbers, and the words are in the tips. `where`: what they are in, for who cannot see it.
 */
export function Tally({ of, where, bar = false, words: most = 3, only, onChoose = toggle }: { of: (Session | Planned)[]; where: string; bar?: boolean; words?: number; /** Leave out the other states. */ only?: Kind[]; onChoose?: (kind: Kind) => void }) {
  const parts = tallyOf(of, useStore(), useNow()).filter((p) => !only || only.includes(p.kind)), { filter } = useShown();
  if (!parts.length) return null;
  return (
    <span className={`tally ${parts.length > most ? 'packed' : ''}`} role="group" aria-label={`How it stands in ${where}`}>
      {bar && <Bar parts={parts.filter((p) => p.kind !== 'done')} />}
      {parts.map(({ kind, n }) => {
        const words = countOf(kind, n);
        return <button key={kind} type="button" className="nodrag" aria-label={`${words} in ${where}`} aria-pressed={filter === kind} title={filter === kind ? 'Show all' : `${words}. Show only these`} onClick={() => onChoose(kind)}><Sign tone={kind} size={15} /><span>{n}<span className="in-words">{words.slice(String(n).length)}</span></span></button>;
      })}
    </span>
  );
}

/** How far an agent is in its own plan. */
export function StepsBar({ of: { done, total }, working }: { of: Progress; working: boolean }) {
  // With many steps, one bar that fills says the same.
  return <span className="steps-bar" aria-hidden="true">{total <= 12 ? Array.from({ length: total }, (_, i) => <i key={i} className={i < done ? 'done' : i === done && working ? 'now' : ''} />) : <><i className="done" style={{ flexGrow: done }} /><i style={{ flexGrow: total - done }} /></>}</span>;
}
export function Steps({ of, working }: { of: Progress; working: boolean }) {
  const { done, total, now } = of;
  return (
    <span className="steps">
      <StepsBar of={of} working={working} />
      <span className="steps-text"><b>{done} of {total}</b>{now ? ` ${now}` : ' All steps done'}</span>
    </span>
  );
}

const track = ['planning', 'building', 'checking', 'finished'] as const;
const stageNames = { planning: 'Planning', building: 'Building', checking: 'Checking', finished: 'Finished', blocked: 'Blocked' };
/** For an agent without a plan: the stage that its summary puts it in. */
export function Stage({ stage, working, now }: { stage: keyof typeof stageNames; working: boolean; /** The step it is at. */ now: string }) {
  const at = track.indexOf(stage as (typeof track)[number]);
  return (
    <span className="steps" title="Estimated">
      <span className="steps-bar" aria-hidden="true">{track.map((t, i) => <i key={t} className={stage === 'blocked' ? 'blocked' : i < at || stage === 'finished' ? 'done' : i === at ? (working ? 'now' : 'at') : ''} />)}</span>
      <span className="steps-text"><b>{stageNames[stage]}</b>{now && ` ${now}`}</span>
    </span>
  );
}

export const IconButton = ({ label, children, className = '', ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) => (
  <button type="button" className={`icon ${className}`} aria-label={label} title={label} {...rest}>{children}</button>
);

/** What is not obvious, in one or two sentences, behind an (i). It closes with a click elsewhere or Escape. */
export function Info({ id, about, children }: { id: string; /** What it explains, for who cannot see where it stands. */ about: string; children: string }) {
  const box = useRef<HTMLDivElement>(null), button = useRef<HTMLButtonElement>(null);
  /** Opened here and not by the button alone, which would tell of it only after the text has shown somewhere else. */
  const toggle = (e: MouseEvent) => {
    e.preventDefault();
    const at = button.current!.getBoundingClientRect(), el = box.current!, edge = 10;
    el.togglePopover();
    if (!el.matches(':popover-open')) return;
    el.style.left = `${Math.max(edge, Math.min(at.left - 14, innerWidth - el.offsetWidth - edge))}px`;
    el.style.top = `${at.bottom + 6 + el.offsetHeight > innerHeight - edge ? at.top - el.offsetHeight - 6 : at.bottom + 6}px`;
  };
  return (
    <>
      <button ref={button} type="button" className="icon info" popoverTarget={id} aria-label={`About ${about}`} onClick={toggle}>{icons.info}</button>
      <div ref={box} id={id} popover="auto" role="note" className="info-text" onClick={(e) => e.preventDefault()}>{children}</div>
    </>
  );
}

/** Something that drops down from a button. A press elsewhere or Escape closes it. */
export function useDrop() {
  const [open, setOpen] = useState(false), box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    addEventListener('pointerdown', away);
    return () => removeEventListener('pointerdown', away);
  }, [open]);
  // Back to the button, so that the keyboard goes on from there, also after a dialog that was opened here.
  const close = () => { setOpen(false); box.current?.querySelector('button')?.focus(); };
  const onKeyDown = (e: KeyboardEvent) => { if (e.key === 'Escape' && open) { e.stopPropagation(); close(); } };
  return { open, toggle: () => setOpen(!open), close, on: { ref: box, onKeyDown } };
}

/** Text that can be changed where it stands. */
export function Editable({ label, value, placeholder, className = '', choices, onSave }: { label: string; value: string; placeholder: string; className?: string; /** Names that exist already. Another one can be typed. */ choices?: string[]; onSave: (v: string) => Promise<unknown> }) {
  const [draft, setDraft] = useState<string | null>(null);
  const { run, error } = useAction();
  const save = async () => {
    if (draft !== null && draft.trim() !== value && !(await run(() => onSave(draft.trim())))) return;
    setDraft((now) => (now === draft ? null : now)); // more can have been typed meanwhile
  };
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') e.currentTarget.blur();
    if (e.key !== 'Escape' || draft === null) return;
    e.stopPropagation();
    setDraft(null);
  };
  return (
    <span className={`editable ${className}`}>
      <input type="text" aria-label={label} {...(choices ? { list: `choices-${label}`, autoComplete: 'off' } : {})} title={draft === null ? value : ''} value={draft ?? value} placeholder={placeholder} onChange={(e) => setDraft(e.target.value)} onBlur={() => void save()} onKeyDown={onKeyDown} />
      {choices && <datalist id={`choices-${label}`}>{choices.map((c) => <option key={c} value={c} />)}</datalist>}
      <Problem>{error}</Problem>
    </span>
  );
}

export const Points = ({ title, icon, kind, points }: { title: string; icon: ReactNode; kind: string; points: string[] }) => (
  <div className={`points ${kind}`}><h4>{icon}{title}</h4><ul>{points.map((p) => <li key={p}>{p}</li>)}</ul></div>
);

/** Asks for a summary of an agent or a project. */
export function Summarise({ of, again, label, action }: { of: { key: string } | { project: string }; again: boolean; label?: string; /** Kept by what stays on the page, where this button does not. */ action?: ReturnType<typeof useAction> }) {
  const own = useAction(), { run, busy, error, setError } = action ?? own;
  return (
    <>
      <button type="button" className="summarise" title={again ? 'Update summary' : 'Summarise'} aria-label={label} disabled={busy} aria-busy={busy} onClick={() => void run(() => connection.call('summarise', of))}>{icons.sparkle}<span>{busy ? 'Summarising' : again ? 'Update summary' : 'Summarise'}</span></button>
      <Problem onClose={() => setError('')}>{error}</Problem>
    </>
  );
}

/** Where a new agent belongs, and what it comes after. */
export interface Where {
  project: string;
  /** No project is in view, so this one is only a guess, and another can be chosen. */
  proposed?: true;
  task?: string;
  after?: string[];
  /** Where its card goes, if it was put there. */
  at?: { x: number; y: number };
  /** The desk on the campus that was clicked. */
  desk?: string;
}
/** What can be started from anywhere on the page. */
export interface Acts {
  /** Also a card that has not started. The conversation about a project opens above the message bar, unless it is wanted `aside`, in the panel. */
  open: (key: string | null, tab?: 'conversation' | 'changes' | 'details', aside?: boolean) => void;
  /** Puts these receivers in the message bar. */
  write: (to: Target[]) => void;
  /** Shows the canvas of a project, or all projects. */
  go: (project: string | null) => void;
  /** Where the new agent belongs. Left out: the project in view. */
  launch: (where?: Where) => void;
  /** What an agent that runs already is told when another one has finished. */
  then: (ends: { from: string; to: string }) => void;
  /** Makes a task, or changes the one with this name. */
  task: (of: { project: string; name?: string; onCreated?: (name: string) => void }) => void;
  lead: (o?: { directs?: string; prompt?: string; desk?: string }) => void;
  /** The files with instructions for the agents of a project, by its stored name. */
  guides: (project: string) => void;
  /** Adds a project, with this name to begin with. */
  project: (name?: string) => void;
}
export const ActsContext = createContext<Acts>(null!);
export const useActs = () => useContext(ActsContext);

export const Problem = ({ children, onClose }: { children: ReactNode; onClose?: () => void }) => (children ? <p className="problem" role="alert">{children}{onClose && <IconButton label="Close this message" onClick={onClose}>{icons.close}</IconButton>}</p> : null);

/** Text in which added and removed lines stand out. */
export function Diff({ text }: { text: string }) {
  return (
    <pre className="code">
      {text.split('\n').map((l, i) => {
        const kind = /^\+(?!\+\+ )/.test(l) ? 'add' : /^-(?!-- )/.test(l) ? 'del' : undefined;
        return <span key={i} className={kind}>{l}{'\n'}</span>;
      })}
    </pre>
  );
}
