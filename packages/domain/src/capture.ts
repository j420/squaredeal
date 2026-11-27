/**
 * Capture contract (G2, F19/F25/F27). Content script → panel. Visible rendered text only:
 * never input values, password/card fields, hidden nodes, cookies, full HTML or query strings.
 * Every snippet becomes an Evidence record in the panel; the content script never sees intent.
 */
import { z } from 'zod';
import { InstantSchema } from './time.js';
import { EvidenceIdSchema } from './evidence.js';

export const MAX_SNIPPETS = 200;
export const MAX_SNIPPET_CHARS = 600;

export const SnippetRoleSchema = z.enum(['heading', 'price', 'total', 'terms', 'control_label', 'button_label', 'policy_link', 'notice', 'other']);

/** Bounds for F41 style metrics (CSS px). Anything outside is not a plausible rendered page. */
export const MAX_METRIC_FONT_PX = 2000;
export const MAX_METRIC_COORD_PX = 1_000_000;
/** F41: a declared font-family list longer than this is not reported (bounded page-controlled text). */
export const MAX_METRIC_FONT_FAMILY_CHARS = 200;
/** An opaque sRGB colour, 8 bits per channel. */
export const MetricColorSchema = z.strictObject({
  r: z.number().int().min(0).max(255),
  g: z.number().int().min(0).max(255),
  b: z.number().int().min(0).max(255),
});
export type MetricColor = z.infer<typeof MetricColorSchema>;
/**
 * F41 measured-only style metrics of one snippet, read during the same read-only capture walk
 * (no DOM writes or listeners; a few memoised getComputedStyle reads, no extra geometry reads). Every field is OPTIONAL: a metric the
 * capture could not establish (or that the text runs disagree on) is ABSENT, never 0. NOT part of the semantic revision (F19):
 * layout and styling may change without the page's meaning changing. Measurements only; no score.
 */
export const SnippetMetricsSchema = z.strictObject({
  /** Computed font-size (px), present only when EVERY text run of the snippet has it and none is transformed/zoomed. */
  fontPx: z.number().positive().max(MAX_METRIC_FONT_PX).optional(),
  /**
   * Computed (DECLARED) numeric font-weight, 1..1000, present only when every run agrees and nothing known makes the drawn weight
   * differ: no font-variation-settings, no variable FontFace on the page, no ::first-line/::first-letter restyle, no text stroke,
   * and for a web-font family a loaded face of exactly that weight (otherwise the browser synthesises or substitutes it).
   * Separate from fontPx: never folded into the size figure.
   */
  fontWeight: z.number().int().min(1).max(1000).optional(),
  /** Computed (DECLARED) font-family list, whitespace-normalised; which installed font was drawn is NOT known. Present only when every run agrees. */
  fontFamily: z.string().min(1).max(MAX_METRIC_FONT_FAMILY_CHARS).regex(/^[\x20-\x7e]+$/).optional(),
  /** Text colour composited over `background` (opaque sRGB); present only when every run agrees. */
  color: MetricColorSchema.optional(),
  /** Opaque composited background; absent when runs differ, an image/gradient/unparseable colour intervenes, or other elements may paint the backdrop. */
  background: MetricColorSchema.optional(),
  /** Effective opacity (product over the flattened ancestor chain), 0..1; present only when every run agrees. */
  opacity: z.number().min(0).max(1).optional(),
  /** Union of the snippet's text boxes in DOCUMENT coordinates (CSS px, integer, width/height ≥ 1); absent in a fixed/sticky chain. */
  box: z.strictObject({
    left: z.number().int().min(-MAX_METRIC_COORD_PX).max(MAX_METRIC_COORD_PX),
    top: z.number().int().min(-MAX_METRIC_COORD_PX).max(MAX_METRIC_COORD_PX),
    width: z.number().int().min(1).max(MAX_METRIC_COORD_PX),
    height: z.number().int().min(1).max(MAX_METRIC_COORD_PX),
  }).optional(),
  /** Does the box overlap the page's first screen (document top-left, the viewport size at capture)? */
  inInitialViewport: z.boolean().optional(),
});
export type SnippetMetrics = z.infer<typeof SnippetMetricsSchema>;

