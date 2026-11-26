/**
 * F32 "Untick add-on (preview)" — the ONLY code in the content script that changes a page.
 *
 * Scope (H): one checkbox on a build-time demo-store origin under /store/. For a validated
 * `sd.disarm` request (DisarmRequestSchema, strict) this module:
 *   1. consumes the single-use nonce (TokenLedger: never forgotten for the document's life,
 *      expiry ≤ 30 s). The token is not a cryptographic binding; see packages/domain/src/action.ts;
 *   2. takes a fresh read-only snapshot and recomputes the semantic revision;
 *   3. resolves the control by its captured controlId and re-checks its identity (structural path
 *      digest + label digest remembered at capture time; refuses if >1 checkbox shares the label
 *      or path), disabled, form owner and interactive ancestors, its current value and — for an
 *      untick — `required`/aria-required/aria-invalid, CSS-generated ::before/::after text and the
 *      shared wording rules (@sd/domain classifyOptional: "optional" must be in the label or its
 *      aria-describedby description, any negation or mandatory wording refuses). A retick (Undo)
 *      of a box this document's Square Deal unticked skips only the wording checks.
 *      action-guard.ts decides;
 *   4. performs exactly one write: the `checked` property through the prototype setter, then
 *      `input` + `change` events (bubbling, untrusted). It never calls click(), submit(),
 *      requestSubmit(), focus() or any navigation API, and never touches any other element;
 *   5. waits for the page to settle and reports a fresh read-only capture (`after`) plus the
 *      observed value. The panel, not this script, compares totals.
 *
 * DOM-clobbering-safe (ADR-006): every DOM read/write goes through prototype accessors captured
 * at load (dom.ts and the locals below), never through named properties on page objects.
 * No network, no postMessage, no page-world code: same bans as the rest of src/content.
 */
import {
  DisarmRequestSchema, DisarmResultSchema, TARGET_FOR, classifyOptional, type CaptureResult, type ControlObs, type DisarmRefusal,
  type DisarmRequest, type DisarmResult,
} from '@sd/domain';
import { isExcludedDemoNode, snapshot, type Snapshot, type SnapshotOptions } from './collect.js';
import { sha256Hex } from './digest.js';
import { attr, byId, closest, docElement, docURL, inputChecked, inputDisabled, inputLabels, parentElement, qsaEl, tagName } from './dom.js';
import { TokenLedger, evaluateDisarm, type RememberedIdentity, type TargetFacts } from './action-guard.js';

function protoGetter<R>(proto: object, name: string): (obj: object) => R {
  for (let p: object | null = proto; p; p = Object.getPrototypeOf(p) as object | null) {
    const d = Object.getOwnPropertyDescriptor(p, name);
    if (d?.get) { const g = d.get; return (obj: object) => g.call(obj) as R; }
  }
  throw new Error(`no getter ${name}`);
}
// F32 single audited write site (1/2): the native `checked` setter, captured at load (ADR-006).
// eslint-disable-next-line no-restricted-syntax -- the one permitted DOM setter extraction in src/content (F32)
const checkedSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'checked')?.set;
const inputRequired = protoGetter<boolean>(HTMLInputElement.prototype, 'required');
const inputForm = protoGetter<HTMLFormElement | null>(HTMLInputElement.prototype, 'form');
const prevElementSibling = protoGetter<Element | null>(Element.prototype, 'previousElementSibling');
const nodeText = protoGetter<string | null>(Node.prototype, 'textContent');
const gcs = globalThis.getComputedStyle.bind(globalThis);
type Pseudo = '::before' | '::after' | '::marker';
const pseudoStyle = (el: Element, pseudo: Pseudo): CSSStyleDeclaration => gcs(el, pseudo);
const plainStyle = (el: Element): CSSStyleDeclaration => gcs(el);
const nodeContains = Node.prototype.contains;
// F32 single audited write site (2/2): native dispatchEvent, captured at load (ADR-006).
// eslint-disable-next-line no-restricted-properties -- the one permitted event dispatch in src/content (F32)
const eventDispatch = EventTarget.prototype.dispatchEvent;
const EventCtor = Event;
const MutationObserverCtor = MutationObserver;
const timeout = globalThis.setTimeout.bind(globalThis);
const clearTimer = globalThis.clearTimeout.bind(globalThis);

