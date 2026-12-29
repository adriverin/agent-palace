// What one writes in: the message bar, the conversation of an agent, and the card of one that has not started. It is the
// same everywhere: what is chosen above, then the files, and below them the paper clip, the field and the arrow that sends.
import { useEffect, useState, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import { AttachButton, AttachMore, Chips, type Files } from './attach.tsx';
import { IconButton } from './bits.tsx';
import type { useCommands } from './commands.tsx';
import { LongText } from './field.tsx';
import { icons } from './icons.tsx';

export interface Text {
  label: string;
  placeholder: string;
  value: string;
  onChange: (text: string) => void;
  field: RefObject<HTMLTextAreaElement | null>;
  commands: ReturnType<typeof useCommands>;
  onFocus?: () => void;
}

export function Writer({ note, choices, files, cwd, shut = false, text: t, long, hint, send, onSend }: {
  /** What has to be known before it is sent. */
  note?: ReactNode;
  choices: ReactNode;
  files: Files;
  /** The folder in which files are looked for. */
  cwd: string;
  /** Nothing can be written now. */
  shut?: boolean;
  text: Text;
  /** The field is for a long text. In it Enter makes a new line, and only with ⌘ it sends. `whole`: all of it is shown, however long it is. */
  long?: { whole: boolean; onBlur: () => void };
  /** Beside the arrow. */
  hint?: ReactNode;
  /** `label`: what the arrow does, for its tip and for who cannot see it. */
  send: { label: string; off: boolean };
  /** Enter in the field. The arrow submits the form. */
  onSend: () => void;
}) {
  const [adding, setAdding] = useState(false), { field, value, commands } = t;
  useEffect(() => { const el = field.current; if (el && !long) { el.style.height = 'auto'; el.style.height = `${Math.min(el.scrollHeight, 200)}px`; } }, [value]);
  const props = {
    'aria-label': t.label, ...commands.props, placeholder: t.placeholder, value, disabled: shut, onFocus: t.onFocus, onChange: (e: { target: { value: string } }) => t.onChange(e.target.value),
    onKeyDown: (e: KeyboardEvent) => { if (!commands.onKeyDown(e) && e.key === 'Enter' && (long ? e.metaKey || e.ctrlKey : !e.shiftKey) && !e.nativeEvent.isComposing) { e.preventDefault(); onSend(); } },
  };
  const written = long ? <LongText field={field} {...props} {...long} up rows={4} /> : <textarea ref={field} rows={1} {...props} />;
  return (
    <>
      {note}
      <div className="writer-row choices">{choices}</div>
      <Chips files={files} />
      {adding && <AttachMore files={files} cwd={cwd} onClose={() => { setAdding(false); field.current?.focus(); }} />}
      {/* What has to be read to its end is above the arrow, not beside it. */}
      {long?.whole && <div className="writer-row">{written}</div>}
      <div className="writer-row">
        <AttachButton open={adding} onOpen={setAdding} disabled={shut} />
        {long?.whole ? <span className="spring" /> : written}
        {hint}
        <IconButton type="submit" className="send" label={send.label} disabled={send.off}>{icons.up}</IconButton>
      </div>
    </>
  );
}
