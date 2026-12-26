import type { ReactNode } from 'react';
import { IconButton, useDrop } from './bits.tsx';
import { icons } from './icons.tsx';

export interface Choice { label: string; icon: ReactNode; disabled?: boolean; run: () => void }

/** What is needed now and then, behind one button. */
export function More({ choices }: { choices: Choice[] }) {
  const { open, toggle, close, on } = useDrop();
  return (
    <div className="more" {...on}>
      <IconButton label="More" aria-expanded={open} onClick={toggle}>{icons.more}</IconButton>
      {open && <ul>{choices.map((c) => <li key={c.label}><button disabled={c.disabled} onClick={() => { close(); c.run(); }}>{c.icon}{c.label}</button></li>)}</ul>}
    </div>
  );
}