const SETTLE_QUIET_MS = 200;
const VISUAL_ATTRS = new Set(['class', 'style', 'hidden', 'aria-hidden', 'inert', 'open', 'disabled']);
const SETTLE_MAX_MS = 2_000;
const MAX_REMEMBERED_REVISIONS = 8;
/** An ancestor (or the control itself) that makes a synthetic change unsafe to reason about. */
const INTERACTIVE_ANCESTOR = 'a[href], area[href], button, summary, [role="button" i], [role="link" i], [role="menuitem" i], [contenteditable]';

const norm = (x: string): string => x.normalize('NFC').replace(/\p{Cf}/gu, '').replace(/\s+/g, ' ').trim();

/**
 * CSS-generated text (::before/::after) on the given elements. Quoted strings are decoded;
 * anything else that is not none/normal (counter(), attr(), url(), …) cannot be vouched for.
 */
function generatedText(els: readonly Element[]): { texts: string[]; unreadable: boolean } {
  const texts: string[] = [];
  let unreadable = false;
  for (const el of els) {
    for (const pseudo of ['::before', '::after', '::marker'] as const) {
      let c: string;
      try { c = pseudoStyle(el, pseudo).content; } catch { unreadable = true; continue; }
      if (c === '' || c === 'none' || c === 'normal') continue;
      const m = /^"((?:[^"\\]|\\.)*)"$/.exec(c);
      if (!m) { unreadable = true; continue; }
      const t = norm((m[1] ?? '').replace(/\\(.)/g, '$1'));
      if (t) texts.push(t);
    }
  }
  return { texts, unreadable };
}

/** Non-text visuals that can carry words we cannot read (img/svg/canvas/…, CSS background images). */
const MEDIA = 'img, svg, canvas, picture, video, object, embed, iframe, input[type="image" i]';
function hasMedia(els: readonly Element[]): boolean {
  for (const el of els) {
    if (closest(el, MEDIA) === el) return true;
    let st: CSSStyleDeclaration;
    try { st = plainStyle(el); } catch { return true; }
    if ((st.backgroundImage && st.backgroundImage !== 'none') || (st.listStyleImage && st.listStyleImage !== 'none') || (st.maskImage && st.maskImage !== 'none')) return true;
  }
  return false;
}

/** Structural path from <html> to `el`: tag + element-sibling index at every level, digested. */
function pathDigest(el: Element): string {
  const parts: string[] = [];
  for (let e: Element | null = el; e; e = parentElement(e)) {
    let i = 0;
    for (let s = prevElementSibling(e); s; s = prevElementSibling(s)) i += 1;
    parts.push(`${tagName(e).toLowerCase()}:${i}`);
  }
  return sha256Hex(parts.reverse().join('/'));
}

type Identity = { el: Element; obs: ControlObs; labelText: string };

function identities(snap: Snapshot): Map<string, Identity> {
  const textOf = new Map(snap.snippets.map((s) => [s.evidenceId, s.text]));
  const out = new Map<string, Identity>();
  for (const obs of snap.controls) {
    const el = snap.controlElements.get(obs.controlId);
    const labelText = textOf.get(obs.labelEvidenceId);
    if (el && labelText !== undefined) out.set(obs.controlId, { el, obs, labelText });
  }
  return out;
}

export function toCaptureResult(snap: Snapshot, requestId: string, capturedAt: string): CaptureResult {
  return {
    type: 'sd.captureResult', requestId, sanitizedUrl: snap.sanitizedUrl, revision: snap.revision, capturedAt,
    language: snap.language, title: snap.title, snippets: snap.snippets, controls: snap.controls, coverage: snap.coverage,
  };
}

export type ActionModule = {
  /** Called after every successful capture of this document (read-only bookkeeping). */
  remember(snap: Snapshot): void;
  /** Handles one raw message; null = not a valid sd.disarm request (no reply is sent). */
  handle(raw: unknown): Promise<DisarmResult | null> | null;
};

