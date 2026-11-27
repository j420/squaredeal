/**
 * F27 (critic downgrade): an unsupported page language is refused BEFORE the local model: the
 * controller records modelFailure 'language_not_supported' and never calls local.generate (nor
 * builds its payload). Fake ports only — logic test, never real inference.
 */
import { describe, expect, it, vi } from 'vitest';
import type { CaptureResult, InferenceOutcome, Offer, OfferProposal } from '@sd/domain';
import { PanelController, isEnglishTag, type ControllerDeps, type ExtractPort } from '../src/panel/controller.js';
import { offer, option, obs, usd } from '../../../packages/engine/test/fixtures.js';

const REV = 'sha256:' + '1'.repeat(64);
const cap = (language: string): CaptureResult => ({
  type: 'sd.captureResult', requestId: 'req_abcdefgh', sanitizedUrl: 'https://store.example/checkout', revision: REV,
  capturedAt: '2026-12-01T00:00:00Z', language, title: 'Checkout', snippets: [], controls: [],
  coverage: { crossOriginFrames: 0, truncated: false, excludedSensitiveFields: 0 },
});
const proposal = { options: [], cancellation: {}, addOns: [] } as unknown as OfferProposal;
const theOffer: Offer = offer({ options: [option('one_time', { dueNow: obs(usd(2699)) })] });

function run(language: string) {
  const extract: ExtractPort = {
    rules: vi.fn(() => proposal),
    validate: vi.fn((p) => ({ proposal: p as OfferProposal, rejected: [] })),
    merge: vi.fn((a) => a),
    compile: vi.fn(async () => ({ offer: theOffer, evidence: [], unsupported: [] })),
    modelPayload: vi.fn(() => [{ evidenceId: 'ev_1', text: 'synthetic' }]),
  };
  const generate = vi.fn(async (): Promise<InferenceOutcome<unknown>> => ({ ok: true, value: proposal, source: 'on_device', durationMs: 1, promptId: 'N1', promptVersion: 'v' }));
  const d: ControllerDeps = {
    capture: { capture: vi.fn(async () => cap(language)), onRevisionChanged: () => () => undefined },
    extract, local: { generate }, now: () => '2026-12-01T00:00:00Z', merchantKeyFor: () => 'fictional-store',
  };
  return { c: new PanelController(d), generate, extract };
}

describe('F27: unsupported language never reaches the local model', () => {
  for (const lang of ['fr', 'de-DE', 'und', 'eng', 'enx']) {
    it(`lang=${lang}: language_not_supported, rules only, local.generate NOT called`, async () => {
      const { c, generate, extract } = run(lang);
      await c.check();
      const s = c.state;
      if (s.phase !== 'ready') throw new Error(s.phase);
      expect(s.extraction).toEqual({ source: 'rules', modelOutcome: 'not_attempted', modelFailure: 'language_not_supported', rejectedModelFields: 0, local: null });
      expect(generate).not.toHaveBeenCalled();
      expect(extract.modelPayload).not.toHaveBeenCalled();
    });
  }

  for (const lang of ['en', 'en-GB', 'EN-us']) {
    it(`control lang=${lang}: the local model is asked once`, async () => {
      const { c, generate } = run(lang);
      await c.check();
      expect(generate).toHaveBeenCalledTimes(1);
      const s = c.state;
      if (s.phase !== 'ready') throw new Error(s.phase);
      expect(s.extraction.modelFailure).toBeNull();
    });
  }

  it('isEnglishTag: primary subtag en only', () => {
    expect(['en', 'en-GB', 'En-Latn-US'].every(isEnglishTag)).toBe(true);
    expect(['', 'und', 'fr', 'eng', 'en_GB', 'enx', 'x-en'].some(isEnglishTag)).toBe(false);
  });
});
