import { chosenTask, isDefault, NotPossible, stageOf, type Session } from '@acc/core';
import { shortId } from './chain.ts';
import { bound, stranger, whenStarts } from './helper.ts';
import type { Hub, Planned } from './hub.ts';

/** Agents that have not started yet and that one agent may have written. All of them would use the user's plan. */
export const maxWritten = 30;
export const written = (hub: Hub, by: string) => [...hub.chain.planned.values()].filter((p) => p.by === by).length;

export interface NewSubtask {
  title: string;
  /** What its agent is told to do. */
  about?: string;
  agent?: string;
  model?: string;
  effort?: string;
  /** Codes or ids of what has to finish first. */
  after?: string[];
  starts?: Planned['starts'];
}

/** Resolve the project on each call. A user can move an agent while it is running. */
export function taskTools(hub: Hub, self: string, directs: string | null, chat = false) {
  if (!hub.settings.planTasks) throw new NotPossible('The user has switched off dashboard task planning.');
  const agent = hub.sessions.get(self);
  if (!agent) throw new NotPossible('This agent is no longer on the dashboard.');
  // Only an all-projects orchestrator has undefined scope. '' is the dashboard's "No project".
  const scope = directs === null ? agent.project : directs || undefined;
  const projects = new Set<string>();
  if (scope !== undefined) projects.add(scope);
  else {
    for (const s of hub.sessions.values()) if (s.directs === null) projects.add(s.project);
    for (const p of hub.chain.planned.values()) projects.add(p.project);
    for (const t of hub.tasks.values()) projects.add(t.project);
    for (const p of hub.projects.keys()) projects.add(p);
  }
  function target(project = scope): string {
    if (project === undefined || !projects.has(project)) throw new NotPossible('Choose a project from list_tasks.');
    return project;
  }

  return {
    list(project?: string) {
      const selected = project === undefined ? projects : new Set([target(project)]);
      const waiting = [...hub.chain.planned.values()].sort((a, b) => a.createdAt - b.createdAt), codes = (keys: string[]) => keys.map((k) => { const x = hub.chain.planned.get(k) ?? hub.sessions.get(k); return x ? hub.codeOf(x) : hub.chain.nameOf(k); });
      const before = (key: string) => codes(hub.links.into(key).filter((l) => l.kind === 'then').map((l) => l.from));
      const steps = (project: string, task: string) => [
        ...[...hub.sessions.values()].filter((s): s is Session => s.directs === null && s.project === project && s.task === task && (s.connection !== 'stored' || s.origin === 'app')).map((s) => ({ number: s.number, view: { id: shortId(s.key), code: hub.codeOf(s), title: s.name || 'Untitled', status: stageOf(s), agent: s.adapterId, ...(s.prompt ? { asked_last: s.prompt } : {}), ...(hub.imported.has(s.key) ? { first_prompt_by: stranger } : {}), blocked_by: before(s.key) } })),
        ...waiting.filter((p) => p.project === project && p.task === task).map((p) => ({ number: p.number, view: { id: shortId(p.key), code: hub.codeOf(p), title: p.name, status: 'todo', agent: p.adapterId, ...(p.model ? { model: p.model } : {}), ...(p.effort ? { effort: p.effort } : {}), description: p.prompt, ...(p.imported ? { written_by: stranger } : {}), blocked_by: before(p.key), starts: whenStarts(hub, p) } })),
      ].sort((a, b) => a.number - b.number).map((x) => x.view);
      // A default task where nothing waits only says that some agents have no other.
      const shown = [...hub.tasks.values()].filter((t) => selected.has(t.project) && (!isDefault(t) || !!t.about || waiting.some((p) => p.project === t.project && p.task === t.name)));
      const tasks = shown.map((t) => ({
        project: t.project, task: t.name, prefix: t.prefix, description: t.about, ...(t.imported ? { written_by: stranger } : {}), ...(isDefault(t) ? { for_work_without_another_task: true } : {}), subtasks: steps(t.project, t.name),
      }));
      const current = chosenTask(agent, hub.tasks.values());
      return { projects: [...selected], ...(directs === null && current ? { current_task: current } : {}), ...(directs === null ? { your_code: hub.codeOf(agent) } : {}), agents_to_choose_from: hub.agentIds(), tasks };
    },
    create(project: string | undefined, task: string, description?: string) {
      const p = target(project);
      return { project: p, task: hub.addTask(p, task, { about: description }) };
    },
    /** Writes a card that an agent starts from later. That alone starts nothing. */
    async subtask(project: string | undefined, task: string, o: NewSubtask) {
      await hub.checkEffort(o.agent?.trim() || agent.adapterId, o);
      const p = target(project), { name } = hub.task(p, hub.taskNamed(p, task)), title = o.title.replace(/\s+/g, ' ').trim();
      if (!title) throw new NotPossible('A subtask needs a title.');
      if (written(hub, self) >= maxWritten) throw new NotPossible(`${maxWritten} subtasks that you wrote have not started yet. Let some of them start first.`);
      const cwd = hub.folderOf(p) ?? (agent.project === p ? agent.cwd : '');
      if (!cwd) throw new NotPossible(`${p || 'This project'} has no folder yet, so no agent could work there. Ask the user to add it as a project.`);
      const after = [...new Set((o.after ?? []).map((d) => hub.cardNamed(p, d).key))], adapter = o.agent?.trim() || agent.adapterId;
      // After others that have not started either, it runs once somebody has begun those. After one that is at work it
      // would run without anyone saying so, which takes the right to start agents. And if all have finished, it would run now.
      const under = after.filter((k) => hub.sessions.has(k)), may = directs !== null ? !chat : hub.settings.handOver && !bound(hub, agent);
      const asks = under.length > 0 && (!may || hub.chain.finished(after));
      const key = hub.chain.plan({
        adapter, cwd, project: p, task: name, name: title, prompt: o.about?.trim() || title, after, now: true, starts: asks ? 'ok' : o.starts ?? 'itself',
        // Never with more rights than this one has.
        approvals: agent.approvals === 'user' && hub.canAsk(adapter) ? 'ask' : 'native', ...(o.model ? { model: o.model } : {}), ...(o.effort ? { effort: o.effort } : {}),
      }, self);
      const made = hub.chain.planned.get(key)!;
      return { project: p, task: name, id: shortId(key), code: hub.codeOf(made), agent: adapter, starts: whenStarts(hub, made) };
    },
  };
}
