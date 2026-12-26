import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './app.tsx';
import { connection } from './connection.ts';
import './style.css';
import './tasks.css';

void connection.start();
createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);
