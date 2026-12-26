import { useState } from 'react';
import { IconButton, useAction, useStore } from './bits.tsx';
import { connection, here } from './connection.ts';
import { Hub, icons } from './icons.tsx';

function Paste() {
  const [link, setLink] = useState(''), { run, busy } = useAction();
  return (
    <form className="own" onSubmit={(e) => { e.preventDefault(); void run(() => connection.enter(link)); }}>
      <input type="text" aria-label="Link" placeholder="Or paste the link here" autoComplete="off" autoCapitalize="off" spellCheck={false} value={link} onChange={(e) => setLink(e.target.value)} />
      <IconButton className="send" type="submit" label="Connect" disabled={busy || !link.trim()}>{icons.up}</IconButton>
    </form>
  );
}

/** What a browser sees before it is let in. */
export function Door() {
  const { door } = useStore();
  return (
    <main className="locked">
      <Hub size={56} />
      <h1>Control Centre</h1>
      {!here ? (
        <>
          <p role="status">{door.said === 'code' ? 'This code has been used already or is too old.' : 'This device is not connected yet.'}</p>
          <p>On your Mac, open the Control Centre, press the dots at the top, then “Open on a phone”, and scan the {door.said === 'code' ? 'new ' : ''}code with the camera of this device.</p>
          <Paste />
        </>
      ) : door.number ? (
        <>
          <p>Your Mac asks whether this browser may come in. Allow it there if it shows this number:</p>
          <p className="number" aria-live="polite">{door.number}</p>
          <p className="why">The question may be behind this window.</p>
        </>
      ) : door.said === 'cannot' ? (
        <><p>This browser is not signed in, and your Mac could not ask you about it. Run this in the folder of the Control Centre, with the name of this browser. It opens a page that is signed in.</p><pre className="code">npm run acc -- open "Google Chrome"</pre></>
      ) : (
        <>
          <p>{door.said === 'refused' ? 'This browser was not let in.' : door.said === 'busy' ? 'Your Mac is asking already, or someone has just refused. Try again in half a minute.' : 'This browser is not signed in.'}</p>
          <button className="primary" onClick={() => void connection.askMac()}>Ask again</button>
        </>
      )}
    </main>
  );
}
