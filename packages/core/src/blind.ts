// What this app cannot see, for the page and for `npm run doctor`. Also for the browser, so without anything of Node.
// Each line was checked against the code of the adapters. Keep it true when one of them learns more.

/** `what` and `why` make one text. */
export const notShown: { what: string; why: string }[] = [
  { what: 'Terminals of other agents,', why: 'such as Cursor or Gemini CLI. Start them here to see them.' },
  { what: 'Agents in the cloud,', why: 'on other computers, or of other users of this one.' },
  { what: 'Sub-agents', why: 'that Claude or Codex starts by itself. They belong to the agent that started them.' },
  { what: 'Codex without its shared server,', why: 'for example when started with --no-daemon.' },
  { what: 'Claude accounts in other folders', why: 'than ~/.claude or ~/.claude-…, until you add them in a terminal.' },
];
