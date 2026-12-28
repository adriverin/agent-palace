// Characters that no font draws. A person reads a text and finds nothing odd in it, and an agent reads all of it: the
// "tags" U+E0020 to U+E007E alone are a second, invisible alphabet. Others turn around how a line reads.
//
// Some of them are needed, so a list of what is forbidden would not do. Emoji are put together with joiners, Persian
// and Hindi are written with them, and a Japanese name can say with one which form of a character it has. What tells the
// two apart is where one stands: it only does something behind a character that it belongs to, and never twice.

const hidden = /\u{1F3F4}[\u{E0020}-\u{E007E}]+\u{E007F}|[[\p{Default_Ignorable_Code_Point}\p{Cc}\u{FFF9}-\u{FFFB}]--[\t\n]]+/gv;
const any = /[[\p{Default_Ignorable_Code_Point}\p{Cc}\u{FFF9}-\u{FFFB}]--[\t\n]]/v;

/** The flags of England, Scotland and Wales, the only ones that are written with tags. */
const flags = ['gbeng', 'gbsct', 'gbwls'].map((s) => `\u{1F3F4}${[...s].map((c) => String.fromCodePoint(0xe0000 + c.charCodeAt(0))).join('')}\u{E007F}`);

/**
 * What may stand at the beginning of such a run, behind what, and before what. All with the flag `v`: with `u`, Node 26
 * does not find `[\p{Extended_Pictographic}]$` at the end of a text.
 */
const needed: [what: RegExp, behind: RegExp, before?: RegExp][] = [
  // Emoji made of several, such as a family, and the choice between the coloured form and the plain one.
  [/^\ufe0f?\u200d/, /[\p{Extended_Pictographic}\p{Emoji_Modifier}]$/v, /^\p{Extended_Pictographic}/v],
  [/^[\ufe0e\ufe0f]/, /\p{Extended_Pictographic}$/v],
  [/^\ufe0f/, /[0-9#*]$/, /^\u20e3/],
  // Joiners in scripts whose letters change their form next to each other. Those of Europe and East Asia do not.
  [/^[\u200c\u200d]/, /[[\p{L}\p{M}]--[\p{scx=Latn}\p{scx=Grek}\p{scx=Cyrl}\p{scx=Hani}\p{scx=Hira}\p{scx=Kana}\p{scx=Hang}\p{scx=Zinh}]]$/v],
  // Where a line may break, in scripts without spaces between words.
  [/^\u200b/, /[\p{scx=Khmr}\p{scx=Thai}\p{scx=Laoo}\p{scx=Mymr}\p{scx=Tibt}]$/v],
  // To which side a full stop belongs, in scripts that are read from right to left.
  [/^[\u200e\u200f\u061c]/, /[\p{scx=Arab}\p{scx=Hebr}\p{scx=Syrc}\p{scx=Thaa}\p{scx=Nkoo}][\p{P}\p{Zs}]{0,3}$/v],
  // Forms of a character.
  [/^[\ufe00-\ufe02\u{E0100}-\u{E011F}]/v, /\p{Ideographic}$/v],
  [/^[\u180b-\u180f]/, /\p{scx=Mong}$/v],
  [/^\ufe00/, /\p{Sm}$/v],
];

/** A text without what nobody would see in it, and how many characters that were. All ways to end a line become the usual one. */
export function visible(given: string): { text: string; hidden: number } {
  const lines = given.replace(/\r\n?|[\u0085\u2028\u2029]/g, '\n');
  if (!any.test(lines)) return { text: lines, hidden: 0 };
  let n = 0;
  const text = lines.replace(hidden, (run: string, at: number) => {
    if (flags.includes(run)) return run;
    // A flag that is none: it may stay, what it carries may not.
    const flag = run.startsWith('\u{1F3F4}') ? '\u{1F3F4}' : '', behind = lines.slice(Math.max(0, at - 8), at), before = lines.slice(at + run.length, at + run.length + 2);
    const keep = flag || needed.flatMap(([what, b, a]) => { const hit = what.exec(run)?.[0]; return hit && b.test(behind) && (!a || a.test(before)) ? [hit] : []; })[0] || '';
    n += [...run].length - [...keep].length;
    return keep;
  });
  return { text, hidden: n };
}

/** The beginning of a text, without half a character at its end. */
export const begin = (s: string, max: number) => (s.length <= max ? s : visible(s.slice(0, max).replace(/[\ud800-\udbff]$/, '')).text);