export function createActionModule(doc: Document, opts: SnapshotOptions, now: () => number, instantNow: () => string): ActionModule {
  const ledger = new TokenLedger();
  /** revision → controlId → identity remembered at capture time (bounded, newest last). */
  const remembered = new Map<string, Map<string, RememberedIdentity>>();
  /** element → label digest at the moment WE unticked it (Undo only restores that same labelled box). */
  const untickedByUs = new WeakMap<Element, string>();

  const remember = (snap: Snapshot): void => {
    const ids = new Map<string, RememberedIdentity>();
    for (const [id, x] of identities(snap)) ids.set(id, { pathDigest: pathDigest(x.el), labelDigest: sha256Hex(x.labelText) });
    remembered.delete(snap.revision);
    remembered.set(snap.revision, ids);
    while (remembered.size > MAX_REMEMBERED_REVISIONS) { const first = remembered.keys().next().value; if (first === undefined) break; remembered.delete(first); }
  };

  const factsFor = (snap: Snapshot, controlId: string): TargetFacts | null => {
    const ids = identities(snap);
    const me = ids.get(controlId);
    if (!me) return null;
    const el = me.el;
    const isInput = el instanceof HTMLInputElement;
    const myPath = pathDigest(el);
    let sameLabelCount = 0, samePathCount = 0;
    for (const x of ids.values()) {
      if (x.obs.kind !== 'checkbox') continue;
      if (x.labelText === me.labelText) sameLabelCount += 1;
      if (pathDigest(x.el) === myPath) samePathCount += 1;
    }
    const labelVisible = snap.snippets.some((s) => s.evidenceId === me.obs.labelEvidenceId && s.visibility === 'visible');
    const mine = snap.snippets.filter((s) => s.visibility === 'visible' && s.controlId === controlId && s.evidenceId !== me.obs.labelEvidenceId);
    // The control's own description: aria-describedby targets whose text is a visible snippet attributed to it.
    const descEls: Element[] = [];
    const description: string[] = [];
    for (const id of (attr(el, 'aria-describedby') ?? '').split(/\s+/).filter(Boolean)) {
      const d = byId(doc, id);
      if (!d) continue;
      descEls.push(d, ...qsaEl(d, '*'));
      const text = norm(nodeText(d) ?? '');
      if (text && mine.some((s) => s.text === text)) description.push(text);
    }
    const attributed = mine.map((s) => s.text).filter((t) => !description.includes(t));
    // Generated content on the label(s) and their descendants, the control, its container and description.
    const labelEls: Element[] = isInput ? Array.from(inputLabels(el) ?? []).flatMap((l) => [l, ...qsaEl(l, '*')]) : [];
    // The control's row (its parent) and everything inside it, plus every ancestor up to <html>.
    const container = parentElement(el);
    const rowEls: Element[] = container ? [container, ...qsaEl(container, '*')] : [el];
    const ancestors: Element[] = [];
    for (let a = container ? parentElement(container) : null; a; a = parentElement(a)) ancestors.push(a);
    const scanned = [...new Set([el, ...labelEls, ...rowEls, ...descEls])];
    const gen = generatedText([...scanned, ...ancestors]);
    const media = hasMedia(scanned);
    const ariaRequired = (attr(el, 'aria-required') ?? '').trim().toLowerCase() === 'true';
    const ariaInvalid = attr(el, 'aria-invalid');
    const wording = labelVisible
      ? classifyOptional({ label: me.labelText, description, attributed, generated: gen.texts })
      : 'unknown';
    return {
      kind: me.obs.kind, pathDigest: myPath, labelDigest: sha256Hex(me.labelText), sameLabelCount, samePathCount,
      checked: isInput ? inputChecked(el) : false,
      disabled: isInput ? inputDisabled(el) : true,
      required: !isInput || inputRequired(el) || ariaRequired || (ariaInvalid !== null && ariaInvalid.trim().toLowerCase() !== 'false'),
      unsupportedContext: !isInput || inputForm(el) !== null || closest(el, INTERACTIVE_ANCESTOR) !== null,
      wording,
      generatedContent: gen.unreadable || media ? 'unreadable' : gen.texts.length ? 'present' : 'none',
    };
  };

  /**
   * Resolves after no relevant mutation for SETTLE_QUIET_MS (bounded by SETTLE_MAX_MS), with
   * whether a visual attribute changed on an element OUTSIDE the control's row meanwhile.
   */
  const settle = (row: Element): Promise<boolean> => new Promise((resolve) => {
    const root = docElement(doc);
    if (!root) { resolve(false); return; }
    let outside = false;
    let quiet: ReturnType<typeof setTimeout> | null = null;
    const done = (): void => { obs.disconnect(); if (quiet) clearTimer(quiet); clearTimer(hard); resolve(outside); };
    const arm = (): void => { if (quiet) clearTimer(quiet); quiet = timeout(done, SETTLE_QUIET_MS); };
    const obs = new MutationObserverCtor((records) => {
      const relevant = records.filter((r) => !isExcludedDemoNode(doc, r.target, opts));
      if (!relevant.length) return;
      for (const r of relevant) {
        if (r.type === 'attributes' && r.attributeName && VISUAL_ATTRS.has(r.attributeName) && !nodeContains.call(row, r.target)) outside = true;
      }
      arm();
    });
    obs.observe(root, { subtree: true, childList: true, characterData: true, attributes: true });
    const hard = timeout(done, SETTLE_MAX_MS);
    arm();
  });

  const refuse = (req: DisarmRequest, reason: DisarmRefusal): DisarmResult =>
    ({ type: 'sd.actionObserved', requestId: req.requestId, token: req.token, op: req.op, controlId: req.controlId, status: 'refused', reason });

  async function perform(req: DisarmRequest): Promise<DisarmResult> {
    const tokenProblem = ledger.consume(req.token, req.expiresAt, now());
    if (tokenProblem) return refuse(req, tokenProblem);
    const pageUrl = docURL(doc);
    const before = snapshot(doc, opts);
    const target = factsFor(before, req.controlId);
    const el = before.controlElements.get(req.controlId) ?? null;
    const refusal = evaluateDisarm(req, {
      pageUrl, demoOrigins: opts.demoStoreOrigins, currentRevision: before.revision,
      remembered: remembered.get(req.revision)?.get(req.controlId) ?? null,
      target, untickedLabelDigest: el !== null ? untickedByUs.get(el) ?? null : null,
    });
    if (refusal || !(el instanceof HTMLInputElement) || !checkedSetter) return refuse(req, refusal ?? 'not_checkbox');

    // ---- the single DOM write ------------------------------------------------------------
    const want = TARGET_FOR[req.op] === 'checked';
    const row = parentElement(el) ?? el;
    // eslint-disable-next-line no-restricted-properties -- F32 single audited write: native setter
    Reflect.apply(checkedSetter, el, [want]);
    // eslint-disable-next-line no-restricted-properties -- F32 single audited write: input event
    Reflect.apply(eventDispatch, el, [new EventCtor('input', { bubbles: true, cancelable: false })]);
    // eslint-disable-next-line no-restricted-properties -- F32 single audited write: change event
    Reflect.apply(eventDispatch, el, [new EventCtor('change', { bubbles: true, cancelable: false })]);
    const outsideAttributesChanged = await settle(row);

    // ---- observe (read-only) ---------------------------------------------------------------
    const after = snapshot(doc, opts);
    remember(after);
    const observed = inputChecked(el) ? 'checked' : 'unchecked';
    if (observed === TARGET_FOR[req.op]) {
      if (req.op === 'untick' && target) untickedByUs.set(el, target.labelDigest); else untickedByUs.delete(el);
    }
    let afterControlId: string | null = null;
    for (const [id, x] of after.controlElements) if (x === el) afterControlId = id;
    const stateOf = (snap: Snapshot): Map<Element, string> => {
      const m = new Map<Element, string>();
      for (const c of snap.controls) { const x = snap.controlElements.get(c.controlId); if (x && x !== el) m.set(x, `${c.state}\u0000${String(c.disabled)}`); }
      return m;
    };
    const b = stateOf(before), a = stateOf(after);
    let otherControlsChanged = a.size !== b.size;
    for (const [x, v] of b) if (a.get(x) !== v) otherControlsChanged = true;
    return {
      type: 'sd.actionObserved', requestId: req.requestId, token: req.token, op: req.op, controlId: req.controlId, status: 'performed',
      observedState: observed, afterControlId, otherControlsChanged, outsideAttributesChanged, after: toCaptureResult(after, req.requestId, instantNow()),
    };
  }

  /** Requests run strictly one after another: a second request never interleaves with a settling change. */
  let queue: Promise<unknown> = Promise.resolve();

  return {
    remember,
    handle(raw: unknown) {
      const parsed = DisarmRequestSchema.safeParse(raw);
      if (!parsed.success) return null;
      const run = queue.then(() => perform(parsed.data));
      queue = run.catch(() => undefined);
      return run.then((r) => {
        const ok = DisarmResultSchema.safeParse(r);
        return ok.success ? ok.data : null; // a self-produced invalid result is a bug: answer null (fail closed)
      });
    },
  };
}
