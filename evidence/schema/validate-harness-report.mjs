#!/usr/bin/env node
/**
 * Validator for evidence/schema/harness-report.schema.json (F21). No dependencies: it implements
 * exactly the JSON Schema (2020-12) keywords that schema uses — and `unsupportedKeywords` reports
 * any other keyword, so the schema cannot silently outgrow this checker (the unit test asserts none).
 *
 * Usage: node evidence/schema/validate-harness-report.mjs <report.json> [...]
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const SUPPORTED = new Set(['$schema', '$id', 'title', 'description', 'type', 'additionalProperties', 'required', 'properties', 'const', 'enum', 'minLength', 'maxLength', 'pattern', 'minimum', 'maximum', 'items', 'maxItems']);

/** Keywords used anywhere in `schema` that this checker does not implement. */
export function unsupportedKeywords(schema, path = '$') {
  const out = [];
  for (const [k, v] of Object.entries(schema)) {
    if (!SUPPORTED.has(k)) out.push(`${path}.${k}`);
    if (k === 'properties') for (const [p, s] of Object.entries(v)) out.push(...unsupportedKeywords(s, `${path}.properties.${p}`));
    if (k === 'items') out.push(...unsupportedKeywords(v, `${path}.items`));
  }
  return out;
}

const typeOf = (v) => (v === null ? 'null' : Array.isArray(v) ? 'array' : Number.isInteger(v) ? 'integer' : typeof v);
const typeOk = (t, v) => { const a = typeOf(v); return t === a || (t === 'number' && (a === 'integer' || a === 'number')); };

/** Returns a list of "path: problem" strings; empty = valid. */
export function validate(schema, value, path = '$') {
  const errs = [];
  if ('const' in schema && JSON.stringify(value) !== JSON.stringify(schema.const)) errs.push(`${path}: must be ${JSON.stringify(schema.const)}`);
  if (schema.enum && !schema.enum.some((e) => JSON.stringify(e) === JSON.stringify(value))) errs.push(`${path}: must be one of ${schema.enum.join(', ')}`);
  if (schema.type) {
    const types = Array.isArray(schema.type) ? schema.type : [schema.type];
    if (!types.some((t) => typeOk(t, value))) { errs.push(`${path}: must be ${types.join(' or ')}`); return errs; }
  }
  if (typeof value === 'string') {
    if (schema.minLength !== undefined && [...value].length < schema.minLength) errs.push(`${path}: shorter than ${schema.minLength}`);
    if (schema.maxLength !== undefined && [...value].length > schema.maxLength) errs.push(`${path}: longer than ${schema.maxLength}`);
    if (schema.pattern !== undefined && !new RegExp(schema.pattern, 'u').test(value)) errs.push(`${path}: does not match ${schema.pattern}`);
  }
  if (typeof value === 'number') {
    if (schema.minimum !== undefined && value < schema.minimum) errs.push(`${path}: below ${schema.minimum}`);
    if (schema.maximum !== undefined && value > schema.maximum) errs.push(`${path}: above ${schema.maximum}`);
  }
  if (Array.isArray(value)) {
    if (schema.maxItems !== undefined && value.length > schema.maxItems) errs.push(`${path}: more than ${schema.maxItems} items`);
    if (schema.items) value.forEach((x, i) => errs.push(...validate(schema.items, x, `${path}[${i}]`)));
  }
  if (typeOf(value) === 'object') {
    for (const r of schema.required ?? []) if (!Object.prototype.hasOwnProperty.call(value, r)) errs.push(`${path}.${r}: required`);
    const props = schema.properties ?? {};
    for (const [k, v] of Object.entries(value)) {
      // Own properties only: a name such as toString, constructor, __proto__, hasOwnProperty or valueOf
      // must not reach Object.prototype and slip past additionalProperties:false (nested objects too).
      if (Object.hasOwn(props, k)) errs.push(...validate(props[k], v, `${path}.${k}`));
      else if (schema.additionalProperties === false) errs.push(`${path}.${k}: not allowed`);
    }
  }
  return errs;
}

/**
 * Strict SemVer 2.0.0 MAJOR.MINOR.PATCH with an optional pre-release (no build metadata): no leading
 * zeros in numeric parts or numeric pre-release identifiers, no empty identifiers.
 */
