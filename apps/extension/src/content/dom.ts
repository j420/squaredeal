/**
 * DOM-clobbering-safe accessors (ADR-006). The content script runs in Chrome's ISOLATED world,
 * so the page cannot replace prototype methods we see, but it CAN shadow properties through
 * named-element access: `<form name="querySelectorAll">` replaces `document.querySelectorAll`,
 * `<input name="tagName">` replaces `form.tagName`, `<img name="title">` replaces `document.title`.
 * Every DOM read below therefore goes through a prototype method or prototype getter captured
 * once at load, never through named property access on a page object.
 *
 * Read-only by construction: nothing in this module writes to the DOM.
 */

type Getter<T, R> = (this: T) => R;
function getter<T, R>(proto: object, name: string): (obj: T) => R {
  let p: object | null = proto;
  while (p) {
    const d = Object.getOwnPropertyDescriptor(p, name);
    if (d?.get) { const g = d.get as Getter<T, R>; return (obj: T) => g.call(obj); }
    p = Object.getPrototypeOf(p) as object | null;
  }
  throw new Error(`no getter ${name}`);
}

const docQSA = Document.prototype.querySelectorAll;
const elQSA = Element.prototype.querySelectorAll;
const elGetAttribute = Element.prototype.getAttribute;
const elHasAttribute = Element.prototype.hasAttribute;
const elClosest = Element.prototype.closest;
const elRect = Element.prototype.getBoundingClientRect;
const elCheckVisibility = Element.prototype.checkVisibility;
const nodeContains = Node.prototype.contains;
const docGetById = Document.prototype.getElementById;
const docCreateTreeWalker = Document.prototype.createTreeWalker;
const docCreateRange = Document.prototype.createRange;
const docElementsFromPoint = Document.prototype.elementsFromPoint;
const nodeGetRootNode = Node.prototype.getRootNode;
const nodeHasChildNodes = Node.prototype.hasChildNodes;
const rangeClientRects = Range.prototype.getClientRects;
const rangeSelectNodeContents = Range.prototype.selectNodeContents;
const rangeRect = Range.prototype.getBoundingClientRect;
const gcs = globalThis.getComputedStyle.bind(globalThis);

export const tagName = getter<Element, string>(Element.prototype, 'tagName');
export const parentElement = getter<Node, Element | null>(Node.prototype, 'parentElement');
export const nodeType = getter<Node, number>(Node.prototype, 'nodeType');
export const childNodesOf = getter<Node, NodeListOf<ChildNode>>(Node.prototype, 'childNodes');
export const textContentOf = getter<Node, string | null>(Node.prototype, 'textContent');
export const textData = getter<CharacterData, string>(CharacterData.prototype, 'data');
export const docURL = getter<Document, string>(Document.prototype, 'URL');
export const docTitle = getter<Document, string>(Document.prototype, 'title');
export const docElement = getter<Document, Element | null>(Document.prototype, 'documentElement');
export const docBody = getter<Document, HTMLElement | null>(Document.prototype, 'body');
export const isContentEditable = getter<HTMLElement, boolean>(HTMLElement.prototype, 'isContentEditable');
export const inputType = getter<HTMLInputElement, string>(HTMLInputElement.prototype, 'type');
/** ADR-0010 v3.1: read ONLY to test whether a readonly/disabled field holds a letter or digit; never stored or emitted. */
export const inputValue = getter<HTMLInputElement, string>(HTMLInputElement.prototype, 'value');
export const inputReadOnly = getter<HTMLInputElement, boolean>(HTMLInputElement.prototype, 'readOnly');
export const textareaValue = getter<HTMLTextAreaElement, string>(HTMLTextAreaElement.prototype, 'value');
/** ADR-0010 v3.2: the merchant's default (value attribute / textarea text); compared to `value` for presence only. */
export const inputDefaultValue = getter<HTMLInputElement, string>(HTMLInputElement.prototype, 'defaultValue');
export const textareaDefaultValue = getter<HTMLTextAreaElement, string>(HTMLTextAreaElement.prototype, 'defaultValue');
export const textareaReadOnly = getter<HTMLTextAreaElement, boolean>(HTMLTextAreaElement.prototype, 'readOnly');
export const textareaDisabled = getter<HTMLTextAreaElement, boolean>(HTMLTextAreaElement.prototype, 'disabled');
export const imgComplete = getter<HTMLImageElement, boolean>(HTMLImageElement.prototype, 'complete');
export const imgNaturalWidth = getter<HTMLImageElement, number>(HTMLImageElement.prototype, 'naturalWidth');
export const inputChecked = getter<HTMLInputElement, boolean>(HTMLInputElement.prototype, 'checked');
export const inputDisabled = getter<HTMLInputElement, boolean>(HTMLInputElement.prototype, 'disabled');
export const inputLabels = getter<HTMLInputElement, NodeListOf<HTMLLabelElement> | null>(HTMLInputElement.prototype, 'labels');
export const selectDisabled = getter<HTMLSelectElement, boolean>(HTMLSelectElement.prototype, 'disabled');
export const selectLabels = getter<HTMLSelectElement, NodeListOf<HTMLLabelElement>>(HTMLSelectElement.prototype, 'labels');
export const selectSelectedOptions = getter<HTMLSelectElement, HTMLCollectionOf<HTMLOptionElement>>(HTMLSelectElement.prototype, 'selectedOptions');
export const optionText = getter<HTMLOptionElement, string>(HTMLOptionElement.prototype, 'text');
export const iframeContentDocument = getter<HTMLIFrameElement, Document | null>(HTMLIFrameElement.prototype, 'contentDocument');
export const scrollWidth = getter<Element, number>(Element.prototype, 'scrollWidth');
export const scrollHeight = getter<Element, number>(Element.prototype, 'scrollHeight');
export const clientWidth = getter<Element, number>(Element.prototype, 'clientWidth');
export const shadowRootOpen = getter<Element, ShadowRoot | null>(Element.prototype, 'shadowRoot');
export const shadowHost = getter<ShadowRoot, Element>(ShadowRoot.prototype, 'host');
export const elAssignedSlot = getter<Element, HTMLSlotElement | null>(Element.prototype, 'assignedSlot');
export const textAssignedSlot = getter<Text, HTMLSlotElement | null>(Text.prototype, 'assignedSlot');
export const labelControl = getter<HTMLLabelElement, HTMLElement | null>(HTMLLabelElement.prototype, 'control');
export const viewport = (): { w: number; h: number } => ({ w: globalThis.innerWidth, h: globalThis.innerHeight });
export const rootNode = (n: Node): Node => nodeGetRootNode.call(n);
export const hasChildren = (n: Node): boolean => nodeHasChildNodes.call(n);
export const elementsAt = (doc: Document, x: number, y: number): Element[] => docElementsFromPoint.call(doc, x, y);
/** Open OR closed shadow root (closed ones only via the extension-only chrome.dom API). */
export function anyShadowRoot(el: Element): ShadowRoot | null {
  const open = shadowRootOpen(el);
  if (open) return open;
  try {
    const d = (globalThis as unknown as { chrome?: { dom?: { openOrClosedShadowRoot?: (e: Element) => ShadowRoot | null } } }).chrome?.dom;
    return d?.openOrClosedShadowRoot?.(el) ?? null;
  } catch { return null; }
}
/**
 * Parent in the FLATTENED tree (what rendering uses): a slotted node's slot, else its parent
 * element, else (at a shadow root) the shadow host. Styles such as opacity, colour, aria-hidden
 * containment and clipping follow this chain, not the light-DOM parentElement chain (review H1).
 */
