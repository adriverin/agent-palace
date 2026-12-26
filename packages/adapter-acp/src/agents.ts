// How to start agents that speak ACP, from the official registry
// (https://agentclientprotocol.com/get-started/registry). Any other one works
// too: `npm run -s acc -- agents add <id> <command> [arguments]`.
export interface AcpAgent {
  /** Lower case. It starts the key of each session. */
  id: string;
  command: string;
  args: string[];
  env?: Record<string, string>;
  /** Login method to pick when the agent asks for one. Only for methods that use a login made earlier in a terminal, and open no window. */
  authenticate?: string;
}

export const knownAgents: AcpAgent[] = [
  { id: 'antigravity', command: 'antigravity', args: ['acp', '--process-per-session'] },
  { id: 'copilot', command: 'copilot', args: ['--acp'] },
  { id: 'cursor', command: 'cursor-agent', args: ['acp'], authenticate: 'cursor_login', env: { NO_OPEN_BROWSER: '1' } },
  { id: 'gemini', command: 'gemini', args: ['--acp'] },
  { id: 'goose', command: 'goose', args: ['acp'] },
  { id: 'kimi', command: 'kimi', args: ['acp'] },
  { id: 'opencode', command: 'opencode', args: ['acp'] },
  { id: 'qwen', command: 'qwen', args: ['--acp'] },
];
