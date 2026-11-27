/**
 * ADR-0010 v3.1 pure helpers (no DOM access): the text a CSS `content` value renders, and the legacy
 * `clip: rect()` rectangle. Kept apart from collect.ts/visibility.ts so they are unit-testable.
 */
/** Text a `content` value renders: strings, attr() values and counters (digits); images and quotes add none. */
export function pseudoContentText(content: string, attrOf: (name: string) => string | null, quotes = ''): string {
  if (!content || content === 'none' || content === 'normal') return '';
  let out = '';
  // Images (url(), image-set(), gradients …) render no text: drop them before reading the strings.
  const value = content.replace(/(?:url|image-set|-webkit-image-set|(?:repeating-)?(?:linear|radial|conic)-gradient)\((?:[^()]|\([^()]*\))*\)/g, ' ');
  const re = /"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'|attr\(\s*([-\w]+)[^)]*\)|counters?\([^)]*\)/g;
  // v3.2: open-quote/close-quote render strings from the computed `quotes`; any of them may carry words.
  if (/(?<![\w-])(open|close)-quote\b/.test(value) && quotes && quotes !== 'none' && quotes !== 'auto') {
    for (const q of quotes.matchAll(/"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'/g)) out += ` ${(q[1] ?? q[2] ?? '').replace(/\\(.)/g, '$1')}`;
  }
  for (let m = re.exec(value); m; m = re.exec(value)) {
    if (m[1] !== undefined || m[2] !== undefined) out += ` ${(m[1] ?? m[2] ?? '').replace(/\\(.)/g, '$1')}`;
    else if (m[3] !== undefined) out += ` ${attrOf(m[3]) ?? ''}`;
    else out += ' 1'; // a counter renders a number
  }
  return out.trim();
}


/**
 * The legacy `clip` rectangle in viewport coordinates, from its computed value `rect(t, r, b, l)` and
 * the element's border box. `auto` is the border-box edge. null = not a px rect (fail closed).
 */
export function clipRectOf(clip: string, box: { left: number; top: number; width: number; height: number }): { left: number; top: number; right: number; bottom: number } | null {
  const m = /^rect\((.*)\)$/.exec(clip.trim());
  if (!m) return null;
  const parts = (m[1] ?? '').split(/\s*,\s*|\s+/).filter(Boolean);
  if (parts.length !== 4) return null;
  const px = (v: string, auto: number): number | null => (v === 'auto' ? auto : /^-?\d+(\.\d+)?px$/.test(v) ? Number.parseFloat(v) : /^0$/.test(v) ? 0 : null);
  const [t, r, b, l] = [px(parts[0] as string, 0), px(parts[1] as string, box.width), px(parts[2] as string, box.height), px(parts[3] as string, 0)];
  if (t === null || r === null || b === null || l === null) return null;
  return { left: box.left + l, top: box.top + t, right: box.left + r, bottom: box.top + b };
}