export const SnippetSchema = z.strictObject({
  evidenceId: EvidenceIdSchema,
  role: SnippetRoleSchema,
  text: z.string().min(1).max(MAX_SNIPPET_CHARS),
  /** 'suspicious' = failed the deterministic visibility verdict (ADR-006); never a definite premise. */
  visibility: z.enum(['visible', 'suspicious']),
  /** Document order index, for stable display and deterministic ids. */
  order: z.number().int().min(0).max(100000),
  /**
   * The checkout control (radio/checkbox/select) whose option group this text belongs to, when the
   * DOM structure evidences it (the control's label element, or the nearest ancestor that contains
   * exactly one such control). Absent = not attributable. Lets extraction scope a price to its plan
   * (review H5/H4). Structural evidence only; never inferred from wording.
   */
  controlId: z.string().regex(/^ctl_[a-z0-9_-]{1,48}$/).optional(),
  /** F41 measured style metrics (optional, additive; excluded from the revision). */
  metrics: SnippetMetricsSchema.optional(),
});
export type Snippet = z.infer<typeof SnippetSchema>;

export const ControlObsSchema = z.strictObject({
  controlId: z.string().regex(/^ctl_[a-z0-9_-]{1,48}$/),
  kind: z.enum(['checkbox', 'radio', 'select']),
  labelEvidenceId: EvidenceIdSchema,
  /** checkbox/radio: 'checked' | 'unchecked'; select: the visible selected option text (≤120). */
  state: z.string().max(120),
  disabled: z.boolean(),
  /** Radio group / select name scope, sanitised (≤48) — used to group mutually exclusive options. */
  group: z.string().max(48).nullable(),
});
export type ControlObs = z.infer<typeof ControlObsSchema>;

export const CaptureRequestSchema = z.strictObject({
  type: z.literal('sd.capture'),
  requestId: z.string().regex(/^req_[a-z0-9]{8,32}$/),
});
export type CaptureRequest = z.infer<typeof CaptureRequestSchema>;

export const CaptureResultSchema = z.strictObject({
  type: z.literal('sd.captureResult'),
  requestId: z.string().regex(/^req_[a-z0-9]{8,32}$/),
  /** origin + pathname only; no query, fragment or userinfo. */
  sanitizedUrl: z.string().max(300),
  /** SHA-256 over the canonical JSON of snippets (WITHOUT `metrics`) + controls: the semantic revision (F19). */
  revision: z.string().regex(/^sha256:[0-9a-f]{64}$/),
  capturedAt: InstantSchema,
  language: z.string().min(2).max(16),
  title: z.string().max(200),
  snippets: z.array(SnippetSchema).max(MAX_SNIPPETS),
  controls: z.array(ControlObsSchema).max(24),
  coverage: z.strictObject({
    crossOriginFrames: z.number().int().min(0),
    truncated: z.boolean(),
    excludedSensitiveFields: z.number().int().min(0),
    /** Number of PII redactions applied to snippet text (lane C request R2). */
    redactions: z.number().int().min(0).optional(),
    /** Open shadow roots / slotted content not captured (review H2): coverage is incomplete. */
    shadowRootsSkipped: z.number().int().min(0).optional(),
    /**
     * ADR-0010 v3: number of possibly-hidden text runs on the WHOLE page (counted before the bounded
     * selection) that carry a letter or digit and are not an allowlisted benign phrase
     * (`countsAsHiddenText`). Present only when > 0, so pages without such text stay byte-identical.
     * Extraction takes the max of this and the counted suspicious snippets actually present, so a
     * missing or forged value can never hide them.
     */
    hiddenWordedRuns: z.number().int().min(1).max(100000).optional(),
    /**
     * ADR-0010 v3.1: coverage gaps. The count of page content with a letter or digit that the
     * capture does not read into snippets:
     * - contenteditable roots holding text (only tested for a letter or digit, never read);
     * - SVG <text>/<title> and MathML text;
     * - shadow roots holding text;
     * - ::before/::after `content`;
     * - readonly or disabled text-field values (only tested, never read);
     * - broken-image alt text.
     * Readable kinds go through the same benign allowlist. Counted over the whole page. Present only
     * when > 0. Any gap makes every definite fact unknown, the same as hidden text.
     */
    unreadWordedContent: z.number().int().min(1).max(100000).optional(),
  }),
});
export type CaptureResult = z.infer<typeof CaptureResultSchema>;

