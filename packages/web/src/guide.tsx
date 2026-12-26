import type { ReactNode } from 'react';
import { here } from './connection.ts';
import { Dialog } from './dialogs.tsx';
import { Hub, icons, Kind, Sign } from './icons.tsx';
import type { Tone } from './model.ts';

const states: [Tone, string, string][] = [['need', 'Needs you', 'a question or a permission'], ['work', 'Works', 'nothing to do for you'], ['good', 'Finished', 'look at the result'], ['fail', 'Failed', 'read why, then go on'], ['idle', 'Idle', 'ready for a prompt']];
const Point = ({ icon, title, children }: { icon: ReactNode; title: string; children: ReactNode }) => <li>{icon}<p><strong>{title}</strong> {children}</p></li>;

/** All one needs to know, on one page. */
export function Guide({ onClose }: { onClose: () => void }) {
  return (
    <Dialog title="How it works" onClose={onClose}>
      <div className="guide">
        <section>
          <h3>Colour is the state</h3>
          <ul className="states">{states.map(([tone, name, what]) => <li key={tone} className={tone}><Sign tone={tone} /><span><strong>{name}</strong><small>{what}</small></span></li>)}</ul>
          <p className="shapes"><Kind id="claude" size={20} />Claude <Kind id="codex" size={20} />Codex <Kind id="other" size={20} />others <Hub size={20} />orchestrator</p>
        </section>
        <section>
          <h3>What you can do</h3>
          <ul className="points-list">
            <Point icon={icons.frame} title="Projects and tasks.">{here ? 'The list on the left opens' : 'The list at the top opens'} a project. Use “New task” and “Add subtask” or ask an agent to create tasks, subtasks and dependencies on the dashboard. Choose a status on each card or drag cards between columns in Kanban. Use the dots to edit a task or choose agents.</Point>
            <Point icon={icons.plus} title="Start an agent.">“New agent” begins in the project you are looking at.</Point>
            <Point icon={icons.next} title="Connect.">{here ? 'Drag from the plus beside a card to the next one, or to an empty place, and say what comes next.' : 'Open an agent, press “Details”, then “What comes next”, and say what that is.'} It starts when the first has finished. A broken outline is an agent that has not started yet.</Point>
            <Point icon={icons.check} title="Answer.">What needs you is listed{here ? ' on the left' : ' under “All projects”'}. Answer there, or open the agent.</Point>
            <Point icon={icons.write} title="Write.">The bar at the bottom reaches one agent, a task, a project or everyone.</Point>
            <Point icon={icons.slash} title="Use commands.">Type / at the beginning of a prompt to see what an agent understands, such as /compact. The skills of Codex begin with $.</Point>
            <Point icon={icons.meter} title="Watch the limits.">What is left of each plan is shown {here ? 'below the list on the left' : 'under “All projects”'}, and wherever you choose an agent.</Point>
            <Point icon={icons.past} title="Change the agent.">Is the limit of one account reached? Choose under the prompt who goes on with the conversation.</Point>
            <Point icon={icons.sparkle} title="Catch up.">Each card says in a sentence what you asked and what came of it. “Summarise” does that for a project. A small model writes them; Settings switches that off.</Point>
            <Point icon={<Hub size={18} />} title="Delegate.">An orchestrator directs the others for you. It can never give a permission.</Point>
            {here && <Point icon={icons.phone} title="Use your phone.">Press the phone at the top and scan the code.</Point>}
          </ul>
        </section>
        <p className="why">Agents ask only what they would ask in their own app. You can change that for each one: open it, then Details, then Permissions.</p>
        {here && <p className="why"><kbd>⌘K</kbd> write a message <kbd>⌘B</kbd> hide or show the list <kbd>Esc</kbd> close <kbd>⇧↩</kbd> new line</p>}
      </div>
    </Dialog>
  );
}
