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
 *      observed value. The panel, not this script, compares totals. A change made only through
 *      the CSSOM (insertRule/deleteRule/replaceSync, sheet.disabled, adoptedStyleSheets on the
 *      document or any shadow root) is detected by a rule digest (styleSheetsDigest) and counts as
 *      "page changed more"; an unreadable (cross-origin) sheet fails closed the same way. The
 *      post-untick state an Undo must match includes that digest.
 *
 * DOM-clobbering-safe (ADR-006): every DOM read/write goes through prototype accessors captured
 * at load (dom.ts and the locals below), never through named properties on page objects.
 * No network, no postMessage, no page-world code: same bans as the rest of src/content.
 */
import {
  DisarmRequestSchema, DisarmResultSchema, TARGET_FOR, classifyOptional, unconsumedLines, type LineKind, type CaptureResult, type ControlObs, type DisarmRefusal,
  type DisarmRequest, type DisarmResult,
} from '@sd/domain';
import { snapshot, type Snapshot, type SnapshotOptions } from './collect.js';
import { sha256Hex } from './digest.js';
import { anyShadowRoot, attr, byId, closest, docElement, docURL, inputChecked, inputDisabled, inputLabels, nodeType, parentElement, qsaDoc, qsaEl, tagName, textData, textRect, treeWalker } from './dom.js';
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
// F32 single audited write site (2/2): native dispatchEvent, captured at load (ADR-006).
// eslint-disable-next-line no-restricted-properties -- the one permitted event dispatch in src/content (F32)
const eventDispatch = EventTarget.prototype.dispatchEvent;
const EventCtor = Event;
const MutationObserverCtor = MutationObserver;
const timeout = globalThis.setTimeout.bind(globalThis);
const clearTimer = globalThis.clearTimeout.bind(globalThis);

const SETTLE_QUIET_MS = 200;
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

/** Generated text over the control's row (and everything in it) and all its ancestors, as one string. */
function presentationText(el: Element): string {
  const container = parentElement(el);
  const els: Element[] = container ? [container, ...qsaEl(container, '*')] : [el];
  for (let a = container ? parentElement(container) : null; a; a = parentElement(a)) els.push(a);
  const g = generatedText(els);
  return `${String(g.unreadable)}\u0000${g.texts.join('\u0001')}`;
}

/**
 * The box's OWN presentation: the control, its label(s), its row and its aria-describedby targets
 * (each with all descendants). Part of the Undo identity (R4-1) and reported if it changes.
 */
function boxElements(doc: Document, el: Element): Element[] {
  const labelEls: Element[] = el instanceof HTMLInputElement ? Array.from(inputLabels(el) ?? []).flatMap((l) => [l, ...qsaEl(l, '*')]) : [];
  const container = parentElement(el);
  const rowEls: Element[] = container ? [container, ...qsaEl(container, '*')] : [el];
  const descEls: Element[] = [];
  for (const id of (attr(el, 'aria-describedby') ?? '').split(/\s+/).filter(Boolean)) {
    const d = byId(doc, id);
    if (d) descEls.push(d, ...qsaEl(d, '*'));
  }
  return [...new Set([el, ...labelEls, ...rowEls, ...descEls])];
}
function boxPresentationText(doc: Document, el: Element): string {
  const g = generatedText(boxElements(doc, el));
  return `${String(g.unreadable)}\u0000${g.texts.join('\u0001')}`;
}

/** Box presentation INCLUDING the ancestor chain up to <html> (R5-1). */
function fullPresentationText(doc: Document, el: Element): string {
  return `${boxPresentationText(doc, el)}\u0002${presentationText(el)}`;
}

/** Upper bound on elements walked for the readable state; above it the state is unknown (fail closed). */
export const MAX_STATE_ELEMENTS = 20_000;
const elGetAttributeNames = Element.prototype.getAttributeNames;
const elCheckVis = Element.prototype.checkVisibility;
const HARNESS = '[data-sd-demo-controls]';

