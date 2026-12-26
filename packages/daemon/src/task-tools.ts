import { chosenTask, isDefault, NotPossible, subtaskCode } from '@acc/core';
import type { Hub, Subtask } from './hub.ts';

/** Resolve the project on each call. A user can move an agent while it is running. */
export function taskTools(hub: Hub, self: string, directs: string | null) {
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
      // A default task with nothing planned in it only says that some agents have no other.
      const shown = [...hub.tasks.values()].filter((t) => selected.has(t.project) && (!isDefault(t) || !!t.subtasks?.length || !!t.about));
      const tasks = shown.map((t) => ({
        project: t.project, task: t.name, prefix: t.prefix, description: t.about, ...(isDefault(t) ? { for_work_without_another_task: true } : {}),
        subtasks: (t.subtasks ?? []).map((c) => ({
          id: c.key, code: subtaskCode(t, c), title: c.title, description: c.about, status: c.state, blocked_by: c.deps,
        })),
      }));
      const current = chosenTask(agent, hub.tasks.values());
      return { projects: [...selected], ...(directs === null && current ? { current_task: current } : {}), ...(directs === null ? { your_code: hub.codeOf(agent) } : {}), tasks };
    },
    create(project: string | undefined, task: string, description?: string) {
      const p = target(project);
      return { project: p, task: hub.addTask(p, task, { about: description }) };
    },
    subtask(project: string | undefined, task: string, card: Pick<Subtask, 'title'> & Partial<Pick<Subtask, 'about' | 'state' | 'deps'>>) {
      const p = target(project), name = hub.taskNamed(p, task);
      // They see both, so they may use either.
      const id = hub.saveSubtask(p, name, { ...card, ...(card.deps ? { deps: card.deps.map((d) => hub.step(p, name, d).key) } : {}) });
      return { project: p, task: name, id, code: hub.codeOf({ project: p, task: name, subtask: id, number: 1 }) };
    },
  };
}
