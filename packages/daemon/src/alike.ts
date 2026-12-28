// Two names that a person cannot tell apart. Some are the same and only stored in another way, such as é, which can be
// one character or two. Others look the same and are not: the Cyrillic о is no Latin o.

/** The same for two names that are the same to whoever reads them, whatever their capitals and spaces. */
export const asRead = (name: string) => name.normalize('NFKC').replace(/\p{Default_Ignorable_Code_Point}/gu, '').replace(/\s+/g, ' ').trim().toLowerCase().normalize('NFC');

/**
 * What looks like a Latin letter, by that letter. Capitals and small letters each have their own, for В looks like B
 * and Ь like b. Small ones that look like small capitals, such as в and н, count too: a quick look does not tell them
 * apart. Not all of Unicode, whose own list has thousands, but the alphabets with which one could write a word.
 */
const like: Record<string, string> = {
  a: 'аαɑ', b: 'вƅЬь', c: 'сϲᴄ', d: 'ԁ', e: 'еєε', g: 'ɡց', h: 'һнհ', i: 'іιıɩ', j: 'јϳ', k: 'кκ', l: 'ӏ1|', m: 'м', n: 'пηո', o: 'оοօσ0', p: 'рρ', q: 'ԛզ', r: 'г', s: 'ѕ', t: 'тτ', u: 'иυս', v: 'ѵν', w: 'ԝω', x: 'хχ', y: 'уүγ', z: 'ᴢ',
  A: 'АΑᎪ', B: 'ВΒᏴ', C: 'СϹᏟ', E: 'ЕΕᎬ', G: 'Ԍ', H: 'НΗᎻ', I: 'ІΙӀl', J: 'ЈᎫ', K: 'КΚᏦ', M: 'МΜᎷ', N: 'Ν', O: 'ОΟՕ', P: 'РΡᏢ', S: 'ЅᏚ', T: 'ТΤᎢ', V: 'ѴᏙ', W: 'ԜᏔ', X: 'ХΧ', Y: 'УΥҮ', Z: 'ΖᏃ', '-': '‐‑‒–—―−',
};
const latin = new Map(Object.entries(like).flatMap(([to, all]) => [...all].map((c) => [c, to])));
/** The same for two names that look alike. That is a guess, so it is only good for a warning. */
export const asSeen = (name: string) => [...name.normalize('NFKD').replace(/[\p{M}\p{Default_Ignorable_Code_Point}]/gu, '')].map((c) => latin.get(c) ?? c).join('').replace(/\s+/g, ' ').trim().toLowerCase().replaceAll('i', 'l');
