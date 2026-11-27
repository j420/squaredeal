/**
 * Whole-pack verification shared by the builder and the importer: every quote is re-located in
 * the pack's own source documents, every value re-derived, ids recomputed, scope sanity-checked.
 * A pack is accepted only if EVERY item passes (no partial import).
 */
import { normalizeText, validToReached, type ClauseFact, type Instant, type PolicyPack } from '@sd/domain';
import { CloudClauseFactSchema, CloudScenarioCandidateSchema, MAX_CLAUSE_FACTS, MAX_SCENARIO_CANDIDATES } from './cloud-output.js';
import { FORBIDDEN_PROSE, locateQuote } from './derive.js';
import { sha256Hex } from './jcs.js';
import { canonicalVariables, candidateId, candidateKey, deriveClauseFact, deriveScenarioCandidate, publicEvidenceId } from './validate.js';

/** Packs must state an expiry, at most this long after observation (forces periodic re-review). */
export const MAX_PACK_VALIDITY_DAYS = 366;

export type PackIssue = string; // machine reason, e.g. "clauseFacts[2]:quote_not_found"

export async function verifyPackContent(pack: PolicyPack, now: Instant): Promise<PackIssue[]> {
  const issues: PackIssue[] = [];
  const docs = new Map<string, string>(); // evidenceId → text
  for (const [i, d] of pack.sourceDocs.entries()) {
    const ev = publicEvidenceId(d.docId);
    if (!ev) { issues.push(`sourceDocs[${i}]:evidence_id_invalid`); continue; }
    if (docs.has(ev)) issues.push(`sourceDocs[${i}]:duplicate`);
    if (`sha256:${await sha256Hex(d.text)}` !== d.textDigest) issues.push(`sourceDocs[${i}]:text_digest_mismatch`);
    docs.set(ev, d.text);
  }
  const locate = (where: string, ref: { evidenceId: string; quote: string; start?: number | undefined; end?: number | undefined }): string | null => {
    const text = docs.get(ref.evidenceId);
    if (text === undefined) { issues.push(`${where}:unknown_evidence_id`); return null; }
    const loc = locateQuote(text, ref.quote);
    if (!loc.ok) { issues.push(`${where}:${loc.reason}`); return null; }
    if (ref.quote !== loc.loc.quote || ref.start !== loc.loc.start || ref.end !== loc.loc.end) { issues.push(`${where}:offset_mismatch`); return null; }
    return loc.loc.quote;
  };

  if (pack.clauseFacts.length > MAX_CLAUSE_FACTS) issues.push('clauseFacts:over_max_count');
  const byKey = new Map<string, Set<string>>();
  for (const [i, f] of pack.clauseFacts.entries()) {
    const q = locate(`clauseFacts[${i}]`, f.ref);
    if (q === null) continue;
    const asCloud = CloudClauseFactSchema.safeParse({ key: f.key, value: f.value, quote: q });
    if (!asCloud.success) { issues.push(`clauseFacts[${i}]:schema`); continue; }
    for (const r of deriveClauseFact(asCloud.data.key, asCloud.data.value, q)) issues.push(`clauseFacts[${i}]:${r}`);
    const s = byKey.get(f.key) ?? new Set<string>();
    if (s.has(String(f.value))) issues.push(`clauseFacts[${i}]:duplicate`);
    s.add(String(f.value));
    byKey.set(f.key, s);
  }
  for (const [k, s] of byKey) if (s.size > 1) issues.push(`clauseFacts:${k}:conflicting_values`);

  if (pack.scenarioCandidates.length > MAX_SCENARIO_CANDIDATES) issues.push('scenarioCandidates:over_max_count');
  const keys = new Set<string>();
  for (const [i, c] of pack.scenarioCandidates.entries()) {
    const quotes: string[] = [];
    for (const [j, r] of c.evidenceRefs.entries()) { const q = locate(`scenarioCandidates[${i}].evidenceRefs[${j}]`, r); if (q !== null) quotes.push(q); }
    if (quotes.length !== c.evidenceRefs.length) continue;
    const asCloud = CloudScenarioCandidateSchema.safeParse({ template: c.template, variables: c.variables, evidenceQuotes: quotes, rationale: c.rationale });
    if (!asCloud.success) { issues.push(`scenarioCandidates[${i}]:schema`); continue; }
    for (const r of deriveScenarioCandidate(asCloud.data, quotes, pack.clauseFacts as ClauseFact[])) issues.push(`scenarioCandidates[${i}]:${r}`);
    if (candidateKey({ template: c.template, variables: canonicalVariables(c.variables) }) !== candidateKey(c)) issues.push(`scenarioCandidates[${i}]:non_canonical_number`);
    if (c.id !== candidateId(c)) issues.push(`scenarioCandidates[${i}]:id_mismatch`);
    const key = candidateKey(c);
    if (keys.has(key)) issues.push(`scenarioCandidates[${i}]:duplicate`);
    keys.add(key);
  }

  // Scope sanity.
  const s = pack.scope;
  if (s.language !== 'en') issues.push('scope:unsupported_language');
  if (s.observedAt > now) issues.push('scope:observed_in_future');
  if (s.validFrom !== undefined && s.validTo !== undefined && s.validFrom > s.validTo) issues.push('scope:inverted_validity');
  if (s.validTo === undefined) issues.push('scope:validTo_required');
  else {
    if (validToReached(s.validTo, now)) issues.push('scope:stale'); // shared exclusive validTo rule (domain)
    const days = (Date.parse(s.validTo) - Date.parse(s.observedAt)) / 86_400_000;
    if (!(days <= MAX_PACK_VALIDITY_DAYS)) issues.push('scope:validity_too_long');
  }
  // A pack never carries a time-zone fact: zones are evidenced on the private offer, not imported.
  if (s.zone !== undefined) issues.push('scope:zone_not_supported');
  if (s.validFrom !== undefined && s.validFrom > now) issues.push('scope:not_yet_valid');
  const cw = pack.createdWith;
  if ((cw.provider === 'developer-authored' ? cw.authoredAt : cw.generatedAt) > now) issues.push('createdWith:generated_in_future');
  // A developer-authored pack never claims to be cloud (C1/C2) output: no runtime-model fields
  // (schema), no cloud ambiguity notes, no cloud-provider claim in its own words. Naming the tools
  // used to write it (including AI coding assistants) is honest disclosure and is allowed.
  if (cw.provider === 'developer-authored') {
    if (pack.assumptions.some((a) => /^Cloud flagged /.test(a))) issues.push('createdWith:developer_authored_claims_cloud_output');
    for (const [k, v] of [['author', cw.author], ['tooling', cw.tooling]] as const) {
      if (FORBIDDEN_PROSE.test(v)) issues.push(`createdWith.${k}:prose_forbidden_content`);
      if (/firebase[\s-]*ai[\s-]*logic|\bC[12]\b|square deal('s)? (runtime|cloud|on-device)/i.test(v)) issues.push('createdWith:developer_authored_claims_cloud_output');
    }
  }
  const region = pack.clauseFacts.find((f) => f.key === 'scope.region');
  if (region && s.region !== region.value) issues.push(s.region === undefined ? 'scope:region_missing' : 'scope:region_mismatch');
  // Free-text fields: no assurance words, URLs, markup or code (ADR-007).
  const prose: [string, string][] = [
    ...pack.assumptions.map((a, i): [string, string] => [`assumptions[${i}]`, a]),
    ...pack.unsupported.map((u, i): [string, string] => [`unsupported[${i}]`, u]),
    ...pack.sourceDocs.flatMap((d, i): [string, string][] => [[`sourceDocs[${i}].title`, d.title], [`sourceDocs[${i}].rightsNote`, d.rightsNote]]),
    ...pack.scenarioCandidates.map((c, i): [string, string] => [`scenarioCandidates[${i}].rationale`, c.rationale]),
  ];
  for (const [where, text] of prose) if (FORBIDDEN_PROSE.test(text)) issues.push(`${where}:prose_forbidden_content`);
  // The pack id is shown verbatim in the panel: it may not carry review, approval or assurance claims.
  if (FORBIDDEN_PROSE.test(pack.packId) || /review|approv|verif|certif|guarant|official|endors|trusted|safe/i.test(pack.packId)) issues.push('packId:claims_status');
  for (const a of pack.assumptions) if (normalizeText(a) !== a) issues.push('assumptions:not_normalized');
  return issues;
}
