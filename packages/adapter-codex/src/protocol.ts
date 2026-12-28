// The part of the Codex app-server protocol this adapter uses, written by hand.
// `npm run check:codex` compares it with the installed server, because the
// protocol is experimental and the server updates itself.
export const testedVersion = '0.179.0';

export type ThreadStatus = { type: 'notLoaded' | 'idle' | 'systemError' } | { type: 'active'; activeFlags: ('waitingOnApproval' | 'waitingOnUserInput')[] };

export interface Thread {
  id: string;
  name: string | null;
  preview: string;
  cwd: string;
  model: string | null;
  updatedAt: number;
  status: ThreadStatus;
  gitInfo: { branch?: string | null } | null;
}

export interface Model {
  id: string;
  /** What a thread calls it. */
  model: string;
  displayName: string;
  description: string;
  hidden: boolean;
  supportedReasoningEfforts: { reasoningEffort: string }[];
  defaultReasoningEffort: string;
  isDefault: boolean;
  serviceTiers: { id: string; name: string; description: string }[];
}

export interface Skill {
  name: string;
  description: string;
  shortDescription?: string;
  interface?: { shortDescription?: string } | null;
  path: string;
  enabled: boolean;
}

interface LimitWindow {
  usedPercent: number;
  windowDurationMins: number | null;
  resetsAt: number | null;
}
/** Null where the server does not say, also in an update: then the last value stands. */
export interface RateLimits {
  limitId: string | null;
  limitName: string | null;
  primary: LimitWindow | null;
  secondary: LimitWindow | null;
  planType: string | null;
}

export const used = {
  clientRequests: [
    'initialize', 'model/list', 'config/read', 'thread/start', 'thread/resume', 'thread/fork', 'thread/list', 'thread/loaded/list', 'thread/read', 'thread/unsubscribe',
    'thread/items/list', 'thread/turns/list', 'turn/start', 'turn/steer', 'turn/interrupt',
    'account/rateLimits/read', 'skills/list', 'thread/settings/update', 'thread/name/set', 'thread/compact/start', 'review/start', 'thread/goal/get', 'thread/goal/set', 'thread/goal/clear',
  ],
  serverRequests: [
    'item/commandExecution/requestApproval', 'item/fileChange/requestApproval', 'item/permissions/requestApproval',
    'item/tool/requestUserInput', 'mcpServer/elicitation/request',
  ],
  notifications: [
    'thread/status/changed', 'thread/settings/updated', 'thread/name/updated', 'turn/started', 'turn/completed', 'turn/plan/updated', 'item/started', 'item/completed',
    'serverRequest/resolved', 'mcpServer/startupStatus/updated', 'error', 'account/rateLimits/updated', 'thread/tokenUsage/updated',
  ],
  /** Type name in the generated schema, and the fields read from it. */
  fields: {
    Model: ['id', 'model', 'displayName', 'description', 'hidden', 'supportedReasoningEfforts', 'defaultReasoningEffort', 'isDefault', 'serviceTiers'],
    Config: ['model', 'model_reasoning_effort'],
    GetAccountRateLimitsResponse: ['rateLimits', 'rateLimitsByLimitId'],
    RateLimitSnapshot: ['limitId', 'limitName', 'primary', 'secondary', 'planType'],
    RateLimitWindow: ['usedPercent', 'windowDurationMins', 'resetsAt'],
    ThreadTokenUsage: ['last', 'modelContextWindow'],
    SkillMetadata: ['name', 'description', 'shortDescription', 'interface', 'path', 'enabled'],
    ThreadSettings: ['model', 'effort', 'serviceTier', 'collaborationMode'],
    ThreadSettingsUpdateParams: ['threadId', 'model', 'effort', 'serviceTier', 'collaborationMode'],
    ReviewStartParams: ['threadId', 'target'],
    ThreadGoalSetParams: ['threadId', 'origin', 'objective', 'status'],
    Thread: ['id', 'name', 'preview', 'cwd', 'model', 'updatedAt', 'status', 'gitInfo'],
    ThreadStartResponse: ['thread', 'model', 'reasoningEffort', 'serviceTier', 'approvalsReviewer', 'approvalPolicy'],
    ThreadResumeResponse: ['thread', 'model', 'reasoningEffort', 'serviceTier', 'approvalsReviewer', 'approvalPolicy'],
    CommandExecutionRequestApprovalParams: ['threadId', 'turnId', 'itemId', 'command', 'cwd', 'reason', 'networkApprovalContext', 'kind'],
    FileChangeRequestApprovalParams: ['threadId', 'turnId', 'itemId', 'reason'],
    McpServerStatusUpdatedNotification: ['threadId', 'name', 'status'],
    TurnSteerParams: ['threadId', 'input', 'expectedTurnId'],
    ThreadStartParams: ['model', 'config', 'developerInstructions', 'ephemeral'],
    ThreadResumeParams: ['config', 'developerInstructions'],
    TurnStartParams: ['effort', 'outputSchema'],
    TurnPlanUpdatedNotification: ['threadId', 'plan'],
    TurnPlanStep: ['step', 'status'],
    ErrorNotification: ['error', 'willRetry', 'threadId'],
  } as Record<string, string[]>,
};
