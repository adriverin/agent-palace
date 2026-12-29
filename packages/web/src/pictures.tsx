// Images of a conversation: those that the user added, and those that an agent looked at or made. The page gets
// them over its connection and only for an item of a conversation, so no address leads to a file of the Mac.
import { useEffect, useRef, useState } from 'react';
import type { Picture as Data } from '@acc/core';
import { IconButton } from './bits.tsx';
import { connection } from './connection.ts';
import { icons } from './icons.tsx';

interface Load {
  method: 'image' | 'preview';
  params: { key: string; item: string; n: number } | { path: string };
}
/** Those that were shown last, by what was asked for. */
const seen = new Map<string, string>(), most = 120;
async function fetchOne(l: Load): Promise<string | null> {
  const id = JSON.stringify(l), known = seen.get(id);
  if (known) return known;
  const got: Data | null = await connection.call(l.method, l.params);
  if (!got) return null;
  const url = URL.createObjectURL(new Blob([Uint8Array.from(atob(got.data), (c) => c.charCodeAt(0))], { type: got.type }));
  seen.set(id, url);
  // The page still shows the others, and an image that is there needs its address no longer.
  if (seen.size > most) { const [first, old] = seen.entries().next().value!; seen.delete(first); URL.revokeObjectURL(old); }
  return url;
}

/** A small view, and a large one on a click. It is asked for once it comes into sight: a folded step shows none. */
export function Picture({ name, src: given, load }: { name: string; src?: string; load?: Load }) {
  const [src, setSrc] = useState(given ?? ''), [gone, setGone] = useState(false), [large, setLarge] = useState(false), box = useRef<HTMLButtonElement>(null), what = JSON.stringify(load);
  useEffect(() => {
    if (given) return setSrc(given);
    if (!load) return;
    let current = true, tries = 0, timer: ReturnType<typeof setTimeout> | undefined;
    const ask = () => void fetchOne(load).catch(() => null).then((url) => {
      if (!current) return;
      if (url) return setSrc(url);
      // An agent writes down a moment later what it was sent or has seen.
      if (load.method === 'image' && ++tries < 4) timer = setTimeout(ask, 1200);
      else setGone(true);
    });
    const watch = new IntersectionObserver(([e]) => { if (e!.isIntersecting) { watch.disconnect(); ask(); } }, { rootMargin: '200px' });
    watch.observe(box.current!);
    return () => { current = false; clearTimeout(timer); watch.disconnect(); };
  }, [given, what]);
  return (
    <>
      <button type="button" className={`picture ${gone ? 'gone' : ''}`} ref={box} aria-label={gone ? `${name} cannot be shown` : `Show ${name} large`} title={gone ? 'It cannot be shown any more' : name} disabled={!src || gone} onClick={() => setLarge(true)}>
        {src && !gone ? <img src={src} alt={name} onError={() => setGone(true)} /> : gone && icons.file}
      </button>
      {large && <Large name={name} src={src} onClose={() => setLarge(false)} />}
    </>
  );
}

function Large({ name, src, onClose }: { name: string; src: string; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null), [whole, setWhole] = useState(false);
  useEffect(() => ref.current!.showModal(), []);
  return (
    <dialog className="large-picture" ref={ref} aria-label={name} onKeyDown={(e) => e.key === 'Escape' && e.stopPropagation()} onClose={(e) => { e.stopPropagation(); onClose(); }} onClick={(e) => { e.stopPropagation(); if (e.target === ref.current) ref.current.close(); }}>
      <div className="row"><strong>{name}</strong><span className="spring" /><button type="button" aria-pressed={whole} onClick={() => setWhole(!whole)}>{whole ? 'Fit' : 'Full size'}</button><IconButton label="Close the image" onClick={() => ref.current!.close()}>{icons.close}</IconButton></div>
      <div className={`view ${whole ? 'whole' : ''}`}><img src={src} alt={name} /></div>
    </dialog>
  );
}

/** The images of an item of a conversation. */
export const Pictures = ({ of: key, item, count, names = [] }: { of: string; item: string; count: number; names?: string[] }) => (
  <div className="pictures">{Array.from({ length: Math.min(count, 20) }, (_, n) => <Picture key={n} name={names[n] ?? (count > 1 ? `Image ${n + 1}` : 'Image')} load={{ method: 'image', params: { key, item, n } }} />)}</div>
);
