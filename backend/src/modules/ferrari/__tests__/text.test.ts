// Normalizzazione del testo: il percorso veloce (solo ASCII) e la memoria dei risultati devono dare quello che dava il calcolo carattere per carattere.
import { describe, expect, it } from 'vitest';
import { collapse, norm } from '../text.js';

// il calcolo originale, un carattere alla volta
const normChar = (ch: string): string => {
  if (/\s/.test(ch)) return ' ';
  const up = ch.toUpperCase();
  if (up.length !== 1) return ch;
  return up.normalize('NFD')[0] ?? up;
};
const normVecchia = (t: string): string => { let o = ''; for (const ch of t) o += normChar(ch); return o; };

describe('norm e collapse', () => {
  it('casi noti: maiuscolo, senza accenti, spazi', () => {
    expect(norm('Rosso  Corsa')).toBe('ROSSO  CORSA');
    expect(norm('è\u00a0Ü')).toBe('E U');
    expect(norm('a\tb\nc')).toBe('A B C');
    expect(collapse('  Rosso \t Corsa \n')).toBe('ROSSO CORSA');
    expect(collapse('')).toBe('');
  });

  it('norm non cambia la lunghezza (gli offset valgono anche sull\'originale)', () => {
    for (const t of ['abc', 'ß x', 'ﬁne', 'a😀b', 'è è']) expect(norm(t).length, t).toBe(t.length);
  });

  it('stesso risultato del calcolo carattere per carattere su testi casuali (ASCII e non)', () => {
    let seme = 987;
    const rnd = (n: number) => { seme = (seme * 1103515245 + 12345) % 2147483648; return seme % n; };
    const pezzi = ['a', 'Z', ' ', '\t', '\n', '\u00a0', 'è', 'Ü', 'ß', 'ﬁ', '😀', '-', '/', '0', 'Rosso', 'CORSA  ', '\u2003', '"'];
    for (let i = 0; i < 5000; i++) {
      const t = Array.from({ length: rnd(12) }, () => pezzi[rnd(pezzi.length)]!).join('');
      expect(norm(t), JSON.stringify(t)).toBe(normVecchia(t));
      expect(collapse(t), JSON.stringify(t)).toBe(normVecchia(t).replace(/\s+/g, ' ').trim());
      expect(collapse(t)).toBe(collapse(t));          // la seconda volta viene dalla memoria
    }
  });
});
