/** F03 WP3 property: any non-neutral token in the promise sentence → no promise; neutral fillers keep it. Synthetic. */
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { CANCEL_ANYTIME_PHRASES, PROMISE_NEUTRAL_WORDS, compileOffer, extractPromises, mergeRulesAndModel, rulesExtract, validateProposal } from '../src/index.js';
import { CTX, capture } from './fixtures.js';

async function promisesOf(text: string) {
  const c = capture([{ id: 'head', role: 'heading', text: 'Monthly membership' }, { id: 'price', role: 'price', text: '$9.99/month, billed monthly.' }, { id: 'terms', role: 'terms', text }]);
  const compiled = await compileOffer(mergeRulesAndModel(validateProposal(rulesExtract(c), c).proposal, null), c, CTX);
  return extractPromises(c, compiled.evidence).promises;
}
const phrase = fc.constantFrom(...CANCEL_ANYTIME_PHRASES.filter((p) => !p.startsWith('you ')));
const neutral = fc.constantFrom('online', 'in settings', 'from your account page', 'with one click', 'in a few clicks');
const unknownWord = fc.stringMatching(/^[a-z]{4,10}$/).filter((w) => !PROMISE_NEUTRAL_WORDS.has(w) && !/^(?:cancel|anytime|whenever|time|like|want|at|any)$/.test(w));

describe('F03 unknown qualifier tokens fail closed', () => {
  it('phrase + neutral filler → exactly one promise; + any unknown token before/after (same sentence) → none', async () => {
    await fc.assert(fc.asyncProperty(phrase, neutral, unknownWord, fc.constantFrom('before', 'after', 'comma'), async (p, filler, w, where) => {
      const cap = p.charAt(0).toUpperCase() + p.slice(1);
      expect((await promisesOf(`${cap} ${filler}.`)).length).toBe(1);
      const bad = where === 'before' ? `${w.charAt(0).toUpperCase()}${w.slice(1)} ${p} ${filler}.` : where === 'after' ? `${cap} ${filler} ${w}.` : `${cap}, ${w}.`;
      expect(await promisesOf(bad)).toEqual([]);
    }), { seed: 20261127, numRuns: 150 });
  }, 600_000);
});
