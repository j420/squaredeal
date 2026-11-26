/**
 * Test double for Chrome's LanguageModel global. CI/test only — never shipped (dependency-cruiser
 * rule testkit-never-shipped). It records what the SDK passes so tests can assert on it.
 */
export type FakeLMOptions = {
  availability: 'available' | 'downloadable' | 'downloading' | 'unavailable' | (() => Promise<string>);
  respond?: (input: unknown, promptOptions: unknown) => string | Promise<string>;
};
export type FakeLMLog = { availabilityCalls: unknown[]; createCalls: unknown[]; promptCalls: { input: unknown; options: unknown }[] };

export function makeFakeLanguageModel(o: FakeLMOptions): { LanguageModel: unknown; log: FakeLMLog } {
  const log: FakeLMLog = { availabilityCalls: [], createCalls: [], promptCalls: [] };
  class FakeSession {
    async prompt(input: unknown, options: unknown): Promise<string> {
      log.promptCalls.push({ input, options });
      return o.respond ? o.respond(input, options) : '{}';
    }
    promptStreaming(): never { throw new Error('not supported in fake'); }
    destroy(): void { /* no-op */ }
  }
  // A function object, like the real global (typeof LanguageModel === 'function').
  const LanguageModel = Object.assign(function LanguageModel(): void { throw new TypeError('Illegal constructor'); }, {
    async availability(opts: unknown): Promise<string> {
      log.availabilityCalls.push(opts);
      return typeof o.availability === 'function' ? o.availability() : o.availability;
    },
    async create(opts: unknown): Promise<FakeSession> {
      log.createCalls.push(opts);
      return new FakeSession();
    },
  });
  return { LanguageModel, log };
}

/** Records every fetch attempt; never touches the network. */
export function makeRecordingFetch(): { fetch: typeof globalThis.fetch; calls: { url: string; body: string }[] } {
  const calls: { url: string; body: string }[] = [];
  const f = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    calls.push({ url, body: typeof init?.body === 'string' ? init.body : '' });
    return new Response(JSON.stringify({ candidates: [{ content: { role: 'model', parts: [{ text: '{}' }] } }] }), { status: 200, headers: { 'content-type': 'application/json' } });
  }) as typeof globalThis.fetch;
  return { fetch: f, calls };
}
