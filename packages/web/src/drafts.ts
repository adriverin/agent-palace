// Prompts that were begun and not sent, by the key of the agent. They are kept in the browser, each
// by itself, so that two pages do not write over each other, and last over a restart of the Mac.
import { useEffect, useRef } from 'react';
import { hasFiles, moveFiles } from './attach.tsx';

const name = (key: string) => `acc-draft ${key}`;
export function draftOf(key: string): string {
  try { return localStorage.getItem(name(key)) ?? ''; } catch { return ''; }
}
/** Also for a prompt that was begun elsewhere. */
export function setDraft(key: string, text: string) {
  try { if (text) localStorage.setItem(name(key), text); else localStorage.removeItem(name(key)); } catch { /* no room: then it lasts as long as the field */ }
}
/** Something was begun there: a text, or files that go with one. */
export const begun = (key: string): boolean => !!draftOf(key) || hasFiles(key);
/** A card has become an agent. */
export function moveDraft(from: string, to: string) {
  const text = draftOf(from);
  setDraft(from, '');
  if (text) setDraft(to, text);
  moveFiles(from, to);
}
/** For a field in a dialog. What was begun there comes back, unless there is something in it. Returns what to call once it was sent. */
export function useDraft(key: string, text: string, set: (text: string) => void): () => void {
  const sent = useRef(false), first = useRef(true);
  useEffect(() => {
    if (first.current) { first.current = false; const was = draftOf(key); if (was && !text) return set(was); }
    if (!sent.current) setDraft(key, text);
  }, [text]);
  return () => { sent.current = true; setDraft(key, ''); };
}
