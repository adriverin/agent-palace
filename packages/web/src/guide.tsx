import { useState, type ReactNode } from 'react';
import { notShown } from '@acc/core/blind';
import { command, here } from './connection.ts';
import { Dialog } from './dialogs.tsx';
import { Bubble, Hub, icons, Kind, Sign } from './icons.tsx';
import type { Kind as State } from './model.ts';

const states: [State, string, string][] = [['need', 'Waits for you', 'permission, answer or start'], ['work', 'Working', 'nothing to do'], ['wait', 'Waits for others', 'goes on after them'], ['good', 'Finished', 'look at the result'], ['fail', 'Failed', 'read why, then go on'], ['limit', 'Plan used up', 'until the time shown'], ['idle', 'Idle', 'ready for a prompt'], ['planned', 'Not started', 'a card with its prompt'], ['off', 'Not connected', 'opens with your next prompt'], ['done', 'Done', 'you said so']];
const Point = ({ icon, title, children }: { icon: ReactNode; title: string; children: ReactNode }) => <li>{icon}<p><strong>{title}</strong> {children}</p></li>;
const Key = ({ keys, children }: { keys: string[]; children: ReactNode }) => <li><span>{keys.map((k) => <kbd key={k}>{k}</kbd>)}</span>{children}</li>;

/** The keys and what the signs mean, and nothing else. What the parts of the app are for is in `Guide`. */
export function KeysAndSigns({ campus, onClose }: { campus: boolean; onClose: () => void }) {
  return (
    <Dialog title="Keys and signs" onClose={onClose}>
      {here && <ul className="keys">
        {campus && <>
          <Key keys={['W A S D', '← ↑ ↓ →']}>Walk, or run with Shift</Key>
          <Key keys={['E', '↵']}>Do what is offered below</Key>
          <Key keys={['N']}>Next waiting agent</Key>
          <Key keys={['/']}>Search campus</Key>
          <Key keys={['1 – 4']}>Zoom: map to desk</Key>
          <Key keys={['G']}>Campus or cards</Key>
        </>}
        <Key keys={[`${command}K`]}>Write a message</Key>
        <Key keys={[`${command}B`]}>Side column</Key>
        <Key keys={['⇧↩']}>New line</Key>
        <Key keys={['Esc']}>Close</Key>
      </ul>}
      <h3>Signs</h3>
      <States />
      <p className="shapes"><Kind id="claude" size={20} />Claude <Kind id="codex" size={20} />Codex <Kind id="other" size={20} />others <Hub size={20} />orchestrator <Bubble size={20} />project conversation</p>
    </Dialog>
  );
}
const States = () => <ul className="states">{states.map(([tone, name, what]) => <li key={tone} className={tone}><Sign tone={tone} /><span><strong>{name}</strong><small>{what}</small></span></li>)}</ul>;

/** The ideas behind the app, on one page. */
export function Guide({ campus, onClose }: { campus: boolean; onClose: () => void }) {
  const [signs, setSigns] = useState(false);
  if (signs) return <KeysAndSigns campus={campus} onClose={onClose} />;
  return (
    <Dialog title="How it works" onClose={onClose}>
      <div className="guide">
        <ul className="points-list">
          <Point icon={icons.folder} title="Projects">are folders on your computer. Each has its own tasks and agents.</Point>
          <Point icon={icons.frame} title="Tasks">are shared goals. Agents without one are in “General”.</Point>
          <Point icon={icons.play} title="Agents">work on one thing each, and have a code such as UTG-02 to name them by. Only you mark them as done.</Point>
          <Point icon={icons.check} title="Notifications">list what waits for you. Agents ask for the same permissions as in their own app; change that under Details.</Point>
          <Point icon={icons.past} title="Starting later:">an agent can wait for your Start, or for other agents to finish.</Point>
          <Point icon={<Hub size={18} />} title="An orchestrator">directs other agents for you. It can never give a permission.</Point>
          <Point icon={<Bubble size={18} />} title="The message bar">answers questions about a project, and can also plan tasks, write files, commit and push. Press the name in it to write to an orchestrator instead. To write to an agent, use its card.</Point>
          <Point icon={icons.sparkle} title="Summaries">say what was asked and what came of it. A small model writes them.</Point>
          {campus && <Point icon={icons.map} title="Game Visualisation">shows the same as a campus: projects are towns, tasks are buildings, agents sit at desks.</Point>}
        </ul>
        <section>
          <h3>Not shown</h3>
          <ul className="blind">{notShown.map((n) => <li key={n.what}><strong>{n.what}</strong> {n.why}</li>)}</ul>
          <p>Is another agent missing? Run <code>npm run doctor</code> in the folder of the app. It says why.</p>
        </section>
        <p><button type="button" className="link" onClick={() => setSigns(true)}>Keys and signs</button></p>
      </div>
    </Dialog>
  );
}
