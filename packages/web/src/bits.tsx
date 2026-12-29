import { createContext, useContext, useEffect, useRef, useState, useSyncExternalStore, type ButtonHTMLAttributes, type KeyboardEvent, type ReactNode } from 'react';
import type { Session } from '@acc/core';
import { connection, type State } from './connection.ts';
import { icons } from './icons.tsx';
import type { Planned } from '@acc/daemon/hub';
import { bucketLabel, bucketTone, shortName, split, status, type Progress, type Target } from './model.ts';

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

/** The state in words. The sign for it is in the avatar beside it. */
export function StatusLine({ session }: { session: Session }) {
  const s = status(session, useNow());
  return <span className={`status ${s.tone}`} title={s.why}><span>{s.label}</span>{s.time && <span className="time">{s.time}</span>}</span>;
}

/** How a group of agents is split over the states, as a bar and in words. */
export function Split({ sessions }: { sessions: Session[] }) {
  const parts = split(sessions).filter((p) => p.bucket !== 'done');
  if (!parts.length) return null;
  return (
    <div className="split">
      <span className="split-bar" aria-hidden="true">{parts.map((p) => <i key={p.bucket} className={bucketTone[p.bucket]} style={{ flexGrow: p.n }} />)}</span>
      <span className="legend">{parts.map((p) => <span key={p.bucket}><i className={`dot ${bucketTone[p.bucket]}`} />{bucketLabel(p.bucket, p.n)}</span>)}</span>
    </div>
  );
}

/** The same, small: a dot and a number for each state. */
export function Dots({ sessions }: { sessions: Session[] }) {
  const parts = split(sessions);
  return <span className="dots-line">{parts.map((p) => <span key={p.bucket} title={bucketLabel(p.bucket, p.n)}><i className={`dot ${bucketTone[p.bucket]}`} aria-hidden="true" /><span aria-hidden="true">{p.n}</span><span className="hidden">{bucketLabel(p.bucket, p.n)}</span></span>)}</span>;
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
    <span className="steps" title="Estimated in its summary">
      <span className="steps-bar" aria-hidden="true">{track.map((t, i) => <i key={t} className={stage === 'blocked' ? 'blocked' : i < at || stage === 'finished' ? 'done' : i === at ? (working ? 'now' : 'at') : ''} />)}</span>
      <span className="steps-text"><b>{stageNames[stage]}</b>{now && ` ${now}`}</span>
    </span>
  );
}

export const IconButton = ({ label, children, className = '', ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) => (
  <button type="button" className={`icon ${className}`} aria-label={label} title={label} {...rest}>{children}</button>
);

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
    setDraft(null);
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
