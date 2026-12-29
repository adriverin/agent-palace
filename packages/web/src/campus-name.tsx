// Names that are changed where they stand, and longer texts that show their beginning.
import { useEffect, useRef, useState } from 'react';
import type { BuildingPlace } from '@acc/campus/world';
import { IconButton, Problem, useAction } from './bits.tsx';
import { connection } from './connection.ts';
import { icons } from './icons.tsx';

/** A double-click or the pencil changes it. Enter saves, Escape leaves it as it was. */
export function Name({ value, what, onSave }: { value: string; /** What is renamed, for who cannot see it: `the task`. */ what: string; onSave: (name: string) => Promise<unknown> }) {
  const [draft, setDraft] = useState<string | null>(null), { run, busy, error, setError } = useAction(), over = useRef(false);
  const begin = () => { over.current = false; setError(''); setDraft(value); };
  const end = async (save: boolean) => {
    // Taking the field away takes the cursor out of it, too.
    if (over.current || draft === null) return;
    over.current = true;
    if (save && draft.trim() && draft.trim() !== value && !(await run(() => onSave(draft.trim())))) return void (over.current = false);
    setDraft(null);
  };
  return (
    <span className="campus-name">
      {draft === null ? <span><strong title={value} onDoubleClick={begin}>{value || 'Untitled'}</strong><IconButton label={`Rename ${what}`} title="Rename (or double-click the name)" onClick={begin}>{icons.pencil}</IconButton></span>
        : <input ref={(el) => { if (el && document.activeElement !== el && !over.current) { el.focus(); el.select(); } }} type="text" aria-label={`Name of ${what}`} value={draft} disabled={busy} onChange={(e) => setDraft(e.target.value)} onBlur={() => void end(true)}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || (e.key !== 'Enter' && e.key !== 'Escape')) return;
              // Escape would also close what the name stands on.
              e.preventDefault();
              e.stopPropagation();
              void end(e.key === 'Enter');
            }} />}
      <Problem>{error}</Problem>
    </span>
  );
}

/** The same as in the task on the dashboard: its code, its lines and its building stay. A sign that said something else says the new name from then on. */
export async function renameTask(project: string, from: string, to: string, b: BuildingPlace) {
  await connection.call('rename_task', { project, name: from, to });
  if (b.label !== undefined) await connection.call('campus_edit', { edits: [{ type: 'rename', id: b.id, name: '' }] });
}

/** Its first lines, with a button for the rest if there is more. */
export function Long({ children: text, lines, className = '' }: { children: string; lines: number; className?: string }) {
  const el = useRef<HTMLParagraphElement>(null), [all, setAll] = useState(false), [more, setMore] = useState(false);
  useEffect(() => { if (!all && el.current) setMore(el.current.scrollHeight > el.current.clientHeight + 2); }, [text, lines, all]);
  return <>
    <p ref={el} className={`campus-long ${className}`} style={all ? undefined : { WebkitLineClamp: lines, display: '-webkit-box' }}>{text}</p>
    {more && <button type="button" className="link" aria-expanded={all} onClick={() => setAll(!all)}>{all ? 'Less' : 'More'}</button>}
  </>;
}
