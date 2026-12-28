// Until 28 December 2026 a subtask was a note in a task. Nothing could start it, and an agent that was opened
// for it was a second thing beside it. Now it is an agent that has not started, with the description as its
// prompt. This turns the old ones into that, once, before anything else looks at them.
import { randomUUID } from 'node:crypto';
import type { Session } from '@acc/core';
import type { Link, OldSubtask, Planned, Store } from './store.ts';

/**
 * Agents that planned for others had no field for who is to do it, so they wrote it down, as in
 * "Agent: Claude Code, Opus 5.6, Claude account 2." Only who it is can be told from that, not the model.
 */
export function meantAgent(about: string, known: string[], otherwise: string): string {
  const said = /\bAgent:\s*(.+?)(?:\.\s|\n|$)/i.exec(about)?.[1]?.toLowerCase() ?? '', account = /account\s*(\d+)/.exec(said)?.[1];
  const wanted = said.includes('codex') ? 'codex' : said.includes('claude') ? `claude-account${account}` : '';
  return known.includes(wanted) ? wanted : said.includes('claude') && known.includes('claude') ? 'claude' : otherwise;
}

/** It was opened and never asked anything, so there is no conversation to lose. */
const isEmpty = (s: Session) => s.origin === 'app' && !s.prompt && !s.said && !s.lastTurn;

export function turnSubtasksIntoAgents(store: Store, agents: string[]): void {
  const { subtasks, on } = store.oldSubtasks();
  if (!subtasks.length) return;
  store.backUp('before-subtasks-became-agents');
  const { sessions, planned, layout, projects } = store.load(), links: Link[] = [], cards = new Map<string, string>();
  const used = (project: string) => sessions.filter((s) => s.project === project && s.directs === null && s.cwd).sort((a, b) => b.lastEventAt - a.lastEventAt)[0];
  const make = (c: OldSubtask, i: number): Planned => ({
    key: `next/${randomUUID()}`, adapterId: meantAgent(c.about, agents, used(c.project)?.adapterId ?? agents[0] ?? ''), cwd: projects.find((p) => p.name === c.project)?.folder ?? used(c.project)?.cwd ?? '',
    project: c.project, task: c.task, number: c.number, name: c.title, prompt: c.about.trim() || c.title, model: '', approvals: 'native',
    // Nobody said yet that one may start by itself, so each waits for the user until they say so.
    starts: 'ok', passOn: true, createdAt: Date.now() + i, by: '', state: 'waiting', error: '',
  });
  store.atOnce(() => {
    for (const [i, c] of subtasks.entries()) {
      const there = [...sessions, ...planned].filter((x) => on.get(x.key) === c.key).sort((a, b) => a.number - b.number);
      const empty = there.filter((x): x is Session => 'nativeId' in x && isEmpty(x)), [first, ...others] = there.filter((x) => !empty.includes(x as Session));
      for (const s of empty) store.forget(s.key);
      // Whoever works on it already is the card. The others get codes of their own.
      const renumber = (x: Session | Planned, number: number) => ('nativeId' in x ? store.renumber(x.key, number) : store.savePlanned({ ...x, number }));
      if (first) renumber(first, c.number);
      for (const x of others) renumber(x, 0);
      if (first) cards.set(c.key, first.key);
      else if (c.state !== 'done') {
        const p = make(c, i), at = layout.find((l) => l.key === c.key);
        store.savePlanned(p);
        if (at) store.place([{ ...at, key: p.key }]);
        cards.set(c.key, p.key);
      }
      store.unplace(c.key);
    }
    for (const c of subtasks) for (const d of c.deps) {
      const from = cards.get(d), to = cards.get(c.key);
      // An agent that works already waits for nobody any more.
      if (from && to?.startsWith('next/')) links.push({ from, to, kind: 'then', since: 0 });
    }
    for (const l of links) store.link(l);
    store.dropOldSubtasks();
  });
}
