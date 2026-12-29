// The name of a task on the dashboard. Pointing at it, or pressing it, shows what its summary says.
import { useEffect, useId, useRef, useState } from 'react';
import type { Session } from '@acc/core';
import { Code, IconButton, Summarise, useAction, useNow, useStore } from './bits.tsx';
import { icons } from './icons.tsx';
import { ago, outdated, storedProject, taskBrief } from './model.ts';
import { Ahead } from './story.tsx';

/** So long the pointer rests before it opens, and so long it may take from the name to the card. In ms. */
const opens = 320, stays = 300;

export function TaskName({ project, name, prefix, about, rest, all }: { project: string; name: string; prefix: string; about: string; /** It takes those that have no other task. */ rest: boolean; /** Who is on it. */ all: Session[] }) {
  const id = useId(), button = useRef<HTMLButtonElement>(null), card = useRef<HTMLDivElement>(null), timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  /** To write one takes up to half a minute. Nobody has to keep it open for that. */
  const writing = useAction(), [open, setOpen] = useState<'' | 'pointed' | 'pressed'>('');
  const soon = (act: () => void, ms: number) => { clearTimeout(timer.current); timer.current = setTimeout(act, ms); };
  useEffect(() => () => clearTimeout(timer.current), []);
  const close = () => { clearTimeout(timer.current); setOpen(''); };
  useEffect(() => {
    const el = card.current!, from = button.current!;
    if (!open) return;
    el.showPopover();
    const place = () => {
      const at = from.getBoundingClientRect(), { offsetWidth: w, offsetHeight: h } = el, edge = 12, below = at.bottom + 8;
      el.style.left = `${Math.max(edge, Math.min(at.left - 14, innerWidth - w - edge))}px`;
      el.style.top = `${below + h > innerHeight - edge && at.top - h - 8 > edge ? at.top - h - 8 : Math.max(edge, Math.min(below, innerHeight - h - edge))}px`;
    };
    place();
    const size = new ResizeObserver(place), away = (e: Event) => { if (!el.contains(e.target as Node) && !from.contains(e.target as Node)) close(); };
    const escape = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); } };
    size.observe(el);
    // What it belongs to can move away from under it.
    addEventListener('pointerdown', away, true); addEventListener('wheel', away, { capture: true, passive: true }); addEventListener('keydown', escape, true);
    return () => { size.disconnect(); removeEventListener('pointerdown', away, true); removeEventListener('wheel', away, true); removeEventListener('keydown', escape, true); if (el.isConnected) el.hidePopover(); };
  }, [!open]);
  const pointer = {
    // While something is dragged, nothing opens. A finger presses.
    onPointerEnter: (e: React.PointerEvent) => { if (e.pointerType === 'mouse' && !e.buttons) soon(() => setOpen((o) => o || 'pointed'), open ? 0 : opens); },
    onPointerLeave: (e: React.PointerEvent) => { if (e.pointerType === 'mouse') { if (open === 'pointed') soon(close, stays); else clearTimeout(timer.current); } },
  };
  return (
    <>
      <h4><button ref={button} type="button" className="plain-button task-name" aria-expanded={!!open} aria-controls={id} title={open ? undefined : name} {...pointer} onClick={() => { clearTimeout(timer.current); setOpen(open === 'pressed' ? '' : 'pressed'); }}>{name}</button></h4>
      <div ref={card} id={id} popover="manual" role="dialog" aria-label={`About the task ${name}`} className="about-task nodrag nopan nowheel" {...pointer}>
        {open && <About project={project} name={name} prefix={prefix} about={about} rest={rest} all={all} writing={writing} onClose={close} />}
      </div>
    </>
  );
}

function About({ project, name, prefix, about, rest, all, writing, onClose }: Omit<Parameters<typeof TaskName>[0], never> & { writing: ReturnType<typeof useAction>; onClose: () => void }) {
  const state = useStore(), now = useNow(), of = { project: storedProject(project), task: name }, brief = taskBrief(state, of.project, name), b = brief?.body, moved = brief ? all.filter((s) => outdated(s, brief)).length : 0;
  return (
    <>
      <header><Code>{prefix}</Code><strong>{name}</strong><IconButton label="Close" onClick={onClose}>{icons.close}</IconButton></header>
      {b ? <><p className="headline">{b.headline}</p>{b.status && <p>{b.status}</p>}<Ahead of={b} /></> : <p className="why">{all.length ? 'It has no summary yet.' : 'Nobody has worked on it yet.'}</p>}
      {(about || rest) && <p className="described">{about || 'Agents that have no other task.'}</p>}
      <footer>
        <span className="why">{brief && <>Written by {brief.by} {ago(now - brief.madeAt)}.{moved > 0 && ` ${moved} ${moved === 1 ? 'agent has' : 'agents have'} moved on since.`}</>}</span>
        {(b || all.length > 0) && <Summarise of={of} again={!!brief} action={writing} />}
      </footer>
    </>
  );
}
