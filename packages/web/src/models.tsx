import { useEffect, useId, useState } from 'react';
import type { ModelChoice, Starting } from '@acc/core';
import { isModel } from '@acc/core/starting';
import { useStore } from './bits.tsx';
import { connection } from './connection.ts';
import { agentName, fresh, modelGroups, ownChoice } from './model.ts';

/** An agent that is here, or one that would start. */
type Of = { key: string } | { adapter: string };

const known = new Map<string, { at: number; list: Promise<ModelChoice[]> }>();
/** Kept for a minute. If it cannot be read, there is no list, and the agent uses its usual model. */
function load(id: string): Promise<ModelChoice[]> {
  const was = known.get(id);
  if (was && Date.now() - was.at < 60_000) return was.list;
  const list = connection.call('models', JSON.parse(id)).catch((): ModelChoice[] => (known.delete(id), []));
  known.set(id, { at: Date.now(), list });
  return list;
}
/** Null until they are known. */
export function useModels(of: Of | null): ModelChoice[] | null {
  const id = of ? JSON.stringify(of) : '', [all, setAll] = useState<{ id: string; list: ModelChoice[] } | null>(null);
  useEffect(() => {
    if (!id) return;
    let current = true;
    void load(id).then((list) => current && setAll({ id, list }));
    return () => { current = false; };
  }, [id]);
  return all?.id === id ? all.list : null;
}

/** The entries of a list. `own` is the one that is used without a choice, so choosing it is choosing nothing. */
export function ModelOptions({ all, own }: { all: ModelChoice[]; own?: ModelChoice | undefined }) {
  const { now, earlier } = modelGroups(all), option = (m: ModelChoice) => <option key={m.id} value={m === own ? '' : m.id}>{m.name}</option>;
  return <>{now.map(option)}{earlier.length > 0 && <optgroup label="Earlier models">{earlier.map(option)}</optgroup>}</>;
}

/** What to call a level. The providers have these words, and Codex some of its own. */
const levels: Record<string, string> = { xhigh: 'Extra high' };
export const effortName = (level: string) => levels[level] ?? level.charAt(0).toUpperCase() + level.slice(1);
/** The levels of a model, by its id or by what a session says that it uses. None if it has no such setting, or if that is not known. */
export const effortsOf = (all: ModelChoice[] | null, model: string): string[] => all?.find((x) => isModel(x, model))?.efforts ?? [];

/** Each level once. `now`: the one that holds without a choice. If nobody knows which that is, an entry says so. */
function Levels({ all, now }: { all: string[]; now: string }) {
  return <>{!all.includes(now) && <option value="">Its own effort</option>}{all.map((l) => <option key={l} value={l === now ? '' : l}>{effortName(l)} effort</option>)}</>;
}

/** The choice of effort in a row above a prompt. `hint`: when a change holds. Nothing is shown for a model without levels. */
export function EffortSelect({ levels, value, now, disabled, className, hint, onChange }: { levels: string[]; value: string; now: string; hint?: string; disabled?: boolean; className?: string; onChange: (effort: string) => void }) {
  if (!levels.length) return null;
  return (
    <select aria-label="Effort" title={`How much it reasons${hint ? `. A change holds ${hint}` : ''}`} className={className} value={levels.includes(value) && value !== now ? value : ''} disabled={disabled} onChange={(e) => onChange(e.target.value)}>
      <Levels all={levels} now={now} />
    </select>
  );
}

/** The effort of an agent that is to start, below its model. */
export function EffortField({ agent, model, value, onChange }: { agent: string; model: string; value: string; onChange: (effort: string) => void }) {
  const all = useModels(agent ? { adapter: agent } : null), { starting } = useStore().settings, { levels, effort: now } = fresh(all ?? [], starting, agent, model), id = useId(), gone = !!all && !!value && !levels.includes(value);
  // Another model does not have to have the same levels.
  useEffect(() => { if (gone) onChange(''); }, [gone]);
  if (!levels.length) return null;
  return (
    <div className="model">
      <label htmlFor={id}>Effort</label>
      <select id={id} value={gone || value === now ? '' : value} onChange={(e) => onChange(e.target.value)}><Levels all={levels} now={now} /></select>
    </div>
  );
}

/** No model has a space for a name. */
const another = ' ';
/**
 * The model of an agent that is to start. Empty is the one that the user has set, or else the one from the
 * agent's own settings. A name can be typed too: some models work without being listed.
 */
export function ModelField({ agent, value, onChange, label = 'Model' }: { label?: string; agent: string; value: string; onChange: (model: string) => void }) {
  const all = useModels(agent ? { adapter: agent } : null), [typing, setTyping] = useState(false), id = useId(), { starting } = useStore().settings;
  const own = fresh(all ?? [], starting, agent), chosen = value ? all?.find((m) => m.id === value) : own.of;
  return (
    <div className="model">
      <label htmlFor={id}>{label}</label>
      <select id={id} value={typing ? another : chosen && chosen === own.of ? '' : value} onChange={(e) => { const own = e.target.value === another; setTyping(own); onChange(own ? '' : e.target.value); }}>
        {!own.of && <option value="">{own.name}</option>}
        {value && !typing && !chosen && <option value={value}>{value}</option>}
        <ModelOptions all={all ?? []} own={own.of} />
        <option value={another}>Other…</option>
      </select>
      {typing && <input type="text" aria-label="Name of the model" autoFocus spellCheck={false} autoComplete="off" placeholder="Name of the model" value={value} onChange={(e) => onChange(e.target.value.trim())} />}
      {chosen?.about && !typing && <p className="why">{chosen.about}</p>}
    </div>
  );
}

/** In the settings: what the new agents of one account or program start with. */
export function StartsWith({ agent, value, busy, onChange }: { agent: string; value: Starting; busy: boolean; onChange: (to: Starting) => void }) {
  const all = useModels({ adapter: agent }), name = agentName(agent), list = all ?? [];
  const usual = list.find((m) => m.usual), { of, levels, effort } = fresh(list, { [agent]: value }, agent), gone = !!value.model && list.length > 0 && !list.some((m) => isModel(m, value.model!));
  return (
    <div className="switch starting" role="group" aria-label={`New agents of ${name}`}>
      <span>{name}{all && !all.length && <small>Says what it offers once you have started one.</small>}{gone && <small>{value.model} is not offered any more.</small>}{of && !levels.length && <small>{of.name} has no levels of effort.</small>}</span>
      <div className="pickers">
        <select aria-label={`Model of new agents: ${name}`} value={gone ? '' : list.find((m) => value.model && isModel(m, value.model))?.id ?? value.model ?? ''} disabled={busy || !all} onChange={(e) => onChange({ ...value, model: e.target.value })}>
          <option value="">{usual ? `${usual.name}, its own choice` : ownChoice(agent)}</option>
          {value.model && !list.length && <option value={value.model}>{value.model}</option>}
          <ModelOptions all={list} />
        </select>
        {levels.length > 0 && (
          <select aria-label={`Effort of new agents: ${name}`} value={levels.includes(effort) ? effort : ''} disabled={busy} onChange={(e) => onChange({ ...value, effort: e.target.value })}>
            {!levels.includes(effort) && <option value="">Its own effort</option>}
            {levels.map((l) => <option key={l} value={l}>{effortName(l)} effort</option>)}
          </select>
        )}
      </div>
    </div>
  );
}
