// Which agent answers, with which model, and how much it reasons: small buttons above the text, wherever one writes to an agent.
import { useDrop, useNow, useStore } from './bits.tsx';
import { Kind, icons } from './icons.tsx';
import { EffortSelect, effortsOf, useModels } from './models.tsx';
import { agentName, handing, isModel, modelGroups, modelName, successors } from './model.ts';
import type { ModelChoice, Session } from '@acc/core';
import { usedUp } from '@acc/core/limits';

export interface Engine {
  agent: string;
  /** Empty: the usual one, or for a conversation the one that it has. */
  model: string;
  /** The same for how much it reasons. */
  effort: string;
}

const key = 'acc-chat-models', effortKey = 'acc-chat-efforts';
const kept = (at: string) => { try { return JSON.parse(localStorage.getItem(at) ?? '{}') as Record<string, string>; } catch { return {}; } };
/** The model and the effort that the user last chose for each agent when they talked about a project. */
export const lastEngine = (agent: string): Engine => ({ agent, model: kept(key)[agent] ?? '', effort: kept(effortKey)[agent] ?? '' });
export function keepEngine({ agent, model, effort }: Engine) {
  localStorage.setItem(key, JSON.stringify({ ...kept(key), [agent]: model }));
  localStorage.setItem(effortKey, JSON.stringify({ ...kept(effortKey), [agent]: effort }));
}

/** When an agent at work follows another effort. */
export const effortStart = { step: 'from its next step on', turn: 'from its next turn on', agent: 'as soon as the agent follows it' };

/**
 * `session`: the conversation that goes on. What is chosen for it holds from the next message, so nothing
 * happens until one is sent. `near`: the field is in use, so the names of the models are worth asking for;
 * a provider may have to start a program for that. `fixed`: its own agent cannot be written to now, so neither
 * can its model change. `onEffort`: another effort for its own agent does not wait for a message. `copy`: a
 * message goes to a copy, so what is chosen is only for that.
 */
export function EnginePicker({ session: s, agents, value, near, fixed = false, copy = false, disabled = false, onChoose, onEffort }: { session: Session | undefined; agents: string[]; value: Engine; near: boolean; fixed?: boolean; copy?: boolean; disabled?: boolean; onChoose: (e: Engine) => void; onEffort?: (effort: string) => void }) {
  const { adapters } = useStore(), now = useNow(), { open, toggle, close, on } = useDrop();
  const of = (id: string) => adapters.find((a) => a.id === id), own = value.agent === s?.adapterId, canModel = !!of(value.agent)?.canModel && !(own && fixed);
  const all = useModels(!(open || near) || !canModel ? null : s && own ? { key: s.key } : { adapter: value.agent });
  const next = s && !own ? successors(s, adapters, now).find((o) => o.id === value.agent) : undefined;
  // The model belongs to the conversation, so another account that gets all of it goes on with the same one.
  const had = own || next?.whole ? s! : undefined, said = value.model || (had?.model ?? ''), name = said ? modelName(all ?? [], said) : agentName(value.agent), changed = !!s && (!own || !!value.model);
  const efforts = effortsOf(all, said);
  // The levels depend on the model, so with another one chosen both wait for the message.
  const from = of(value.agent)?.effortFrom, atOnce = own && !value.model && from ? onEffort : undefined;
  if (agents.length < 2 && !canModel) return null;
  const { now: listed, earlier } = modelGroups(all ?? []), chosen = (m: ModelChoice) => !!said && isModel(m, said), idOf = (m: ModelChoice) => (had && isModel(m, had.model) ? '' : m.id);
  const row = (model: string, label: string, is: boolean, about = '') => (
    <li key={model}><button type="button" aria-pressed={is} title={about} onClick={() => {
      // Some agents would go back to the usual level of the other model, although the one in use stays shown.
      const { levels } = effortsOf(all, model || (had?.model ?? '')), effort = [value.effort, model ? had?.effort ?? '' : ''].find((l) => levels.includes(l)) ?? '';
      onChoose({ ...value, model, effort });
      close();
    }}><span className="of">{label}</span>{is && icons.check}</button></li>
  );
  return (
    <>
    <div className="engine" {...on}>
      <button type="button" className={`engine-now ${changed ? 'changed' : ''}`} aria-expanded={open} aria-label={`Answers: ${agentName(value.agent)}, ${said ? name : 'default model'}`} title={changed ? 'From your next message on' : agentName(value.agent)} disabled={disabled} onClick={toggle}>
        <Kind id={value.agent} size={18} /><span className="of">{name}</span>{icons.down}
      </button>
      {open && (
        <div className="engine-menu">
          {agents.length > 1 && (
            <section aria-label="Agent">
              <h4>Agent</h4>
              <ul>{agents.map((id) => {
                const is = id === value.agent, note = !of(id)?.health.ok ? 'Not available' : usedUp(of(id)?.usage, now) ? 'Used up' : '';
                // The list stays open, because the models are different ones now.
                return <li key={id}><button type="button" aria-pressed={is} onClick={() => { if (!is) onChoose(id === s?.adapterId || (s && successors(s, adapters, now).some((o) => o.id === id && o.whole)) ? { agent: id, model: '', effort: '' } : lastEngine(id)); }}><Kind id={id} size={20} /><span className="of">{agentName(id)}{note && <small>{note}</small>}</span>{is && icons.check}</button></li>;
              })}</ul>
            </section>
          )}
          {canModel && (!all || all.length > 0 || said) && (
            <section aria-label="Model">
              <h4>Model</h4>
              {!all ? <p className="why">Loading.</p> : (
                <ul>
                  {!had?.model && row('', 'Default', !value.model)}
                  {said && !all.some(chosen) && row(value.model, name, true)}
                  {listed.map((m) => row(idOf(m), m.name, chosen(m), m.about))}
                  {earlier.length > 0 && <li><details open={earlier.some(chosen)}><summary>Earlier models</summary><ul>{earlier.map((m) => row(idOf(m), m.name, chosen(m), m.about))}</ul></details></li>}
                </ul>
              )}
            </section>
          )}
          {s && <p className="why">{next ? `${handing(s, next).note} ` : ''}{copy && !next ? 'Only for the copy that your message goes to.' : 'From your next message on.'}</p>}
        </div>
      )}
    </div>
    <EffortSelect className="engine-effort" of={efforts} value={value.effort} now={had?.effort ?? ''} disabled={disabled}
      hint={!s ? '' : copy && own ? 'only for the copy that your message goes to' : !atOnce ? 'from your next message on' : s.execution === 'working' ? effortStart[from!] : ''}
      onChange={(effort) => (effort && atOnce ? atOnce(effort) : onChoose({ ...value, effort }))} />
    </>
  );
}
