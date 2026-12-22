import { describe, expect, it } from 'vitest';
import { conosciute, staccaParole } from '../ordini-attaccate.js';

const gruppi = new Map([['COLORI', new Map([['GIALLO PROVA', 'GIALLO'], ['NERO', 'NERO'], ['AMBER', 'AMBER']])]]);
const c = conosciute(['LI05', 'AS06', 'PPE1', 'FBMB', 'PNTE', 'HBSA', 'LIOU', 'LIVR', 'WING', 'CECM'], gruppi);
const s = (t: string) => staccaParole(t, c);

describe('parole attaccate nella nota ordine', () => {
  it.each([
    ['LI05GIALLO', 'LI05 GIALLO'], ['SILI05', 'SI LI05'], ['FBMBSI', 'FBMB SI'], ['AMBERPPE1', 'AMBER PPE1'], ['PNTEFBMB', 'PNTE FBMB'],
    ['HBSAHBSA', 'HBSA HBSA'], ['100HBSA', '100 HBSA'], ['LIOUNERO', 'LIOU NERO'], ['LUCIDOCECM', 'LUCIDO CECM'], ['LI05XYZ', 'LI05 XYZ'],
  ])('%s → %s', (prima, dopo) => expect(s(`A ${prima} B`)).toBe(`A ${dopo} B`));
  it.each(['LIVREA', 'WINGS', 'AS060', 'LI050', 'GIALLO', 'XFBMB'])('%s resta com\'e\'', t => expect(s(t)).toBe(t));
});
