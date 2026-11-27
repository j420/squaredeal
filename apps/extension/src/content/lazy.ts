/**
 * Lazy, clobbering-safe prototype getters (ADR-006) for the F08/F25 content modules.
 *
 * The getter is looked up along the prototype chain on FIRST USE, never at module load, so a browser
 * that renames or moves an accessor (Chromium 158 inserted NodeRange between Range and AbstractRange)
 * cannot stop content.js from loading and break every capture. A missing getter throws only inside
 * the call; each caller catches that and fails safe (see own-selection.ts, show-on-page.ts,
 * selection.ts). Resolution walks prototypes, never named properties on page objects.
 */
export class MissingGetterError extends Error {
  constructor(name: string) { super(`no getter ${name}`); this.name = 'MissingGetterError'; }
}

export function lazyGetter<T, R>(proto: () => object | undefined, name: string): (obj: T) => R {
  let g: ((this: T) => R) | null = null;
  return (obj: T): R => {
    if (!g) {
      for (let p: object | null = proto() ?? null; p; p = Object.getPrototypeOf(p) as object | null) {
        const d = Object.getOwnPropertyDescriptor(p, name)?.get;
        if (d) { g = d as (this: T) => R; break; }
      }
      if (!g) throw new MissingGetterError(name);
    }
    return g.call(obj);
  };
}