const PRE_ID = '(?:0|[1-9]\\d*|\\d*[A-Za-z-][0-9A-Za-z-]*)';
export const SEMVER = new RegExp(`^(0|[1-9]\\d*)\\.(0|[1-9]\\d*)\\.(0|[1-9]\\d*)(?:-${PRE_ID}(?:\\.${PRE_ID})*)?$`);
/** 0.0.0, with or without a pre-release, is a placeholder, never a released SDK. */
const PLACEHOLDER_VERSION = /^0\.0\.0(?:-|$)/;
const REAL = new Set(['G0b-nano-local', 'G0c-cloud-policy']);
/** A model id naming a fake/mock/stub/dummy anywhere, and notes that describe a fake, never pass as real. */
const FAKE_MODEL = /(fake|mock|stub|dummy)/i;
const FAKE_NOTES = /fake adapter|not real inference/;
/** Lower case; hyphens and underscores become spaces; whitespace runs collapse to one space. */
export const normaliseNotes = (s) => s.toLowerCase().replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').trim();
/** The source a passing real run must report (copied from the SDK outcome). */
const EXPECTED_SOURCE = { 'G0b-nano-local': 'on_device', 'G0c-cloud-policy': 'in_cloud' };

/**
 * Cross-field rules the schema cannot state with the keywords above. They stop a relabelled fake,
 * or a run whose source was not proven, from passing as a real G0b/G0c result. This is a CONSISTENCY
 * check, not authentication: a report that passes is not proof of a real run. Real runs are produced
 * by the owner on their own hardware/account, with their evidence recorded alongside the report.
 */
export function semanticIssues(r) {
  const out = [];
  const sdk = r.sdk && typeof r.sdk === 'object' ? r.sdk : {};
  const browser = r.browser && typeof r.browser === 'object' ? r.browser : null;
  if (r.harness === 'ci-fake-adapter' && r.inferenceSource !== 'fake_adapter') out.push('ci-fake-adapter runs must report inferenceSource fake_adapter');
  if (r.harness === 'ci-fake-adapter' && sdk.name !== 'none') out.push('ci-fake-adapter runs must report sdk.name none (no real SDK ran)');
  if (r.inferenceSource === 'fake_adapter' && r.harness !== 'ci-fake-adapter') out.push('a fake adapter result cannot be a G0b/G0c report');
  if (REAL.has(r.harness)) {
    if (sdk.name !== 'firebase' || typeof sdk.version !== 'string' || !SEMVER.test(sdk.version)) out.push('G0b/G0c reports need sdk.name firebase with a real semver version');
    if (typeof r.modelId === 'string' && FAKE_MODEL.test(r.modelId)) out.push('G0b/G0c reports cannot name a fake model');
    if (typeof sdk.version === 'string' && PLACEHOLDER_VERSION.test(sdk.version)) out.push('G0b/G0c reports cannot name SDK version 0.0.0 (placeholder, not a real SDK release)');
    if (typeof r.notes === 'string' && FAKE_NOTES.test(normaliseNotes(r.notes))) out.push('G0b/G0c reports cannot say they are a fake adapter or not real inference');
    const expected = EXPECTED_SOURCE[r.harness];
    if (r.outcome === 'ok' && r.inferenceSource !== expected) out.push(`an ok ${r.harness} run must report inferenceSource ${expected}; otherwise record it as failed or unavailable with a failureReason`);
  }
  if (r.harness === 'G0b-nano-local') {
    if (!browser || (browser.name !== 'chrome' && browser.name !== 'chromium')) out.push('G0b reports need browser.name chrome or chromium');
    // Only an ok run is a pass. A failed run that records the cloud fallback (with a failureReason) is
    // exactly the honest record the private lane needs, so it is accepted.
    if (r.outcome === 'ok' && r.inferenceSource === 'in_cloud') out.push('G0b must never report in_cloud (private lane); record it as a failure, not a pass');
  }
  if (r.outcome === 'ok' && r.failureReason) out.push('ok outcome with a failureReason');
  if (r.outcome !== 'ok' && !r.failureReason) out.push('failed/unavailable outcome needs a failureReason');
  if (typeof r.timestamp === 'string') {
    const d = new Date(r.timestamp);
    if (Number.isNaN(d.getTime()) || d.toISOString().replace(/\.000Z$/, 'Z') !== r.timestamp) out.push('timestamp is not a real UTC instant (it must round-trip)');
  }
  return out;
}

export const SCHEMA = JSON.parse(readFileSync(new URL('./harness-report.schema.json', import.meta.url), 'utf8'));
export function checkReport(value) { return [...validate(SCHEMA, value), ...(typeof value === 'object' && value ? semanticIssues(value) : [])]; }

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  let bad = 0;
  for (const f of process.argv.slice(2)) {
    const issues = checkReport(JSON.parse(readFileSync(f, 'utf8')));
    console.log(issues.length ? `FAIL ${f}\n  - ${issues.join('\n  - ')}` : `OK ${f}`);
    if (issues.length) bad++;
  }
  process.exit(bad ? 1 : 0);
}