/** Content script → panel when a relevant DOM mutation changes the semantic revision (F19). */
export const RevisionChangedSchema = z.strictObject({
  type: z.literal('sd.revisionChanged'),
  revision: z.string().regex(/^sha256:[0-9a-f]{64}$/),
});
export type RevisionChanged = z.infer<typeof RevisionChangedSchema>;

// ── F08 Evidence Hunter: user-selected text (additive; ADR-005 panel→content command) ─────────

export const MAX_SELECTION_CHARS = MAX_SNIPPET_CHARS;
export const MAX_SELECTION_HEADING_CHARS = 200;
export const MAX_SELECTION_CONTEXT_CHARS = 400;
export const MAX_SELECTION_AFTER_CHARS = 300;

/**
 * Panel → content: read the user's CURRENT text selection in the top frame (`want: 'selection'`),
 * or only the page context (`want: 'page_context'`: sanitized URL, revision, language, demo-store
 * flag — no page text). Carries no intent, money, decision, URL or selector.
 */
export const SelectionRequestSchema = z.strictObject({
  type: z.literal('sd.captureSelection'),
  requestId: z.string().regex(/^req_[a-z0-9]{8,32}$/),
  want: z.enum(['selection', 'page_context']),
});
export type SelectionRequest = z.infer<typeof SelectionRequestSchema>;

/**
 * Why no text came back. Text is sent ONLY for 'ok'; every refusal carries no page text at all.
 *  no_selection   nothing (or only whitespace) is selected in the top document
 *  too_long       the selection exceeds MAX_SELECTION_CHARS after normalisation (never truncated)
 *  not_visible    part of the selection is not positively visible (ADR-006 verdict) or not rendered
 *  not_page_text  the selection touches form fields, editable text (or a designMode page) or excluded demo controls
 *  embedded       the selection is inside an embedded component (shadow DOM) Square Deal does not read
 *  context_only   `want: 'page_context'` — no selection was read
 *  square_deal_selection  the selection is exactly the text F25 "Show on page" selected, not the user's own
 */
export const SelectionStatusSchema = z.enum(['ok', 'no_selection', 'too_long', 'not_visible', 'not_page_text', 'embedded', 'context_only', 'square_deal_selection']);
export type SelectionStatus = z.infer<typeof SelectionStatusSchema>;