export function flatParent(el: Element): Element | null {
  const slot = elAssignedSlot(el);
  if (slot) return slot;
  const p = parentElement(el);
  if (p) return p;
  const r = rootNode(el);
  return r instanceof ShadowRoot ? shadowHost(r) : null;
}
/** The element that represents `el` in the document tree (retargeted out of shadow roots). */
export function docLevel(el: Element): Element {
  let e = el;
  for (let r = rootNode(e); r instanceof ShadowRoot; r = rootNode(e)) e = shadowHost(r);
  return e;
}

export const qsaDoc = (doc: Document, sel: string): Element[] => Array.from(docQSA.call(doc, sel));
export const qsaEl = (el: Element, sel: string): Element[] => Array.from(elQSA.call(el, sel));
export const attr = (el: Element, name: string): string | null => elGetAttribute.call(el, name);
export const hasAttr = (el: Element, name: string): boolean => elHasAttribute.call(el, name);
export const closest = (el: Element, sel: string): Element | null => elClosest.call(el, sel);
export const contains = (a: Node, b: Node): boolean => nodeContains.call(a, b);
export const byId = (doc: Document, id: string): Element | null => docGetById.call(doc, id);
export const rectOf = (el: Element): DOMRect => elRect.call(el);
export const style = (el: Element): CSSStyleDeclaration => gcs(el);
/** Computed style of a pseudo-element; read-only (F41 backdrop / ADR-006 first-line checks). */
export const pseudoStyle = (el: Element, pseudo: '::before' | '::after' | '::first-line' | '::first-letter'): CSSStyleDeclaration => gcs(el, pseudo);
/** Has a box at all? (display:none on self/ancestor, content-visibility:hidden) — ignores visibility. */
export const isDisplayed = (el: Element): boolean =>
  elCheckVisibility.call(el, { visibilityProperty: false, checkVisibilityCSS: false, opacityProperty: false, contentVisibilityAuto: false });
/** Rendered at all? (display:none on self/ancestor, content-visibility:hidden, visibility:hidden). */
export const isRendered = (el: Element): boolean =>
  elCheckVisibility.call(el, { visibilityProperty: true, checkVisibilityCSS: true, opacityProperty: false, contentVisibilityAuto: false });
export function textRect(doc: Document, node: Text): DOMRect {
  const r = docCreateRange.call(doc);
  rangeSelectNodeContents.call(r, node);
  return rangeRect.call(r);
}
/** First line box of a text node (its centre belongs to this text, unlike a multi-line union rect). */
export function firstLineRect(doc: Document, node: Text): DOMRect | null {
  const r = docCreateRange.call(doc);
  rangeSelectNodeContents.call(r, node);
  const list = rangeClientRects.call(r);
  for (let i = 0; i < list.length; i++) { const x = list.item(i); if (x && x.width > 0 && x.height > 0) return x; }
  return null;
}
export function treeWalker(doc: Document, root: Node, filter: (n: Node) => number): TreeWalker {
  return docCreateTreeWalker.call(doc, root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, { acceptNode: filter });
}
export const scrollOffsets = (): { x: number; y: number } => ({ x: globalThis.scrollX, y: globalThis.scrollY });
