import type { ReactNode } from 'react';
import { here } from './connection.ts';
import { Dialog } from './dialogs.tsx';
import { Bubble, Hub, icons, Kind, Sign } from './icons.tsx';
import type { Kind as State } from './model.ts';

const states: [State, string, string][] = [['need', 'Waits for you', 'a permission, an answer, or a start'], ['work', 'Working', 'nothing to do for you'], ['wait', 'Waits for UTG-02', 'goes on when that one has finished'], ['good', 'Finished', 'look at the result'], ['fail', 'Failed', 'read why, then go on'], ['limit', 'Plan used up', 'it says until when'], ['idle', 'Idle', 'ready for a prompt'], ['planned', 'Not started', 'a card with its prompt'], ['off', 'Not connected', 'opens with your next prompt'], ['done', 'Done', 'you said so']];
/** What each sign means. `but`: without these. */
export const States = ({ but = [] }: { but?: State[] }) => <ul className="states">{states.filter(([tone]) => !but.includes(tone)).map(([tone, name, what]) => <li key={tone} className={tone}><Sign tone={tone} /><span><strong>{name}</strong><small>{what}</small></span></li>)}</ul>;
const Point = ({ icon, title, children }: { icon: ReactNode; title: string; children: ReactNode }) => <li>{icon}<p><strong>{title}</strong> {children}</p></li>;

/** All one needs to know, on one page. */
export function Guide({ campus, onClose }: { campus: boolean; onClose: () => void }) {
  return (
    <Dialog title="How it works" onClose={onClose}>
      <div className="guide">
        <section>
          <h3>Colour is the state</h3>
          <States />
          <p className="shapes"><Kind id="claude" size={20} />Claude <Kind id="codex" size={20} />Codex <Kind id="other" size={20} />others <Hub size={20} />orchestrator <Bubble size={20} />your conversation about a project</p>
        </section>
        <section>
          <h3>What you can do</h3>
          <ul className="points-list">
            <Point icon={icons.frame} title="Projects and tasks.">{here ? 'The list on the left opens' : 'The list at the top opens'} a project, and the plus beside its search adds one: choose its folder, or make a new one. “New task” makes a shared goal, and an agent can plan tasks, too. Use the dots to edit a task or choose agents. Agents without a task stand together in “General”.</Point>
            <Point icon={icons.play} title="Agents that start later.">Under “New agent”, “Later” and “After others” write a card for an agent that has not started, with its prompt. Press Start on it, or open it to read, change and send the prompt. An orchestrator can start it, or it follows when another agent has finished: by itself, when you agree, or if the agent before it says so. The card then goes on as the agent, and stands under “In progress” and “In review” in Kanban. Only you mark it as done.</Point>
            <Point icon={icons.plus} title="Start an agent.">“New agent” begins in the project you are looking at.</Point>
            <Point icon={icons.next} title="Connect.">{here ? 'Drag from the plus beside a card to the next one, or to an empty place, and say what comes next.' : 'Open an agent, press “Details”, then “What comes next”, and say what that is.'} A broken outline is an agent that has not started yet.</Point>
            <Point icon={icons.check} title="Answer.">What waits for you is {here ? 'under “Notifications” on the left' : 'listed under “All projects”'}. Answer there, or open the agent.</Point>
            <Point icon={<Bubble size={18} />} title="Ask about a project.">Just write in the bar at the bottom: “What is happening right now?” An agent answers that sees what the others do. It can also plan tasks, write files, and commit and push. Choose its agent and model at the right of the bar. It does not direct agents.</Point>
            <Point icon={icons.write} title="Write to agents.">Press the name at the left of the same bar to reach one agent, a task, a project or everyone instead.</Point>
            <Point icon={icons.tag} title="Say which.">Each piece of work has a code, such as UTG-02: the second in the task “Upload to GitHub”. It keeps that when it starts. Search for it, or use it when you write to an agent.</Point>
            <Point icon={icons.slash} title="Use commands.">Type / at the beginning of a prompt to see what an agent understands, such as /compact. The skills of Codex begin with $.</Point>
            <Point icon={icons.meter} title="Watch the limits.">What is left of each plan is shown under “Limits”{here ? ' at the bottom left' : ', below “All projects”'}, and wherever you choose an agent.</Point>
            <Point icon={icons.past} title="Change the agent.">Is the limit of one account reached? Choose under the prompt who goes on with the conversation.</Point>
            <Point icon={icons.sparkle} title="Catch up.">Each card says in a sentence what you asked and what came of it. In a project, the line {here ? 'in the bar at the top' : 'above the agents'} opens its summary, how it got here, and what was done and committed day by day. A small model writes the summaries.</Point>
            <Point icon={<Hub size={18} />} title="Delegate.">An orchestrator directs the others for you. It can never give a permission.</Point>
            {campus && <Point icon={icons.map} title="Walk through it.">“Game Visualisation” at the top shows the same as a map. Each project is a town, each open task a building in it, and each agent somebody at a desk. Walk there with the arrows and press E to talk, or click a free desk to add an agent there.</Point>}
            {here && <Point icon={icons.phone} title="Use your phone.">Press the dots at the top, then “Open on a phone”, and scan the code. With Tailscale it works from anywhere.</Point>}
          </ul>
        </section>
        <p className="why">Agents ask only what they would ask in their own app. You can change that for each one: open it, then Details, then Permissions.</p>
        {here && <p className="why"><kbd>⌘K</kbd> write a message <kbd>⌘B</kbd> hide or show the list {campus && <><kbd>G</kbd> campus or cards </>}<kbd>Esc</kbd> close <kbd>⇧↩</kbd> new line</p>}
      </div>
    </Dialog>
  );
}
