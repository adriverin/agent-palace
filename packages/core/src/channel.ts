// What a phone and this app say to each other, on a network where the page can only
// come over plain HTTP. Both know a key that never travels in the open, so whoever
// listens on the network sees neither the conversations nor anything to sign in with.
// It cannot protect the page itself: someone who can alter traffic could alter that.
import { chacha20poly1305 } from '@noble/ciphers/chacha.js';
import { hkdf } from '@noble/hashes/hkdf.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, concatBytes, hexToBytes, randomBytes, utf8ToBytes } from '@noble/hashes/utils.js';

/** Turns messages into what travels, and back. */
export interface Code {
  seal(text: string): string | Uint8Array<ArrayBuffer>;
  open(data: string | Uint8Array | ArrayBuffer): string;
}
export const plain: Code = { seal: (text) => text, open: (data) => (typeof data === 'string' ? data : new TextDecoder().decode(data)) };

export const secret = (bytes = 32): string => bytesToHex(randomBytes(bytes));

/**
 * One connection. `client` and `server` are fresh random texts of both sides, so
 * that every connection has keys of its own and nothing recorded can be replayed.
 */
export function channel(side: 'client' | 'server', id: string, key: string, client: string, server: string): Code {
  const keys = hkdf(sha256, hexToBytes(key), concatBytes(hexToBytes(client), hexToBytes(server)), utf8ToBytes(`acc ${id}`), 64);
  const [mine, theirs] = side === 'client' ? [keys.subarray(0, 32), keys.subarray(32)] : [keys.subarray(32), keys.subarray(0, 32)];
  let sent = 0, received = 0;
  // The messages are counted, so none can be left out, repeated or put in another order.
  const nonce = (n: number) => { const b = new Uint8Array(12); new DataView(b.buffer).setBigUint64(4, BigInt(n)); return b; };
  return {
    seal: (text) => chacha20poly1305(mine, nonce(sent++)).encrypt(utf8ToBytes(text)) as Uint8Array<ArrayBuffer>,
    open(data) {
      if (typeof data === 'string') throw new Error('Not sealed.');
      return new TextDecoder().decode(chacha20poly1305(theirs, nonce(received++)).decrypt(new Uint8Array(data)));
    },
  };
}

/** The side of the device, on a WebSocket that is not open yet. After this, everything is sealed. */
export function introduce(ws: Pick<WebSocket, 'binaryType' | 'onopen' | 'onmessage' | 'send'>, id: string, key: string): Promise<Code> {
  const mine = secret(16);
  ws.binaryType = 'arraybuffer';
  return new Promise((done) => {
    ws.onopen = () => ws.send(JSON.stringify({ device: id, nonce: mine }));
    ws.onmessage = (m) => done(channel('client', id, key, mine, JSON.parse(m.data).nonce));
  });
}
