import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './app.tsx';
import { connection } from './connection.ts';
import './style.css';
import './tasks.css';
import './talk.css';

void connection.start();
createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);

// For campus.js, which has the same React, the same connection and the same parts as this (scripts/build-web.ts).
export { memo, useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
export { createPortal } from 'react-dom';
export { Fragment, jsx, jsxs } from 'react/jsx-runtime';
export { IconButton, Problem, Split, useActs, useAction, useMedia, useStore } from './bits.tsx';
export { icons } from './icons.tsx';
export { connection };
export { Dialog } from './dialogs.tsx';
export { ModelField } from './models.tsx';
export { FolderInput } from './new-project.tsx';
export { Story } from './story.tsx';
export { useOpenAgents } from './overview.tsx';
export { AddSubtask, TaskProgress } from './subtasks.tsx';
export { agentName, briefOf, bucket, bucketLabel, counts, goal, isChat, isLead, modelName, news, onBoard, plannedStatus, progress, projectBrief, projectOf, shortName, status, storedProject, taskTarget, visible } from './model.ts';
