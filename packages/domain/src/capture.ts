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
  /** SHA-256 over the canonical JSON of snippets+controls: the semantic revision (F19). */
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
  }),
});
export type CaptureResult = z.infer<typeof CaptureResultSchema>;

/** Content script → panel when a relevant DOM mutation changes the semantic revision (F19). */
export const RevisionChangedSchema = z.strictObject({
  type: z.literal('sd.revisionChanged'),
  revision: z.string().regex(/^sha256:[0-9a-f]{64}$/),
});
export type RevisionChanged = z.infer<typeof RevisionChangedSchema>;
