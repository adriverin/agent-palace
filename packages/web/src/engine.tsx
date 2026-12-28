// Which agent answers, with which model, and how much it reasons: small buttons above the text in the message bar.
import { useDrop, useNow, useStore } from './bits.tsx';
import { Kind, icons } from './icons.tsx';
import { shortly } from './limits.tsx';
import { EffortSelect, effortsOf, useModels } from './models.tsx';
import { agentName, handing, isModel, modelGroups, modelName, successors } from './model.ts';
import type { ModelChoice, Session } from '@acc/core';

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

/**
 * `session`: the conversation that goes on. What is chosen for it holds from the next message, so nothing
 * happens until one is sent. `near`: the bar is in use, so the names of the models are worth asking for;
 * a provider may have to start a program for that.
 */
export function EnginePicker({ session: s, agents, value, near, onChoose }: { session: Session | undefined; agents: string[]; value: Engine; near: boolean; onChoose: (e: Engine) => void }) {
  const { adapters } = useStore(), now = useNow(), { open, toggle, close, on } = useDrop();
  const own = value.agent === s?.adapterId, adapter = adapters.find((a) => a.id === value.agent);
  const all = useModels(!(open || near) || !adapter?.canModel ? null : s && own ? { key: s.key } : { adapter: value.agent });
  const said = value.model || (own ? s!.model : ''), name = said ? modelName(all ?? [], said) : agentName(value.agent);
  const next = s && !own ? successors(s, adapters, now).find((o) => o.id === value.agent) : undefined, changed = !!s && (!own || !!value.model);
  const efforts = effortsOf(all, said);
  if (agents.length < 2 && !adapter?.canModel) return null;
  const { now: listed, earlier } = modelGroups(all ?? []), chosen = (m: ModelChoice) => !!said && isModel(m, said);
  const row = (model: string, label: string, is: boolean, about = '') => (
    <li key={model}><button type="button" aria-pressed={is} title={about} onClick={() => { onChoose({ ...value, model, effort: effortsOf(all, model || (own ? s!.model : '')).levels.includes(value.effort) ? value.effort : '' }); close(); }}><span className="of">{label}</span>{is && icons.check}</button></li>
  );
  return (
    <>
    <div className="engine" {...on}>
      <button type="button" className={`engine-now ${changed ? 'changed' : ''}`} aria-expanded={open} aria-label={`Answers: ${agentName(value.agent)}, ${said ? name : 'its default model'}`} title={changed ? 'From your next message on' : 'Choose who answers, and with which model'} onClick={toggle}>
        <Kind id={value.agent} size={18} /><span className="of">{name}</span>{icons.down}
      </button>
      {open && (
        <div className="engine-menu">
          {agents.length > 1 && (
            <section aria-label="Agent">
              <h4>Agent</h4>
              <ul>{agents.map((id) => {
                const plan = shortly(adapters.find((a) => a.id === id)?.usage, now), is = id === value.agent;
                // The list stays open, because the models are different ones now.
                return <li key={id}><button type="button" aria-pressed={is} onClick={() => { if (!is) onChoose(id === s?.adapterId ? { agent: id, model: '', effort: '' } : lastEngine(id)); }}><Kind id={id} size={20} /><span className="of">{agentName(id)}{plan && <small>{plan.charAt(0).toUpperCase() + plan.slice(1)}</small>}</span>{is && icons.check}</button></li>;
              })}</ul>
            </section>
          )}
          {adapter?.canModel && (
            <section aria-label="Model">
              <h4>Model</h4>
              {!all ? <p className="why">Loading.</p> : (
                <ul>
                  {!own && row('', 'Your default', !value.model)}
                  {own && said && !all.some(chosen) && row(value.model, name, true)}
                  {listed.map((m) => row(own && s && isModel(m, s.model) ? '' : m.id, m.name, chosen(m), m.about))}
                  {earlier.length > 0 && <li><details open={earlier.some(chosen)}><summary>Earlier models</summary><ul>{earlier.map((m) => row(own && s && isModel(m, s.model) ? '' : m.id, m.name, chosen(m), m.about))}</ul></details></li>}
                </ul>
              )}
            </section>
          )}
          {s && <p className="why">{next ? `${handing(s, next).note} ` : ''}Holds from your next message on.</p>}
        </div>
      )}
    </div>
    <EffortSelect className="engine-effort" of={efforts} value={value.effort} now={own ? s!.effort : ''} onChange={(effort) => onChoose({ ...value, effort })} />
    </>
  );
}
