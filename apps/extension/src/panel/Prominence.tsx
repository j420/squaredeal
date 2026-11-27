/**
 * F41 Disclosure Score, measured-only slice (E). A collapsed card comparing how the renewal price
 * was presented against the headline amount (due today), component by component, from the style
 * metrics the read-only capture measured. No score, grade or verdict: neutral measurements only,
 * each with an explicit "not measured" state (docs/prominence-rubric.md). Pure display: no
 * messages, no storage, no network; the content is rendered only once the user opens it.
 * The N6 cropped-image (vision) part of F41 is not implemented.
 */
import { useId, useMemo, useState, type ReactNode } from 'react';
import type { CaptureResult, Offer } from '@sd/domain';
import { compareProminence, prominencePair, type ProminenceComparison, type ProminenceSide, type Tri } from '@sd/extract';

export const PROMINENCE_SUMMARY = 'How prominent was the renewal price compared with the headline price?';

const FRACTIONS: readonly [number, string][] = [[1 / 5, 'one-fifth'], [1 / 4, 'one-quarter'], [1 / 3, 'one-third'], [1 / 2, 'half'], [2 / 3, 'two-thirds'], [3 / 4, 'three-quarters']];
const fmtPx = (v: number): string => `${Number.isInteger(v) ? v : v.toFixed(1)} px`;
const fmtInt = (v: number): string => v.toLocaleString('en-US');

/** Neutral words for a size ratio (subordinate ÷ headline). */
export function sizeWords(ratio: number): string {
  if (ratio >= 0.9 && ratio <= 1.1) return 'about the same size';
  if (ratio < 1) {
    for (const [f, w] of FRACTIONS) if (Math.abs(ratio - f) <= 0.03) return `about ${w} the size`;
    return `about ${Math.round(ratio * 100)}% of the size`;
  }
  return `about ${ratio.toFixed(1)} times the size`;
}

const vpWords = (t: Tri): string => (t === 'yes' ? 'on the first screen of the page' : t === 'no' ? 'outside the first screen of the page' : 'not measured');
const missingWords = (m: readonly ('headline' | 'subordinate')[]): string => m.map((x) => (x === 'headline' ? 'the headline price' : 'the renewal terms')).join(' and ');
const contrastWords = (s: ProminenceSide): string => (s.contrast === null ? 'not measured'
  : `${String(Number(s.contrast.toFixed(2)))}:1 (${s.drawn === 'clear' ? 'checked against what is drawn at its position' : 'not checked against what is drawn, for example because it was off the screen when read'})`);

function Rows({ c }: { c: ProminenceComparison }): ReactNode {
  const { headline: h, subordinate: u } = c;
  return (
    <ul className="sd-list" data-testid="prominence-components">
      <li data-testid="prominence-size">
        {c.size.kind === 'known'
          ? <>Size: the renewal terms were shown at {fmtPx(c.size.subordinatePx)}, the headline price at {fmtPx(c.size.headlinePx)} ({sizeWords(c.size.ratio)}).</>
          : <>Size: not measured for {missingWords(c.size.missing)} (mixed sizes, scaled or zoomed text, or a size that could not be read).</>}
      </li>
      <li data-testid="prominence-contrast">
        Contrast of the page&rsquo;s styled text and background colours (what is drawn on screen may differ): renewal terms {contrastWords(u)}, headline price {contrastWords(h)}.
        {u.drawn === 'clear' || h.drawn === 'clear' ? ' “Checked” means only the text’s own containers were found under it; shadows and click-through layers are not seen.' : null}
        {' '}For reference, WCAG 2 level AA asks for at least 4.5:1 for normal-size text.
        {u.contrast === null || h.contrast === null ? ' Not measured means the text had mixed colours or first-line/first-letter styling, an image or filter behind it, or a background that other elements may draw (background drawn by other elements isn’t seen).' : null}
      </li>
      <li data-testid="prominence-distance">
        {c.distance.kind === 'known'
          ? c.distance.direction === 'overlapping'
            ? <>Position: the two texts overlap vertically.</>
            : <>Position: the renewal terms were {fmtInt(c.distance.px)} px {c.distance.direction} the headline price.</>
          : <>Position: not measured for {missingWords(c.distance.missing)}.</>}
      </li>
      <li data-testid="prominence-viewport">Renewal terms: {vpWords(u.inInitialViewport)}. Headline price: {vpWords(h.inInitialViewport)}.</li>
      {([{ label: 'The renewal terms were', s: u }, { label: 'The headline price was', s: h }] as const).map(({ label, s }) =>
        s.opacity !== null && s.opacity < 1 ? <li key={label}>{label} drawn at {Math.round(s.opacity * 100)}% opacity (not included in the styled-colour contrast figure).</li> : null)}
      {[u, h].some((s) => s.visibility !== 'visible') ? <li>Square Deal could not confirm that all of this text was clearly visible on the page.</li> : null}
    </ul>
  );
}

export function Prominence({ capture, offer, stale }: { capture: CaptureResult; offer: Offer; stale: boolean }): ReactNode {
  const id = useId();
  const [open, setOpen] = useState(false);
  const view = useMemo(() => {
    const pair = prominencePair(offer);
    return pair.ok ? compareProminence(capture.snippets, pair.headlineId, pair.subordinateId) : pair;
  }, [capture.snippets, offer]);
  return (
    <details className="sd-card sd-details sd-prominence" data-testid="prominence" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary id={`${id}-s`}>{PROMINENCE_SUMMARY}</summary>
      {open ? (
        <div aria-labelledby={`${id}-s`} role="group">
          {stale ? <p className="sd-muted">The page changed after these measurements; check again to measure it as it is now.</p> : null}
          {view.ok ? (
            <>
              <p>Renewal terms: <q>{view.subordinate.quote}</q></p>
              <p>Headline price: <q>{view.headline.quote}</q></p>
              <Rows c={view} />
            </>
          ) : (
            <p data-testid="prominence-unavailable">
              {view.reason === 'no_renewal' ? 'This check did not read a renewal price on this page, so there is nothing to compare.'
                : view.reason === 'no_headline' ? 'This check did not read an amount due today on this page, so there is nothing to compare.'
                  : view.reason === 'same_evidence' ? 'The renewal price and the headline price were in the same piece of text, so they were not compared separately.'
                    : 'The text for this comparison is not in this capture.'}
            </p>
          )}
          <p className="sd-muted"><strong>This is a measurement, not a judgement.</strong> It compares font size, the contrast of the styled text and background colours, position and whether the text was on the first screen, as measured on this device from the page&rsquo;s styles. It does not say whether the page is fair or lawful, and it cannot see images, animation, background drawn by other elements, or how the page looks on other screens.</p>
        </div>
      ) : null}
    </details>
  );
}
