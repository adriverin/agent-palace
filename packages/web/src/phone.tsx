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
    <Dialog title="Open on a phone" onClose={onClose}>
      <div className="settings">
        <Switch label="Let other devices connect" note="Phones, tablets and other computers: on your Wi-Fi, and from anywhere with Tailscale. Each one needs a code from this page. While this is on, your Mac does not fall asleep by itself as long as it is plugged in." on={on} busy={busy} onChange={(x) => void run(() => connection.call('network', { on: x }))} />
      </div>
      {on && home.length > 0 && away.length > 0 && (
        <div className="segments" role="group" aria-label="Where the phone is">
          <button aria-pressed={far} onClick={() => setNear(false)}>Anywhere, with Tailscale</button>
          <button aria-pressed={!far} onClick={() => setNear(true)}>On the same Wi-Fi</button>
        </div>
      )}
      {on && link && (
        <div className="pairing">
          {late ? <div className="qr late"><button onClick={() => void ask()}>New code</button></div> : <Code text={link} />}
          <ol>
            <li>{far ? 'Switch on Tailscale on the phone, signed in to the same network as on this Mac.' : 'Connect the phone to the same Wi-Fi as this Mac.'}</li>
            <li>Point its camera at the code and open the link.</li>
            <li>That is all. Next time, just open <strong className="address">{page}</strong></li>
          </ol>
          <div className="buttons small">
            {!late && <button title="For a computer, or for an icon on the Home Screen of an iPhone" onClick={() => void run(async () => { await navigator.clipboard.writeText(link); setCopied(link); })}>{copied === link ? 'Copied' : 'Copy link'}</button>}
            {numbers.length > 0 && <button onClick={() => setByName(!byName)}>{byName ? 'It does not open' : 'Use the name again'}</button>}
          </div>
          {!byName && <p className="why">This code uses the number of your Mac instead of its name. {far ? 'Tailscale keeps it the same.' : 'It can change, and then the phone needs a new code.'} The Mac has to be awake, and if it asks whether “node” may accept connections, allow that.</p>}
        </div>
      )}
      {devices.length > 0 && (
        <section className="devices" aria-label="Devices">
          <h3>Devices</h3>
          <ul>{devices.map((d) => <li key={d.id}>{icons.phone}<span><strong>{d.name}</strong><small>Last here {ago(now - d.seenAt)}</small></span><IconButton label={`Remove ${d.name}`} disabled={busy} onClick={() => void run(() => connection.call('remove_device', { id: d.id }))}>{icons.close}</IconButton></li>)}</ul>
        </section>
      )}
      <Problem>{error}</Problem>
      <p className="why">A device can do what you can do here, also give permissions. What it sends and receives is encrypted with a key of its own. The page itself comes without HTTPS. Tailscale encrypts it on the way, a Wi-Fi may not, so use that only where you trust the network.</p>
    </Dialog>
  );
}
