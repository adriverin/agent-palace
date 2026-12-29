// Which agents the page shows, and what is searched. It is one thing for the whole page, because a
// count anywhere on it can be clicked, and it is kept, so that the page comes back as it was.
import { useSyncExternalStore } from 'react';
import { kinds, type Filter } from './model.ts';

export interface Shown {
  filter: Filter;
  query: string;
}
const key = 'acc-shown', listeners = new Set<() => void>();
function load(): Shown {
  try {
    const { filter, query } = JSON.parse(localStorage.getItem(key) ?? '');
    return { filter: filter === 'open' || kinds.includes(filter) ? filter : 'open', query: typeof query === 'string' ? query : '' };
  } catch {
    return { filter: 'open', query: '' };
  }
}
let now = load();

export function show(change: Partial<Shown>) {
  now = { ...now, ...change };
  localStorage.setItem(key, JSON.stringify(now));
  for (const l of listeners) l();
}
/** Only these, or all again if it is these already. */
export const toggle = (filter: Filter) => show({ filter: now.filter === filter ? 'open' : filter });
export const useShown = () => useSyncExternalStore((l) => { listeners.add(l); return () => void listeners.delete(l); }, () => now);
