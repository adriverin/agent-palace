// What is open is kept in the address, so that a reload, a bookmark and the back
// button of a phone do what one expects.
import { useCallback, useSyncExternalStore } from 'react';

export interface Place {
  /** As it is shown. Null: all projects. */
  project: string | null;
  /** The key of the open agent. */
  agent: string | null;
  /** Shown as a campus. Left out in a change: as before. */
  campus?: boolean;
}
export function read(hash: string): Place {
  const q = new URLSearchParams(hash.replace(/^#/, ''));
  return { project: q.get('p'), agent: q.get('s'), campus: q.get('view') === 'campus' };
}
export function write({ project, agent, campus }: Place): string {
  const q = new URLSearchParams({ ...(project ? { p: project } : {}), ...(agent ? { s: agent } : {}), ...(campus ? { view: 'campus' } : {}) });
  return q.size ? `#${q}` : '/';
}

const last = 'acc-place';
/** The page was opened without an address, as when the app starts: back to what was open. On a phone, what needs the user comes first. */
export function returnToLast() {
  const was = localStorage.getItem(last);
  if (was?.startsWith('#') && !matchMedia('(max-width: 760px)').matches) history.replaceState(null, '', was);
}
export const rememberPlace = (at: Place) => localStorage.setItem(last, write(at));

const listeners = new Set<() => void>();
const changed = () => { for (const l of listeners) l(); };
addEventListener('popstate', changed);
const subscribe = (l: () => void) => (listeners.add(l), () => void listeners.delete(l));

/**
 * The place, and a way to another one. Opening something can be undone with the back button; closing it does just that.
 * `instead`: nothing was opened, so there is nothing to go back to.
 */
export function usePlace(): [Place, (to: Place, instead?: boolean) => void] {
  const hash = useSyncExternalStore(subscribe, () => location.hash);
  const go = useCallback((next: Place, instead = false) => {
    const from = read(location.hash), to = { campus: from.campus, ...next };
    const address = write(to), under = history.state?.under as string | undefined;
    if (write(from) === address) return;
    if (instead || from.campus !== to.campus) {
      if (instead) history.replaceState(history.state, '', address);
      else history.pushState(null, '', address);
      return changed();
    }
    if (from.agent && !to.agent && under === address) return history.back();
    // From one agent to the next is not a step deeper.
    if (from.agent && from.project === to.project) history.replaceState(to.agent ? { under } : null, '', address);
    // Beside an open agent one can go on to another project. Closing it then stays there.
    else history.pushState(to.agent && !from.agent ? { under: write({ ...to, agent: null }) } : null, '', address);
    changed();
  }, []);
  return [read(hash), go];
}
