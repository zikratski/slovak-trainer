import { describe, expect, it } from 'vitest';
import { shareOfWords } from '../tools/lib/text-words';

describe('share of known words', () => {
  const known = [
    { sk: 'mať', source: 'anki' },
    { sk: 'má', source: 'textbook' },
    { sk: 'čokoláda', source: 'anki' },
    { sk: 'kupovať', source: 'anki' },
  ] as const;

  it('sorts words into known, likely, names and new', () => {
    const share = shareOfWords('Jana má čokoládu. Nemá čas, kupuje rožok.', known);
    expect(share.known.sort()).toEqual(['má', 'nemá']);
    expect(share.likely.sort()).toEqual(['kupuje', 'čokoládu']);
    expect(share.names).toEqual(['jana']);
    expect(share.unknown.sort()).toEqual(['rožok', 'čas']);
    expect(share.words).toBe(6);
  });
});
