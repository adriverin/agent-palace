import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './app.tsx';
import { command, connection } from './connection.ts';
import './style.css';
import './tasks.css';
import './standing.css';
import './talk.css';

void connection.start();
createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);

// For campus.js, which has the same React, the same connection and the same parts as this (scripts/build-web.ts).
export { memo, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
export { createPortal } from 'react-dom';
export { Fragment, jsx, jsxs } from 'react/jsx-runtime';
export { Code, IconButton, Problem, Split, StepsBar, Summarise, useActs, useAction, useMedia, useNow, useStore } from './bits.tsx';
export { Avatar, icons, Kind, Sign } from './icons.tsx';
export { KeysAndSigns } from './guide.tsx';
export { Entry } from './inbox.tsx';
export { meant } from './request.tsx';
export { command, connection };
export { Dialog } from './dialogs.tsx';
export { ModelField } from './models.tsx';
export { FolderInput } from './new-project.tsx';
export { Ahead, History, usePast } from './story.tsx';
export { useOpenAgents } from './overview.tsx';
export { TaskProgress } from './subtasks.tsx';
export { ago, agentName, before, briefOf, bucket, compose, delivery, goOn, outdated, plainStep, workOn, bucketLabel, countOf, counts, goal, inWords, isChat, isLead, modelName, news, onBoard, plannedRule, progress, projectBrief, projectOf, shortName, standing, status, storedProject, tallyOf, taskBrief, taskTarget, visible, waitsFor } from './model.ts';
