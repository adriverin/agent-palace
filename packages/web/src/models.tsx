import { useEffect, useId, useState } from 'react';
import type { ModelChoice } from '@acc/core';
import { connection } from './connection.ts';
import { modelGroups } from './model.ts';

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