/**
 * R6: digest of everything readable on the page, with NO exclusions (a page can mark any element
 * [data-sd-demo-controls]): every element's tag, attributes and ::before/::after/::marker content,
 * every non-blank text node with a coarse visibility (rendered incl. opacity, and non-zero box),
 * checkbox/radio states, plus the capture's snippets keyed by visibility (clip, off-screen…).
 * `onlyHarness`: restrict to nodes inside [data-sd-demo-controls] (the parts the capture skips).
 * null = more than MAX_STATE_ELEMENTS elements (unknown).
 */
function readableState(doc: Document, snap: Snapshot | null, onlyHarness: boolean): string | null {
  const root = docElement(doc);
  if (!root) return null;
  const parts: string[] = [];
  if (snap) for (const x of [...snap.snippets].sort((p, q) => p.order - q.order)) parts.push(`s|${x.visibility}|${x.text}`);
  let elements = 0;
  const elementPart = (el: Element): boolean => {
    if (++elements > MAX_STATE_ELEMENTS) return false;
    if (onlyHarness && closest(el, HARNESS) === null) return true;
    const names = (elGetAttributeNames.call(el) as string[]).slice().sort();
    const gen: string[] = [];
    for (const pseudo of ['::before', '::after', '::marker'] as const) {
      try { gen.push(pseudoStyle(el, pseudo).content); } catch { gen.push('\u0000unreadable'); }
    }
    const state = el instanceof HTMLInputElement && /^(checkbox|radio)$/i.test(attr(el, 'type') ?? '') ? (inputChecked(el) ? 'on' : 'off') : '';
    parts.push(`e|${tagName(el)}|${names.map((n) => `${n}=${attr(el, n) ?? ''}`).join('&')}|${gen.join('|')}|${state}`);
    return true;
  };
  if (!elementPart(root)) return null;
  const walker = treeWalker(doc, root, () => NodeFilter.FILTER_ACCEPT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (nodeType(n) === Node.ELEMENT_NODE) { if (!elementPart(n as Element)) return null; continue; }
    if (nodeType(n) !== Node.TEXT_NODE) continue;
    const text = norm(textData(n as Text));
    if (!text) continue;
    const parent = parentElement(n);
    if (!parent || (onlyHarness && closest(parent, HARNESS) === null)) continue;
    let vis = 'h';
    try {
      if (elCheckVis.call(parent, { opacityProperty: true, visibilityProperty: true, checkVisibilityCSS: true, contentVisibilityAuto: true })) {
        const r = textRect(doc, n as Text);
        vis = r.width > 0 && r.height > 0 ? 'v' : 'z';
      }
    } catch { vis = 'u'; }
    parts.push(`t|${vis}|${text}`);
  }
  return sha256Hex(parts.join('\n'));
}

