import { createContext, useContext, useEffect, useState, useSyncExternalStore, type ButtonHTMLAttributes, type KeyboardEvent, type ReactNode } from 'react';
import type { Session } from '@acc/core';
import { connection, type State } from './connection.ts';
import { icons } from './icons.tsx';
import { bucketLabel, bucketTone, split, status, type Progress, type Target } from './model.ts';

export const useStore = (): State => useSyncExternalStore(connection.subscribe, connection.getState);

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

/** Asks for a summary of an agent or a project. */
export function Summarise({ of, again, label }: { of: { key: string } | { project: string }; again: boolean; label?: string }) {
  const { run, busy, error } = useAction();
  return (
    <>
      <button type="button" className="summarise" title={again ? 'Update summary' : 'Summarise'} aria-label={label} disabled={busy} aria-busy={busy} onClick={() => void run(() => connection.call('summarise', of))}>{icons.sparkle}<span>{busy ? 'Summarising' : again ? 'Update summary' : 'Summarise'}</span></button>
      <Problem>{error}</Problem>
    </>
  );
}

/** Where a new agent belongs, and what it comes after. */
export interface Where {
  project: string;
  task?: string;
  after?: string[];
  /** Card to show for reference while writing the prompt. */
  subtask?: string;
  /** Where its card goes, if it was put there. */
  at?: { x: number; y: number };
}
/** What can be started from anywhere on the page. */
export interface Acts {
  open: (key: string | null, tab?: 'conversation' | 'changes' | 'details') => void;
  /** Puts these receivers in the message bar. */
  write: (to: Target[]) => void;
  /** Shows the canvas of a project, or all projects. */
  go: (project: string | null) => void;
  /** Where the new agent belongs. Left out: the project in view. */
  launch: (where?: Where) => void;
  /** Changes a planned agent. */
  plan: (key: string) => void;
  /** What an agent that runs already is told when another one has finished. */
  then: (ends: { from: string; to: string }) => void;
  /** Makes a task, or changes the one with this name. */
  task: (of: { project: string; name?: string; onCreated?: (name: string) => void }) => void;
  subtask: (of: { project: string; name: string; id?: string }) => void;
  lead: (o?: { directs?: string; prompt?: string }) => void;
}
export const ActsContext = createContext<Acts>(null!);
export const useActs = () => useContext(ActsContext);

export const Problem = ({ children }: { children: ReactNode }) => (children ? <p className="problem" role="alert">{children}</p> : null);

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
