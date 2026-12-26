// What is open is kept in the address, so that a reload, a bookmark and the back
// button of a phone do what one expects.
import { useCallback, useSyncExternalStore } from 'react';

export interface Place {
  /** As it is shown. Null: all projects. */
  project: string | null;
  /** The key of the open agent. */
  agent: string | null;
}
export function read(hash: string): Place {
  const q = new URLSearchParams(hash.replace(/^#/, ''));
  return { project: q.get('p'), agent: q.get('s') };
}
export function write({ project, agent }: Place): string {
  const q = new URLSearchParams({ ...(project ? { p: project } : {}), ...(agent ? { s: agent } : {}) });
  return q.size ? `#${q}` : '/';
}

const listeners = new Set<() => void>();
const changed = () => { for (const l of listeners) l(); };
addEventListener('popstate', changed);
const subscribe = (l: () => void) => (listeners.add(l), () => void listeners.delete(l));

/** The place, and a way to another one. Opening something can be undone with the back button; closing it does just that. */
export function usePlace(): [Place, (to: Place) => void] {
  const hash = useSyncExternalStore(subscribe, () => location.hash);
  const go = useCallback((to: Place) => {
    const from = read(location.hash), address = write(to), under = history.state?.under as string | undefined;
    if (write(from) === address) return;
    if (from.agent && !to.agent && under === address) return history.back();
    // From one agent to the next is not a step deeper.
    if (from.agent && from.project === to.project) history.replaceState(to.agent ? { under } : null, '', address);
    else history.pushState(to.agent ? { under: write({ ...to, agent: null }) } : null, '', address);
    changed();
  }, []);
  return [read(hash), go];
}