const AMOUNT_TOKEN_RE = /(?:US\$|\$|USD\s?)\d[\d,]*(?:\.\d+)?/g;
const LINE_FILLER_RE = /\b(today|now|due|each|per|month|year|monthly|yearly)\b/gi;
const TOTAL_LABEL_ONLY_RE = /^(due today|total due today|amount due today|total due|you pay today|pay today|today's total|total today)\s*:?$/i;
const TOTAL_EXACT_NODE_RE = /^(due today|total due today|amount due today|total due|you pay today|pay today|today's total|total today)\s*:?\s*(US\$|\$|USD\s?)\d[\d,]*(\.\d+)?$/i;
const AMOUNT_ONLY_NODE_RE = /^(US\$|\$|USD\s?)\d[\d,]*(\.\d+)?$/;

type Inventory = { texts: Map<string, number>; seq: string[]; elements: Map<string, number>; generated: Map<string, number> };
const bump = (m: Map<string, number>, k: string): void => { m.set(k, (m.get(k) ?? 0) + 1); };
/**
 * Whole-document inventory for the untick-cleanliness verdict: every non-blank text node in
 * document order (coarse visibility + text), every element (tag + sorted attributes, excluding
 * the box's own `checked`), and all non-empty generated text. Amounts are masked ONLY in the one
 * order-total line ("<total label> <amount>" as one node, or a total-label node followed by an
 * amount-only node); if there is not exactly one such total, nothing is masked (fail closed).
 * null = over MAX_STATE_ELEMENTS (unknown).
 */
function inventory(doc: Document, box: Element): Inventory | null {
  const root = docElement(doc);
  if (!root) return null;
  const elements = new Map<string, number>(), generated = new Map<string, number>();
  const items: { vis: string; text: string }[] = [];
  let count = 0;
  const element = (el: Element): boolean => {
    if (++count > MAX_STATE_ELEMENTS) return false;
    const names = (elGetAttributeNames.call(el) as string[]).filter((n) => !(el === box && n === 'checked')).sort();
    bump(elements, `${tagName(el)}|${names.map((n) => `${n}=${attr(el, n) ?? ''}`).join('&')}`);
    for (const pseudo of ['::before', '::after', '::marker'] as const) {
      let c: string;
      try { c = pseudoStyle(el, pseudo).content; } catch { c = '\u0000unreadable'; }
      if (c !== '' && c !== 'none' && c !== 'normal') bump(generated, `${pseudo}|${c}`);
    }
    return true;
  };
  if (!element(root)) return null;
  const walker = treeWalker(doc, root, () => NodeFilter.FILTER_ACCEPT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (nodeType(n) === Node.ELEMENT_NODE) { if (!element(n as Element)) return null; continue; }
    if (nodeType(n) !== Node.TEXT_NODE) continue;
    const text = norm(textData(n as Text));
    const parent = parentElement(n);
    if (!text || !parent) continue;
    let vis = 'h';
    try {
      if (elCheckVis.call(parent, { opacityProperty: true, visibilityProperty: true, checkVisibilityCSS: true, contentVisibilityAuto: true })) {
        const r = textRect(doc, n as Text);
        vis = r.width > 0 && r.height > 0 ? 'v' : 'z';
      }
    } catch { vis = 'u'; }
    items.push({ vis, text });
  }
  // The order total: exactly one visible candidate, else none is masked.
  const totals: number[] = [];
  items.forEach((it, i) => {
    if (it.vis !== 'v') return;
    if (TOTAL_EXACT_NODE_RE.test(it.text)) totals.push(i);
    else if (AMOUNT_ONLY_NODE_RE.test(it.text) && i > 0 && items[i - 1]?.vis === 'v' && TOTAL_LABEL_ONLY_RE.test(items[i - 1]?.text ?? '')) totals.push(i);
  });
  const masked = totals.length === 1 ? totals[0] : -1;
  const seq = items.map((it, i) => `${it.vis}|${i === masked ? `¤total|${it.text.replace(AMOUNT_TOKEN_RE, '¤')}` : it.text}`);
  const texts = new Map<string, number>();
  for (const k of seq) bump(texts, k);
  return { texts, seq, elements, generated };
}
const minusKeys = (a: Map<string, number>, b: Map<string, number>): string[] => {
  const out: string[] = [];
  for (const [k, n] of a) for (let i = b.get(k) ?? 0; i < n; i++) out.push(k);
  return out;
};
const wordsOf = (t: string): string[] => t.toLowerCase().replace(AMOUNT_TOKEN_RE, ' ').replace(LINE_FILLER_RE, ' ').split(/[^\p{L}\p{N}]+/u).filter(Boolean);

/**
 * Untick cleanliness, decided here (the content script is the authority for Undo):
 *  - no element and no generated (::before/::after/::marker) text added anywhere (removals allowed);
 *  - no text appears, and no amount changes anywhere except in the one order-total line (R7-a);
 *  - the texts that disappear must form exactly ONE contiguous add-on block, matched occurrence
 *    by occurrence (R8): a visible NAME line (amount, if any, equals the label's; words a subset of
 *    the label's words), then optionally one amount-only line, then optionally filler-only lines.
 */
function untickWasClean(before: Inventory, after: Inventory, label: string): boolean {
  if (minusKeys(after.generated, before.generated).length > 0) return false;
  if (minusKeys(after.elements, before.elements).length > 0) return false;
  if (minusKeys(after.texts, before.texts).length > 0) return false; // something appeared or an amount changed
  if (minusKeys(before.texts, after.texts).length === 0) return true;
  const labelAmounts = (label.match(AMOUNT_TOKEN_RE) ?? []).map((x) => x.replace(/\s+/g, ''));
  const labelWords = new Set(wordsOf(label));
  const textOf = (k: string): string => k.slice(k.indexOf('|') + 1);
  const amountsOf = (k: string): string[] => (textOf(k).match(AMOUNT_TOKEN_RE) ?? []).map((x) => x.replace(/\s+/g, ''));
  const amountOk = (k: string): boolean => { const a = amountsOf(k); return a.length === 0 || (a.length === 1 && labelAmounts.includes(a[0] ?? '')); };
  const isNameLine = (k: string): boolean => {
    if (!k.startsWith('v|') || !amountOk(k)) return false;
    const w = wordsOf(textOf(k));
    return w.length > 0 && w.every((x) => labelWords.has(x));
  };
  // R8: removed lines matched one-to-one, in document order, as ONE add-on block.
  const kind = (k: string): LineKind => {
    if (!k.startsWith('v|') || !amountOk(k)) return 'other';
    const w = wordsOf(textOf(k));
    if (w.length > 0) return isNameLine(k) ? 'name' : 'other';
    return amountsOf(k).length === 1 ? 'amount' : 'filler';
  };
  if (unconsumedLines(before.seq, after.seq, kind).length > 0) return false;
  return true;
}

/*
 * F32 CSSOM coverage: digest of every style rule that can apply to the page, so a change made
 * through the CSSOM (insertRule/deleteRule/replaceSync, a sheet's `disabled` flag or media, or
 * swapping `adoptedStyleSheets` on the document or any open/closed shadow root) is seen even
 * though it produces no DOM mutation record. Reads go through prototype getters captured at load.
 * null = not completely readable (a sheet whose cssRules throws, e.g. cross-origin, or too many
 * rules): callers treat that as "changed" (fail closed).
 */
const docStyleSheets = protoGetter<StyleSheetList>(Document.prototype, 'styleSheets');
const shadowStyleSheets = protoGetter<StyleSheetList>(ShadowRoot.prototype, 'styleSheets');
const docAdopted = protoGetter<readonly CSSStyleSheet[]>(Document.prototype, 'adoptedStyleSheets');
const shadowAdopted = protoGetter<readonly CSSStyleSheet[]>(ShadowRoot.prototype, 'adoptedStyleSheets');
const sheetRules = protoGetter<CSSRuleList>(CSSStyleSheet.prototype, 'cssRules');
const sheetDisabled = protoGetter<boolean>(StyleSheet.prototype, 'disabled');
const sheetMedia = protoGetter<MediaList>(StyleSheet.prototype, 'media');
const mediaText = protoGetter<string>(MediaList.prototype, 'mediaText');
const ruleCssText = protoGetter<string>(CSSRule.prototype, 'cssText');
const importSheet = protoGetter<CSSStyleSheet | null>(CSSImportRule.prototype, 'styleSheet');
const sheetListLength = protoGetter<number>(StyleSheetList.prototype, 'length');
const sheetListItem = StyleSheetList.prototype.item;
const ruleListLength = protoGetter<number>(CSSRuleList.prototype, 'length');
const ruleListItem = CSSRuleList.prototype.item;
const MAX_CSS_RULES = 20_000;

export function styleSheetsDigest(doc: Document): string | null {
  const root = docElement(doc);
  if (!root) return null;
  const parts: string[] = [];
  let rules = 0;
  const sheet = (where: string, s: CSSStyleSheet, depth: number): boolean => {
    if (depth > 8) return false;
    let list: CSSRuleList;
    try { list = sheetRules(s); } catch { return false; } // cross-origin or not loaded: unreadable
    parts.push(`S|${where}|${sheetDisabled(s) ? 'off' : 'on'}|${mediaText(sheetMedia(s))}`);
    const n = ruleListLength(list);
    for (let i = 0; i < n; i++) {
      if (++rules > MAX_CSS_RULES) return false;
      const r = ruleListItem.call(list, i);
      if (!r) return false;
      parts.push(`r|${ruleCssText(r)}`);
      if (r instanceof CSSImportRule) { const inner = importSheet(r); if (!inner || !sheet(`${where}>import`, inner, depth + 1)) return false; }
    }
    return true;
  };
  const scope = (where: string, list: StyleSheetList, adopted: readonly CSSStyleSheet[]): boolean => {
    const n = sheetListLength(list);
    for (let i = 0; i < n; i++) { const s = sheetListItem.call(list, i); if (!(s instanceof CSSStyleSheet) || !sheet(`${where}#${i}`, s, 0)) return false; }
    parts.push(`A|${where}|${adopted.length}`);
    for (let i = 0; i < adopted.length; i++) { const s = adopted[i]; if (!s || !sheet(`${where}@${i}`, s, 0)) return false; }
    return true;
  };
  let k = 0;
  // Every shadow root (open, or closed via chrome.dom) can carry its own sheets, incl. :host/::slotted rules.
  const walk = (start: Node): boolean => {
    const w = treeWalker(doc, start, () => NodeFilter.FILTER_ACCEPT);
    for (let n: Node | null = start; n; n = w.nextNode()) {
      if (nodeType(n) !== Node.ELEMENT_NODE) continue;
      const sr = anyShadowRoot(n as Element);
      if (!sr) continue;
      const id = `shadow${k++}`;
      if (!scope(id, shadowStyleSheets(sr), shadowAdopted(sr)) || !walk(sr)) return false;
    }
    return true;
  };
  try {
    if (!scope('doc', docStyleSheets(doc), docAdopted(doc)) || !walk(root)) return null;
  } catch { return null; }
  return sha256Hex(parts.join('\n'));
}

/** R6 whole readable state plus the CSSOM digest; null when either is unknown. */
function fullState(doc: Document, snap: Snapshot | null): string | null {
  const dom = readableState(doc, snap, false);
  const css = styleSheetsDigest(doc);
  return dom === null || css === null ? null : `${dom}|${css}`;
}

/** R6: the page is completely readable: complete capture, no frames/objects/embeds anywhere. */
function pageCompleteFor(doc: Document, snap: Snapshot): boolean {
  const c = snap.coverage;
  return !c.truncated && c.shadowRootsSkipped === 0 && c.crossOriginFrames === 0 && qsaDoc(doc, 'iframe, frame, object, embed').length === 0;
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
  /** element → context digest at the moment WE unticked it (Undo only restores that same box + wording). */
  /** element → identity digest + whole-page readable state right after WE unticked it (R6). */
  const untickedByUs = new WeakMap<Element, { digest: string; postState: string | null; clean: boolean }>();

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
    // Everything the user saw about this control, for the Undo identity check (R3-1).
    const describedTexts = (attr(el, 'aria-describedby') ?? '').split(/\s+/).filter(Boolean)
      .map((id) => { const d = byId(doc, id); return d ? norm(nodeText(d) ?? '') : '\u0000missing'; });
    const allAttributed = snap.snippets.filter((s) => s.controlId === controlId).map((s) => `${s.visibility}:${s.text}`).sort();
    // R4-1: CSS-generated text on the box's own row/label/description is part of what the user saw.
    const contextDigest = sha256Hex(JSON.stringify([me.labelText, describedTexts, allAttributed, fullPresentationText(doc, el)]));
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
      kind: me.obs.kind, pathDigest: myPath, labelDigest: sha256Hex(me.labelText), contextDigest, sameLabelCount, samePathCount,
      checked: isInput ? inputChecked(el) : false,
      disabled: isInput ? inputDisabled(el) : true,
      required: !isInput || inputRequired(el) || ariaRequired || (ariaInvalid !== null && ariaInvalid.trim().toLowerCase() !== 'false'),
      unsupportedContext: !isInput || inputForm(el) !== null || closest(el, INTERACTIVE_ANCESTOR) !== null,
      wording,
      generatedContent: gen.unreadable || media ? 'unreadable' : gen.texts.length ? 'present' : 'none',
    };
  };

  /**
   * Starts recording BEFORE the write (the page's own change handler runs synchronously inside
   * dispatchEvent). `settled()` resolves after no relevant mutation for SETTLE_QUIET_MS (bounded
   * by SETTLE_MAX_MS) with whether ANY attribute ended with a different value than before, other
   * than the control's own `checked` (R3-3). Attribute re-sets to the same value (React re-writes
   * name/type on every render) are not changes.
   */
  const startRecording = (control: Element): { settled(): Promise<boolean> } => {
    const root = docElement(doc);
    const firstOld = new Map<Element, Map<string, string | null>>();
    let onMutation: () => void = () => undefined;
    const record = (records: MutationRecord[]): boolean => {
      const relevant = records;
      if (!relevant.length) return false;
      for (const r of relevant) {
        if (r.type !== 'attributes' || !r.attributeName || nodeType(r.target) !== Node.ELEMENT_NODE) continue;
        const t = r.target as Element;
        if (t === control && r.attributeName === 'checked') continue;
        let m = firstOld.get(t);
        if (!m) { m = new Map(); firstOld.set(t, m); }
        if (!m.has(r.attributeName)) m.set(r.attributeName, r.oldValue);
      }
      return true;
    };
    const obs = new MutationObserverCtor((records) => { if (record(records)) onMutation(); });
    if (root) obs.observe(root, { subtree: true, childList: true, characterData: true, attributes: true, attributeOldValue: true });
    const changedAttributes = (): boolean => {
      for (const [t, m] of firstOld) for (const [name, old] of m) if (attr(t, name) !== old) return true;
      return false;
    };
    return {
      settled: () => new Promise((resolve) => {
        if (!root) { resolve(false); return; }
        let quiet: ReturnType<typeof setTimeout> | null = null;
        const done = (): void => {
          record(obs.takeRecords()); // pending records count too
          obs.disconnect(); if (quiet) clearTimer(quiet); clearTimer(hard); resolve(changedAttributes());
        };
        const arm = (): void => { if (quiet) clearTimer(quiet); quiet = timeout(done, SETTLE_QUIET_MS); };
        onMutation = arm;
        const hard = timeout(done, SETTLE_MAX_MS);
        arm();
      }),
    };
  };

  const refuse = (req: DisarmRequest, reason: DisarmRefusal): DisarmResult =>
    ({ type: 'sd.actionObserved', requestId: req.requestId, token: req.token, op: req.op, controlId: req.controlId, status: 'refused', reason });

  async function perform(req: DisarmRequest): Promise<DisarmResult> {
    const tokenProblem = ledger.consume(req.token, req.expiresAt, now());
    if (tokenProblem) return refuse(req, tokenProblem);
    const pageUrl = docURL(doc);
    const before = snapshot(doc, opts);
    const target = factsFor(before, req.controlId);
    const el = before.controlElements.get(req.controlId) ?? null;
    const ours = el !== null ? untickedByUs.get(el) : undefined;
    const complete = pageCompleteFor(doc, before);
    const refusal = evaluateDisarm(req, {
      pageUrl, demoOrigins: opts.demoStoreOrigins, currentRevision: before.revision,
      remembered: remembered.get(req.revision)?.get(req.controlId) ?? null,
      target, untickedContextDigest: ours?.digest ?? null, pageComplete: complete,
      // R7: Undo only after an untick this script itself judged clean, from exactly the post-untick state.
      stateMatchesUntick: req.op === 'retick' && ours !== undefined && ours.clean && ours.postState !== null && complete
        && fullState(doc, before) === ours.postState,
    });
    if (refusal || !(el instanceof HTMLInputElement) || !checkedSetter) return refuse(req, refusal ?? 'not_checkbox');

    // ---- the single DOM write ------------------------------------------------------------
    const want = TARGET_FOR[req.op] === 'checked';
    const genBefore = presentationText(el);
    const boxGenBefore = fullPresentationText(doc, el);
    const harnessBefore = readableState(doc, null, true);
    const invBefore = req.op === 'untick' ? inventory(doc, el) : null;
    const cssBefore = styleSheetsDigest(doc);
    const recording = startRecording(el);
    // eslint-disable-next-line no-restricted-properties -- F32 single audited write: native setter
    Reflect.apply(checkedSetter, el, [want]);
    // eslint-disable-next-line no-restricted-properties -- F32 single audited write: input event
    Reflect.apply(eventDispatch, el, [new EventCtor('input', { bubbles: true, cancelable: false })]);
    // eslint-disable-next-line no-restricted-properties -- F32 single audited write: change event
    Reflect.apply(eventDispatch, el, [new EventCtor('change', { bubbles: true, cancelable: false })]);
    const attributesChanged = await recording.settled();
    // Generated (::before/::after/::marker) text over the row and its ancestors must be unchanged.
    const presentationChanged = fullPresentationText(doc, el) !== boxGenBefore;
    // CSSOM changes (insertRule, adoptedStyleSheets, sheet.disabled…) leave no mutation record:
    // compare rule digests; an unreadable sheet (e.g. cross-origin) counts as changed (fail closed).
    const cssAfter = styleSheetsDigest(doc);
    const cssomChanged = cssBefore === null || cssAfter === null || cssBefore !== cssAfter;
    const outsideAttributesChanged = attributesChanged || cssomChanged || presentationChanged || presentationText(el) !== genBefore;

    // ---- observe (read-only) ---------------------------------------------------------------
    const after = snapshot(doc, opts);
    const rowPresentationChanged = presentationChanged;
    // R6: parts the capture skips (page-markable harness UI) must be unchanged, else never "Verified".
    const harnessAfter = readableState(doc, null, true);
    const hiddenAreasChanged = harnessBefore === null || harnessAfter === null || harnessBefore !== harnessAfter;
    // The whole readable state right after OUR change: an Undo is allowed only from exactly this state.
    const postState = pageCompleteFor(doc, after) ? fullState(doc, after) : null;
    remember(after);
    const observed = inputChecked(el) ? 'checked' : 'unchecked';
    let afterControlId: string | null = null;
    for (const [id, x] of after.controlElements) if (x === el) afterControlId = id;
    // R7: the content script's own verdict on whether this untick was clean.
    let clean = false;
    if (req.op === 'untick' && target && invBefore && postState !== null && afterControlId !== null && observed === 'unchecked') {
      const afterFacts = factsFor(after, afterControlId);
      const invAfter = inventory(doc, el);
      clean = afterFacts !== null && afterFacts.contextDigest === target.contextDigest
        && !hiddenAreasChanged && !rowPresentationChanged && !attributesChanged && !cssomChanged && invAfter !== null
        && untickWasClean(invBefore, invAfter, after.snippets.find((s) => s.evidenceId === after.controls.find((c) => c.controlId === afterControlId)?.labelEvidenceId)?.text ?? '');
    }
    if (observed === TARGET_FOR[req.op]) {
      if (req.op === 'untick' && target) untickedByUs.set(el, { digest: target.contextDigest, postState, clean }); else untickedByUs.delete(el);
    }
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
      observedState: observed, afterControlId, otherControlsChanged, outsideAttributesChanged, rowPresentationChanged, hiddenAreasChanged, undoEligible: clean, after: toCaptureResult(after, req.requestId, instantNow()),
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