export const SelectedTextSchema = z.strictObject({
  evidenceId: EvidenceIdSchema,
  /** Normalised, PII-redacted selected text (same redactor as capture). */
  text: z.string().min(1).max(MAX_SELECTION_CHARS),
  /** Nearest visible heading before the selection (redacted), used only to judge scope. */
  heading: z.string().min(1).max(MAX_SELECTION_HEADING_CHARS).nullable(),
  /** Visible text just before the selection, back to that heading (redacted, ≤400), used only to judge scope. */
  context: z.string().min(1).max(MAX_SELECTION_CONTEXT_CHARS).nullable(),
  /** True when the visible text before the selection was longer than the context window (scope cannot be cleared). */
  contextCut: z.boolean(),
  /** Visible section titles above the nearest heading (higher heading levels, nearest last; redacted), used only to judge scope. */
  outline: z.array(z.string().min(1).max(MAX_SELECTION_HEADING_CHARS)).max(8),
  /** Visible text right after the selection (rest of its block + the next block, ≤300, redacted), used only to judge scope. */
  after: z.string().min(1).max(MAX_SELECTION_AFTER_CHARS).nullable(),
  /** True when pseudo-element text (::before/::after) or an image/svg is in or around the selection: unreadable scope. */
  unreadable: z.boolean(),
  /**
   * ADR-0010 v3: the selection's page holds possibly-hidden text that counts (`countsAsHiddenText`)
   * anywhere, so the selection is never applied as definite evidence. Absent = none.
   */
  hiddenOnPage: z.literal(true).optional(),
  /** Only positively visible selections are ever returned. */
  visibility: z.literal('visible'),
  redactions: z.number().int().min(0),
});
export type SelectedText = z.infer<typeof SelectedTextSchema>;

export const SelectionResultSchema = z.strictObject({
  type: z.literal('sd.selectionResult'),
  requestId: z.string().regex(/^req_[a-z0-9]{8,32}$/),
  status: SelectionStatusSchema,
  /** origin + pathname only; no query, fragment or userinfo (same sanitiser as capture). */
  sanitizedUrl: z.string().max(300),
  /** Semantic revision of the page when the selection was read (same algorithm as capture). */
  revision: z.string().regex(/^sha256:[0-9a-f]{64}$/),
  capturedAt: InstantSchema,
  language: z.string().min(2).max(16),
  /** True only on a build-time configured fictional demo-store origin (its clock is synthetic). */
  demoStore: z.boolean(),
  selection: SelectedTextSchema.nullable(),
}).refine((r) => (r.status === 'ok') === (r.selection !== null), { message: 'selection text is present iff status is ok', path: ['selection'] });
export type SelectionResult = z.infer<typeof SelectionResultSchema>;

// ── F25 "Show on page" (additive; ADR-005 panel→content command, read-only) ───────────────────

/**
 * Panel → content: select (with the document Selection, nothing else) the UNIQUE exact occurrence
 * of a saved quote in the visible text of the captured page, if the page is still at `revision`.
 * Carries no intent, money, decision, URL or selector: only the revision the quote was saved at,
 * the evidence id it was saved under and the quote itself (at most one snippet long). The content
 * script recomputes the revision and refuses on any difference; the reply carries no page text.
 */
export const ShowOnPageRequestSchema = z.strictObject({
  type: z.literal('sd.showOnPage'),
  revision: z.string().regex(/^sha256:[0-9a-f]{64}$/),
  evidenceId: EvidenceIdSchema,
  quote: z.string().min(1).max(MAX_SNIPPET_CHARS).refine((q) => q.trim().length > 0, { message: 'blank quote' }),
});
export type ShowOnPageRequest = z.infer<typeof ShowOnPageRequestSchema>;

/**
 *  shown         exactly one occurrence was found, selected and scrolled to
 *  page_changed  the page's semantic revision is no longer the saved one (nothing done)
 *  not_found     the quote is not (any more) in the visible page text, not exactly once in that evidence's
 *                text, or its range would cover text Square Deal did not read as visible
 *  ambiguous     the quote occurs more than once in the visible page text (nothing selected)
 *  focus_in_field  the user's focus is in an editable field on the page (nothing selected: the caret is theirs)
 */
export const ShowOnPageStatusSchema = z.enum(['shown', 'page_changed', 'not_found', 'ambiguous', 'focus_in_field']);
export type ShowOnPageStatus = z.infer<typeof ShowOnPageStatusSchema>;
/** Content → panel reply. Status only: never page text, never browser error text. */
export const ShowOnPageResultSchema = z.strictObject({ status: ShowOnPageStatusSchema });
export type ShowOnPageResult = z.infer<typeof ShowOnPageResultSchema>;
