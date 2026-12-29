import type { Section } from './model-core';

/** Words that change how long a count lasts, so the numbers alone would be a guess. */
const COUNT_WORDS =
  /\b(?:beats?|twice|thrice|times?|vamps?|loops?|open|until|till?|to|or|of|minus|less|except|skip|without|about|approx|around|maybe|ish|half|halves|quarters?|extra|each|every|ad\s*lib|(?:double|triple)(?!\s*(?:kick|bass|pedal|stroke))|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|sixteen)\b/;

type Token = number | '+' | '*' | '(' | ')';

function tokens(text: string): Token[] | null {
  const input = text
    .toLowerCase()
    .replace(/×/g, 'x')
    .replace(/\[/g, '(')
    .replace(/\]/g, ')')
    // Half-time and double-time are feels, not lengths.
    .replace(/\b(?:half|double)[\s-]?time\b/g, ' ');
  if (COUNT_WORDS.test(input)) return null;
  // "8+8 x2" could repeat the whole line or only its last part.
  if (/\+/.test(input.replace(/\([^)]*\)/g, '')) && /\d\s+x\s*\d/.test(input)) return null;
  const out: Token[] = [];
  const pattern =
    /\s+|(\d+)\s*(?:bars?\b)?|\bx\s*(?=[\d(])|(?<=[\d)]\s*)x\s*(?=[\d(])|(\+|&|\band\b|\bplus\b)|([()])|([a-z][a-z'’-]*(?!\d))|(.)/g;
  for (const match of input.matchAll(pattern)) {
    const [whole, number, plus, paren, word, other] = match;
    if (number) {
      // A number touching letters ("V1", "8ish") or a decimal is not a plain count.
      const after = input[match.index + whole.length] ?? '';
      if (/[a-wyz]/.test(input[match.index - 1] ?? '')) return null;
      if (!/\s$/.test(whole) && /[a-wyz.]/.test(after)) return null;
      out.push(Number(number));
    } else if (plus) out.push('+');
    else if (paren) out.push(paren as '(' | ')');
    else if (word) {
      if (word === 'x') return null;
    } else if (other) return null;
    else if (whole.startsWith('x')) out.push('*');
  }
  return out;
}

/**
 * The bars a written count adds up to: "8+8+4", "4x2", "2 x (4+4)", "14 + 2 stop" and
 * "4+4 (rpt)", where the words only describe the bars. Null when the text leaves any doubt
 * ("8–16", "8 twice", "vamp"), so nothing downstream plays or prints a guessed length.
 */
export function parseBarCount(text: string): number | null {
  const list = tokens(text);
  if (!list) return null;
  // A bracket holding only words was a remark, and the words are already gone.
  for (let i = 0; i + 1 < list.length; i++)
    if (list[i] === '(' && list[i + 1] === ')') list.splice(i--, 2);
  let at = 0;
  const factor = (): number | null => {
    const token = list[at++];
    if (typeof token === 'number') return token;
    if (token !== '(') return null;
    const inner = sum();
    return list[at++] === ')' ? inner : null;
  };
  const product = (): number | null => {
    let value = factor();
    for (;;) {
      if (list[at] === '*') at++;
      // "8 (x2)" and a trailing "(4+4)" that restates the count.
      else if (value !== null && list[at] === '(' && list[at + 1] === '*') {
        const times = list[at + 2];
        if (typeof times !== 'number' || list[at + 3] !== ')') return null;
        value *= times;
        at += 4;
        continue;
      } else if (value !== null && list[at] === '(') {
        const restated = factor();
        if (restated !== value) return null;
        continue;
      } else return value;
      const next = factor();
      if (value === null || next === null) return null;
      value *= next;
    }
  };
  function sum(): number | null {
    let value = product();
    while (value !== null && list![at] === '+') {
      at++;
      const next = product();
      value = next === null ? null : value + next;
    }
    return value;
  }
  const total = sum();
  return total !== null && at === list.length && total > 0 && total <= 9999 ? total : null;
}

/**
 * How many bars a section lasts, or null when that is unknown or the section is a fermata.
 * A written count wins over the stored number, which older charts left at whatever it was before
 * the text was typed.
 */
export function sectionBars(
  section: Pick<Section, 'bars' | 'expression' | 'cue' | 'fermata'>,
): number | null {
  if (section.fermata) return null;
  const written = !section.cue && section.expression?.trim();
  return written ? parseBarCount(written) : section.bars;
}
