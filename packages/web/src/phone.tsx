import { useEffect, useState } from 'react';
import { encode } from 'uqr';
import { IconButton, Problem, useAction, useNow, useStore } from './bits.tsx';
import { connection } from './connection.ts';
import { Dialog, Switch } from './dialogs.tsx';
import { icons } from './icons.tsx';
import { ago } from './model.ts';

/** Drawn dark on white in both appearances: not every camera reads the reverse. */
function Code({ text }: { text: string }) {
  const { data, size } = encode(text, { ecc: 'M', border: 2 });
  return (
    <svg className="qr" viewBox={`0 0 ${size} ${size}`} role="img" aria-label="Code to scan" shapeRendering="crispEdges">
      <rect width={size} height={size} fill="#fff" />
      <path fill="#000" d={data.flatMap((row, y) => row.flatMap((on, x) => (on ? [`M${x} ${y}h1v1h-1z`] : []))).join('')} />
    </svg>
  );
}

/** Lets phones and other computers in, and shows which ones may. */
export function PhoneSheet({ onClose }: { onClose: () => void }) {
  const { settings, devices } = useStore(), now = useNow();
  const { run, busy, error } = useAction();
  const [invite, setInvite] = useState<{ links: string[]; tailscale?: string[]; until: number } | null>(null);
  const [byName, setByName] = useState(true);
  /** Through Tailscale it works at home as well, so that comes first where this Mac has it. */
  const [near, setNear] = useState(false);
  const [copied, setCopied] = useState('');
  const on = settings.network, known = devices.map((d) => d.id).join();
  const ask = () => run(async () => setInvite(await connection.call('invite')));
  // A code works once, so there is a new one as soon as a device has used it.
  useEffect(() => { if (on) void ask(); else setInvite(null); }, [on, known]);
  const home = invite?.links ?? [], away = invite?.tailscale ?? [], far = away.length > 0 && !(near && home.length);
  const [name, ...numbers] = far ? away : home, link = byName || !numbers[0] ? name : numbers[0], late = !!invite && now > invite.until;
  const page = link?.replace(/#.*/, '');
  return (
    <Dialog title="Open on phone" onClose={onClose}>
      <div className="settings">
        <Switch label="Let other devices connect" note="Each one needs a code from this page." info="On your Wi-Fi, or anywhere with Tailscale. While this is on, a Mac that is plugged in stays awake." on={on} busy={busy} onChange={(x) => void run(() => connection.call('network', { on: x }))} />
      </div>
      {on && home.length > 0 && away.length > 0 && (
        <div className="segments" role="group" aria-label="Where the phone is">
          <button aria-pressed={far} onClick={() => setNear(false)}>Tailscale</button>
          <button aria-pressed={!far} onClick={() => setNear(true)}>Same Wi-Fi</button>
        </div>
      )}
      {on && link && (
        <div className="pairing">
          {late ? <div className="qr late"><button onClick={() => void ask()}>New code</button></div> : <Code text={link} />}
          <ol>
            <li>{far ? 'Turn on Tailscale on the phone, with the account of this computer.' : 'Connect the phone to the Wi-Fi of this computer.'}</li>
            <li>Scan the code and open the link.</li>
            <li>Next time, open <strong className="address">{page}</strong></li>
          </ol>
          <div className="buttons small">
            {!late && <button title="For a computer, or the Home Screen of an iPhone" onClick={() => void run(async () => { await navigator.clipboard.writeText(link); setCopied(link); })}>{copied === link ? 'Copied' : 'Copy link'}</button>}
            {numbers.length > 0 && <button onClick={() => setByName(!byName)}>{byName ? 'It does not open' : 'Use the name'}</button>}
          </div>
          {!byName && <p className="why">This code uses the number of your computer{far ? '' : ', which can change: then the phone needs a new code'}. Keep the computer awake, and allow “node” to accept connections if it asks.</p>}
        </div>
      )}
      {devices.length > 0 && (
        <section className="devices" aria-label="Devices">
          <h3>Devices</h3>
          <ul>{devices.map((d) => <li key={d.id}>{icons.phone}<span><strong>{d.name}</strong><small>Last here {ago(now - d.seenAt)}</small></span><IconButton label={`Remove ${d.name}`} disabled={busy} onClick={() => void run(() => connection.call('remove_device', { id: d.id }))}>{icons.close}</IconButton></li>)}</ul>
        </section>
      )}
      <Problem>{error}</Problem>
      <p className="why">A device can do all that you can here, also give permissions. Messages are encrypted, but the page itself has no HTTPS: without Tailscale, use only a network you trust.</p>
    </Dialog>
  );
}
