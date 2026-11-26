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
const rangeSelectNodeContents = Range.prototype.selectNodeContents;
const rangeRect = Range.prototype.getBoundingClientRect;
const gcs = globalThis.getComputedStyle.bind(globalThis);

export const tagName = getter<Element, string>(Element.prototype, 'tagName');
export const parentElement = getter<Node, Element | null>(Node.prototype, 'parentElement');
export const nodeType = getter<Node, number>(Node.prototype, 'nodeType');
export const textData = getter<CharacterData, string>(CharacterData.prototype, 'data');
export const docURL = getter<Document, string>(Document.prototype, 'URL');
export const docTitle = getter<Document, string>(Document.prototype, 'title');
export const docElement = getter<Document, Element | null>(Document.prototype, 'documentElement');
export const docBody = getter<Document, HTMLElement | null>(Document.prototype, 'body');
export const isContentEditable = getter<HTMLElement, boolean>(HTMLElement.prototype, 'isContentEditable');
export const inputType = getter<HTMLInputElement, string>(HTMLInputElement.prototype, 'type');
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

export const qsaDoc = (doc: Document, sel: string): Element[] => Array.from(docQSA.call(doc, sel));
export const qsaEl = (el: Element, sel: string): Element[] => Array.from(elQSA.call(el, sel));
export const attr = (el: Element, name: string): string | null => elGetAttribute.call(el, name);
export const hasAttr = (el: Element, name: string): boolean => elHasAttribute.call(el, name);
export const closest = (el: Element, sel: string): Element | null => elClosest.call(el, sel);
export const contains = (a: Node, b: Node): boolean => nodeContains.call(a, b);
export const byId = (doc: Document, id: string): Element | null => docGetById.call(doc, id);
export const rectOf = (el: Element): DOMRect => elRect.call(el);
export const style = (el: Element): CSSStyleDeclaration => gcs(el);
/** Rendered at all? (display:none on self/ancestor, content-visibility:hidden, visibility:hidden). */
export const isRendered = (el: Element): boolean =>
  elCheckVisibility.call(el, { visibilityProperty: true, checkVisibilityCSS: true, opacityProperty: false, contentVisibilityAuto: false });
export function textRect(doc: Document, node: Text): DOMRect {
  const r = docCreateRange.call(doc);
  rangeSelectNodeContents.call(r, node);
  return rangeRect.call(r);
}
export function treeWalker(doc: Document, root: Node, filter: (n: Node) => number): TreeWalker {
  return docCreateTreeWalker.call(doc, root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, { acceptNode: filter });
}
export const scrollOffsets = (): { x: number; y: number } => ({ x: globalThis.scrollX, y: globalThis.scrollY });
