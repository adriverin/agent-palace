import { useEffect, useId, useState } from 'react';
import type { ModelChoice } from '@acc/core';
import { connection } from './connection.ts';
import { isModel, modelGroups } from './model.ts';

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

/** The entries of a list, without the model in use if that is named. */
export function ModelOptions({ all, inUse }: { all: ModelChoice[]; inUse?: string }) {
  const { now, earlier } = modelGroups(all, inUse), option = (m: ModelChoice) => <option key={m.id} value={m.id}>{m.name}</option>;
  return <>{now.map(option)}{earlier.length > 0 && <optgroup label="Earlier models">{earlier.map(option)}</optgroup>}</>;
}

/** What to call a level. The providers have these words, and Codex some of its own. */
const levels: Record<string, string> = { xhigh: 'Extra high' };
export const effortName = (level: string) => levels[level] ?? level.charAt(0).toUpperCase() + level.slice(1);
/** The levels of a model, by its id or by what a session says that it uses. Without either, those of the usual one. None if it has no such setting, or if that is not known. */
export function effortsOf(all: ModelChoice[] | null, model: string): { levels: string[]; usual: string } {
  const m = all?.find((x) => (model ? isModel(x, model) : x.usual));
  return { levels: m?.efforts ?? [], usual: m?.effort ?? '' };
}
/** What stands first in the list if no level is named. */
const unnamed = (usual: string, whose: string) => `${whose} default${usual ? `: ${effortName(usual).toLowerCase()}` : ''}`;

/** The choice of effort in a row above a prompt. `now`: the level that goes on if none is chosen. Nothing is shown for a model without one. */
export function EffortSelect({ of: { levels, usual }, value, now = '', disabled, className, onChange }: { of: ReturnType<typeof effortsOf>; value: string; now?: string; disabled?: boolean; className?: string; onChange: (effort: string) => void }) {
  if (!levels.length) return null;
  const stays = levels.includes(now) ? now : '';
  return (
    <select aria-label="Effort" title="How much it reasons" className={className} value={levels.includes(value) ? value : ''} disabled={disabled} onChange={(e) => onChange(e.target.value)}>
      <option value="">{stays ? `${effortName(stays)} effort` : `${unnamed(usual, 'Its')} effort`}</option>
      {levels.filter((l) => l !== stays).map((l) => <option key={l} value={l}>{effortName(l)} effort</option>)}
    </select>
  );
}

/** The effort of an agent that is to start, below its model. */
export function EffortField({ agent, model, value, onChange }: { agent: string; model: string; value: string; onChange: (effort: string) => void }) {
  const all = useModels(agent ? { adapter: agent } : null), { levels, usual } = effortsOf(all, model), id = useId(), gone = !!all && !!value && !levels.includes(value);
  // Another model does not have to have the same levels.
  useEffect(() => { if (gone) onChange(''); }, [gone]);
  if (!levels.length) return null;
  return (
    <div className="model">
      <label htmlFor={id}>Effort</label>
      <select id={id} value={gone ? '' : value} onChange={(e) => onChange(e.target.value)}>
        <option value="">{unnamed(usual, 'Your')}</option>
        {levels.map((l) => <option key={l} value={l}>{effortName(l)}</option>)}
      </select>
    </div>
  );
}

/** No model has a space for a name. */
const another = ' ';
/**
 * The model of an agent that is to start. Empty is the user's own default, which only the
 * provider knows. A name can be typed too: some models work without being listed.
 */
export function ModelField({ agent, value, onChange, label = 'Model' }: { label?: string; agent: string; value: string; onChange: (model: string) => void }) {
  const all = useModels(agent ? { adapter: agent } : null), [typing, setTyping] = useState(false), id = useId(), chosen = all?.find((m) => m.id === value);
  return (
    <div className="model">
      <label htmlFor={id}>{label}</label>
      <select id={id} value={typing ? another : value} onChange={(e) => { const own = e.target.value === another; setTyping(own); onChange(own ? '' : e.target.value); }}>
        <option value="">Your default</option>
        {value && !typing && !chosen && <option value={value}>{value}</option>}
        <ModelOptions all={all ?? []} />
        <option value={another}>Another one…</option>
      </select>
      {typing && <input type="text" aria-label="Name of the model" autoFocus spellCheck={false} autoComplete="off" placeholder="As the agent itself calls it" value={value} onChange={(e) => onChange(e.target.value.trim())} />}
      {chosen?.about && !typing && <p className="why">{chosen.about}</p>}
    </div>
  );
}
