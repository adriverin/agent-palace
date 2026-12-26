// An ordinary agent can plan tasks in its own project and hand work on.
import { finishedAt, NotPossible, type Session } from '@acc/core';
import { shortId, taskKey } from './chain.ts';
import type { Hub } from './hub.ts';
import type { Planned } from './store.ts';
import { taskTools } from './task-tools.ts';

/** Agents that one agent may have at work or waiting of its own accord. */
const most = 3;

/** When a planned agent starts, in words for another agent. */
export function whenStarts(hub: Hub, p: Planned): string {
  if (p.state === 'starting') return 'is starting';
  if (p.state === 'failed') return `could not start: ${p.error}`;
  const open = hub.chain.before(p.key).map((l) => l.from).filter((key) => { const s = hub.sessions.get(key); return !s || finishedAt(s) === null; });
  const others = open.length ? `once ${open.map((k) => hub.chain.nameOf(k)).join(' and ')} ${open.length === 1 ? 'has' : 'have'} finished` : '';
  if (p.starts === 'ok') return `when the user agrees${others ? `, ${others}` : ''}`;
  return [p.starts === 'agent' ? 'if you start it' : 'by itself', others].filter(Boolean).join(', ');
}

export class Helper {
  private hub: Hub;
  private self: string;

  constructor(hub: Hub, self: string) {
    this.hub = hub;
    this.self = self;
  }
  close() {}

  private me(): Session {
    if (!this.hub.settings.handOver) throw new NotPossible('The user has switched this off. Say in your answer what should come next.');
    const s = this.hub.sessions.get(this.self);
    if (!s) throw new NotPossible('This agent is no longer on the dashboard.');
    return s;
  }
  get tasks() {
    return taskTools(this.hub, this.self, null);
  }
  /** The lines that lead from it, or from its task, to something planned. */
  private following() {
    const s = this.me(), from = [this.self, ...(s.task ? [taskKey(s.project, s.task)] : [])];
    return from.flatMap((f) => this.hub.chain.after(f)).flatMap((link) => { const planned = this.hub.chain.planned.get(link.to); return planned ? [{ link, planned }] : []; });
  }
  private view = (p: Planned) => ({ id: shortId(p.key), code: this.hub.codeOf(p), name: p.name, agent: p.adapterId, prompt: p.prompt, starts: whenStarts(this.hub, p) });

  list() {
    return { after_you: this.following().map((f) => this.view(f.planned)) };
  }

  /** Lets one start that is planned after it. Not at once: this agent still has its answer to finish. */
  start({ id, note }: { id?: string; note?: string }) {
    const all = this.following(), hits = id ? all.filter((f) => shortId(f.planned.key) === id || f.planned.name.toLowerCase() === id.toLowerCase()) : all;
    if (!all.length) throw new NotPossible('Nothing is planned after you. If the user wants another agent, use start_agent.');
    if (hits.length !== 1) throw new NotPossible(`Say which one: ${all.map((f) => `"${f.planned.name}" (${shortId(f.planned.key)})`).join(', ')}.`);
    const { link, planned } = hits[0]!;
    this.hub.chain.release(link, note?.trim() ?? '');
    const now = this.hub.chain.planned.get(planned.key)!;
    return { name: planned.name, starts: now.starts === 'ok' ? 'when the user agrees. Tell them that it can go' : whenStarts(this.hub, now).replace('by itself', 'as soon as you have finished your answer') };
  }

  /** One that nobody planned. An agent that was itself started this way can only propose, so that a chain never grows without the user. */
  async create(o: { prompt: string; name?: string; agent?: string; model?: string; task?: string; subtask?: string; note?: string; now?: boolean }) {
    const s = this.me(), mine = [...this.hub.sessions.values()].filter((x) => x.startedBy === s.key && x.connection === 'live' && x.execution !== 'idle').length + [...this.hub.chain.planned.values()].filter((p) => p.by === s.key).length;
    if (mine >= most) throw new NotPossible(`${mine} agents already work or wait because of you. That is the limit: all of them use the user's plan.`);
    const adapter = o.agent ?? s.adapterId, asks = s.approvals === 'user' && this.hub.canAsk(adapter), propose = s.startedBy !== '';
    const key = this.hub.chain.plan({
      adapter, prompt: o.prompt, cwd: s.cwd, project: s.project, task: o.task ?? s.task, after: [s.key], starts: propose ? 'ok' : 'itself',
      // Never with more rights than this one has.
      approvals: asks ? 'ask' : 'native', ...(o.subtask ? { subtask: o.subtask } : {}), ...(o.name ? { name: o.name } : {}), ...(o.model ? { model: o.model } : {}),
    }, s.key);
    this.hub.chain.release(this.hub.links.get(`${s.key} ${key}`)!, o.note?.trim() ?? '');
    if (propose) return { planned: true, id: shortId(key), starts: 'when the user agrees, because you were started by an agent yourself. Tell the user what you propose' };
    if (!o.now) return { planned: true, id: shortId(key), starts: 'as soon as you have finished your answer' };
    await this.hub.chain.start(key);
    return { started: true, note: 'It works at the same time as you, in the same folder. Do not change the same files.' };
  }
}
