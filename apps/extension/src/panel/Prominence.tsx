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

/** "the renewal terms are about one-third the size of the headline price" (plain lead text). */
export function sizeSentence(ratio: number): string {
  const w = sizeWords(ratio);
  return w === 'about the same size' ? 'the renewal terms are about the same size as the headline price' : `the renewal terms are ${w} of the headline price`;
}
/** Plain lead for the size row; the CSS/px detail follows in a short technical note. */
export const SIZE_LEAD = 'Text size the page’s styles set';

const vpWords = (t: Tri): string => (t === 'yes' ? 'on the first screen of the page' : t === 'no' ? 'outside the first screen of the page' : 'not measured');
const missingWords = (m: readonly ('headline' | 'subordinate')[]): string => m.map((x) => (x === 'headline' ? 'the headline price' : 'the renewal terms')).join(' and ');
const contrastWords = (s: ProminenceSide): string => (s.contrast === null ? 'not measured' : `${String(Number(s.contrast.toFixed(2)))}:1`);
/** The only label any contrast figure is ever shown with (review round 4): declared styles, never pixels. */
export const CONTRAST_LABEL = 'Contrast between the text colour and background colour the page’s styles set; what is actually drawn may differ (not checked)';

function Rows({ c }: { c: ProminenceComparison }): ReactNode {
  const { headline: h, subordinate: u } = c;
  return (
    <ul className="sd-list" data-testid="prominence-components">
      <li data-testid="prominence-size">
        {c.size.kind === 'known'
          ? <>{SIZE_LEAD}: {sizeSentence(c.size.ratio)}. <span className="sd-muted sd-prominence__tech">Technical detail: CSS font size {fmtPx(c.size.subordinatePx)} for the renewal terms, {fmtPx(c.size.headlinePx)} for the headline price.</span></>
          : <>{SIZE_LEAD}: not measured for {missingWords(c.size.missing)} (mixed sizes, scaled or zoomed text, adjusted web fonts, or a size that could not be read).</>}
      </li>
      <li data-testid="prominence-contrast">
        {CONTRAST_LABEL}: renewal terms {contrastWords(u)}, headline price {contrastWords(h)}.
        {' '}For reference, a widely used accessibility guideline asks for at least 4.5:1 for normal-size text <span className="sd-muted sd-prominence__tech">(WCAG 2, level AA)</span>.
        {u.contrast === null || h.contrast === null ? ' Not measured means the page’s styles alone could not say which colours are drawn there (for example mixed colours, decorations, outlines, strokes, filters, images, or a background other elements may draw).' : null}
      </li>
      <li data-testid="prominence-distance">
        {c.distance.kind === 'known'
          ? c.distance.direction === 'overlapping'
            ? <>Position: the two texts overlap vertically.</>
            : <>Position: the renewal terms were {fmtInt(c.distance.px)} px {c.distance.direction} the headline price.</>
          : <>Position: not measured for {missingWords(c.distance.missing)}.</>}
      </li>
      <li data-testid="prominence-viewport">Renewal terms: {vpWords(u.inInitialViewport)}. Headline price: {vpWords(h.inInitialViewport)}.</li>
      {([{ label: 'the renewal terms', s: u }, { label: 'the headline price', s: h }] as const).map(({ label, s }) =>
        s.opacity !== null && s.opacity < 1 ? <li key={label}>The page&rsquo;s styles set {label} to {Math.round(s.opacity * 100)}% opacity (not included in the contrast figure).</li> : null)}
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
          <p className="sd-muted"><strong>This is a measurement, not a judgement.</strong> It compares text size, how the text colour contrasts with its background, position, and whether the text was on the first screen, as the page&rsquo;s styles set them, read on this device, not from what is drawn: a page&rsquo;s styles can make what you see differ. It does not say whether the page is fair or lawful, and it cannot see images, animation, or how the page looks on other screens.</p>
          <p className="sd-muted sd-prominence__tech">Technical note: sizes are CSS font sizes and distances are CSS pixels (px); contrast is the WCAG 2 contrast ratio of the colours the styles declare.</p>
        </div>
      ) : null}
    </details>
  );
}
