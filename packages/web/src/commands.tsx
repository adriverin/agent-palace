import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import type { Command } from '@acc/core';
import { connection } from './connection.ts';
import { matching, typedCommand } from './model.ts';

/** Who gets the text: an agent that is here, or one that would start in a folder. */
export type Receiver = { key: string } | { adapter: string; cwd: string };

const known = new Map<string, { at: number; list: Promise<Command[]> }>();
/** Kept for a minute. If it cannot be read, there is no list, and what is typed is sent as it is. */
function load(of: Receiver): Promise<Command[]> {
  const id = JSON.stringify(of), was = known.get(id);
  if (was && Date.now() - was.at < 60_000) return was.list;
  const list = connection.call('commands', of).catch((): Command[] => (known.delete(id), []));
  known.set(id, { at: Date.now(), list });
  return list;
}

/**
 * The commands of an agent, offered while one is typed: `/` at the beginning, or `$` for a skill
 * of Codex. Gives what to put near the field, and what the field has to pass on. The text stays
 * an ordinary text, and it is the agent that acts on it.
 */
export function useCommands({ of, text, setText, field }: { /** Null while the text goes to nobody, or to several. */ of: Receiver | null; text: string; setText: (t: string) => void; field: RefObject<HTMLTextAreaElement | null> }) {
  const [caret, setCaret] = useState(0), [all, setAll] = useState<{ id: string; list: Command[] } | null>(null), [at, setAt] = useState(0), [closed, setClosed] = useState('');
  const list = useRef<HTMLUListElement>(null), name = useId(), jump = useRef<number | null>(null);
  const id = of ? JSON.stringify(of) : '', typed = of ? typedCommand(text, caret) : null, begun = !!typed;
  useEffect(() => {
    if (!begun) return setClosed('');
    let current = true;
    void load(JSON.parse(id)).then((l) => current && setAll({ id, list: l }));
    return () => { current = false; };
  }, [begun, id]);
  const found = typed && all?.id === id && closed !== typed.word[0] ? matching(all.list, typed.word) : [], chosen = found[Math.min(at, found.length - 1)];
  useEffect(() => setAt(0), [typed?.word]);
  useEffect(() => { list.current?.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' }); }, [chosen]);

  const pick = (c: Command) => {
    const before = `${text.slice(0, typed!.from)}${c.name} `, after = text.slice(typed!.from + typed!.word.length).replace(/^ /, '');
    setText(before + after);
    setCaret(before.length);
    jump.current = before.length;
    field.current?.focus();
  };
  // With the new text, and before the next key: a browser puts the cursor at the end.
  useLayoutEffect(() => {
    if (jump.current !== null) field.current?.setSelectionRange(jump.current, jump.current);
    jump.current = null;
  }, [text]);
  /** Whether the key was meant for the list. */
  const onKeyDown = (e: KeyboardEvent): boolean => {
    if (!chosen || e.nativeEvent.isComposing) return false;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') setAt((Math.min(at, found.length - 1) + (e.key === 'ArrowDown' ? 1 : found.length - 1)) % found.length);
    else if (e.key === 'Escape') setClosed(typed!.word[0]!);
    // A name that is complete is sent. Nothing starts with the key that only chooses.
    else if (e.key === 'Tab' && !e.shiftKey || (e.key === 'Enter' && !e.shiftKey && ![chosen.name, ...(chosen.also ?? [])].includes(typed!.word))) pick(chosen);
    else return false;
    e.preventDefault();
    e.stopPropagation();
    return true;
  };
  const follow = (e: { currentTarget: HTMLTextAreaElement }) => setCaret(e.currentTarget.selectionStart);
  const items: ReactNode = chosen ? (
    <ul className="commands" ref={list} id={name} role="listbox" aria-label="Commands" onPointerDown={(e) => e.preventDefault()}>
      {found.map((c, i) => (
        <li key={c.name} id={`${name}-${i}`} role="option" aria-selected={c === chosen} onClick={() => pick(c)} onPointerMove={() => i !== at && setAt(i)}>
          <span><b>{c.name}</b>{c.hint && <i>{c.hint}</i>}</span><small>{c.about}</small>
        </li>
      ))}
    </ul>
  ) : null;
  return {
    items, onKeyDown,
    props: {
      // Typing does not always count as a selection.
      onInput: follow, onSelect: follow,
      'aria-autocomplete': 'list' as const, ...(chosen ? { 'aria-controls': name, 'aria-activedescendant': `${name}-${found.indexOf(chosen)}` } : {}),
    },
  };
}
