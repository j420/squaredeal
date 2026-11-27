/**
 * F08 Evidence Hunter (H, user-guided scope) — pure panel logic. No DOM, no network, no AI.
 *
 *  - huntTarget: the engine's top open question when it concerns cancellation, access or renewal.
 *  - observedPlaces: policy-like links/sections ALREADY captured on the checkout (text + pathname
 *    only). They are shown as plain text; nothing is opened or fetched, by Square Deal or a model.
 *  - judgeSelection: deterministic scope of the user's selected text (merchant, named plan, named
 *    region, foreign currency, "archived/old version" wording, language) compared with the checkout
 *    via domain `scopeApplies`. Only 'applies' may be combined with the checkout; a clause about
 *    another plan/region, or of unknown applicability, never overrides it (REVIEW §7 F08).
 *  - combineCapture: checkout capture + applied selections → one capture for the SAME rules
 *    extractor and compiler; disagreement with the checkout therefore compiles to a conflict
 *    (UNRESOLVED), never a silent preference.
 */
import {
  CaptureResultSchema, MAX_SNIPPETS, normalizeText, scopeApplies,
  type CaptureResult, type Evidence, type Offer, type SelectionResult, type SourceKind, type SourceScope,
} from '@sd/domain';
import type { EngineDecision } from '@sd/engine';

/** Fields the hunter helps with: cancellation/access terms and renewal. */
export function isHuntField(field: string): boolean {
  return field.startsWith('cancellation.') || /^option:[^.]+\.recurring$/.test(field);
}

export type HuntTarget = { field: string; top: boolean };

/** The top clarification (verify, then exit plan) when it is a hunt field; else the first hunt field. */
export function huntTarget(verify: EngineDecision | null, plan: EngineDecision | null): HuntTarget | null {
  const top = verify?.nextQuestion?.field ?? plan?.nextQuestion?.field ?? null;
  if (top !== null && isHuntField(top)) return { field: top, top: true };
  for (const c of [...(verify?.clarifications ?? []), ...(plan?.clarifications ?? [])]) if (isHuntField(c.field)) return { field: c.field, top: false };
  return null;
}

const PLACE_RE = /\b(terms|conditions|polic(?:y|ies)|cancel\w*|refunds?|help|faq|frequently asked|subscription|billing|renew\w*)\b/i;

/**
 * Policy-like places the checkout capture already shows: policy links (their visible text and
 * pathname, as captured) and headings/buttons that name terms or help. Plain text, ≤6, deduped.
 */
export function observedPlaces(capture: CaptureResult): string[] {
  const out: string[] = [];
  for (const s of capture.snippets) {
    if (s.visibility !== 'visible') continue;
    const ok = s.role === 'policy_link' || ((s.role === 'heading' || s.role === 'button_label') && PLACE_RE.test(s.text) && s.text.length <= 120);
    if (!ok) continue;
    const t = normalizeText(s.text).slice(0, 160);
    if (t && !out.includes(t)) out.push(t);
    if (out.length >= 6) break;
  }
  return out;
}

// ── scope of a selection ──────────────────────────────────────────────────────────────────────
//
// Fail closed (independent review #1): a selection is combined with the checkout ONLY when it is
// positively in scope — same site, same language, and nothing in the text, its heading or the
// visible text just before it names another plan, a region/residency, a date or version, another
// currency, or uses characters outside the Latin script (confusable look-alikes). Anything the
// rules below cannot positively clear is 'unknown' and is NOT used.

/** Words that name a plan-like product variant. Any occurrence must be attached to the checkout's own plan label. */
const PLAN_WORD = /\b(plans?|tiers?|memberships?|subscriptions?|packages?|bundles?|editions?)\b/gi;
/** A plan word right after one of these is generic ("your plan", "per plan"), not a plan name. */
const DETERMINERS = new Set(['the', 'this', 'that', 'these', 'those', 'your', 'our', 'any', 'each', 'every', 'a', 'an', 'my', 'all', 'its', 'their', 'no', 'per', 'of', 'on', 'for', 'to', 'with', 'in', 'from', 'by', 'at', 'and', 'or']);
/** Adjectives allowed between a determiner and a plan word ("your current plan"). */
const GENERIC_ADJ = new Set(['current', 'same', 'selected', 'chosen', 'paid', 'whole', 'entire', 'existing', 'active']);
const SELF = '\uE000SELF\uE000';

const COUNTRIES = [
  'united kingdom', 'great britain', 'britain', 'england', 'scotland', 'wales', 'northern ireland', 'ireland', 'united states', 'america',
  'canada', 'mexico', 'brazil', 'argentina', 'chile', 'colombia', 'peru', 'australia', 'new zealand', 'india', 'pakistan', 'bangladesh',
  'sri lanka', 'china', 'hong kong', 'taiwan', 'japan', 'korea', 'singapore', 'malaysia', 'indonesia', 'philippines', 'thailand', 'vietnam',
  'germany', 'france', 'spain', 'portugal', 'italy', 'netherlands', 'belgium', 'luxembourg', 'switzerland', 'austria', 'sweden', 'norway',
  'denmark', 'finland', 'iceland', 'poland', 'czech', 'slovakia', 'hungary', 'romania', 'bulgaria', 'greece', 'turkey', 'russia', 'ukraine',
  'israel', 'egypt', 'south africa', 'nigeria', 'kenya', 'morocco', 'saudi arabia', 'united arab emirates', 'qatar', 'europe', 'european union',
  'asia', 'africa', 'latin america', 'north america', 'south america', 'oceania', 'middle east', 'scandinavia', 'quebec', 'ontario',
  'british columbia', 'alberta', 'puerto rico', 'guam',
];
const US_STATES = [
  'alabama', 'alaska', 'arizona', 'arkansas', 'california', 'colorado', 'connecticut', 'delaware', 'florida', 'georgia', 'hawaii', 'idaho',
  'illinois', 'indiana', 'iowa', 'kansas', 'kentucky', 'louisiana', 'maine', 'maryland', 'massachusetts', 'michigan', 'minnesota',
  'mississippi', 'missouri', 'montana', 'nebraska', 'nevada', 'new hampshire', 'new jersey', 'new mexico', 'new york', 'north carolina',
  'north dakota', 'ohio', 'oklahoma', 'oregon', 'pennsylvania', 'rhode island', 'south carolina', 'south dakota', 'tennessee', 'texas', 'utah',
  'vermont', 'virginia', 'washington', 'west virginia', 'wisconsin', 'wyoming', 'district of columbia',
];
const PLACE_NAMES = new RegExp(`\\b(?:${[...COUNTRIES, ...US_STATES].map((n) => n.replace(/ /g, '\\s+')).join('|')})(?:n|ns|an|ans|ian|ians|ese|ish)?\\b`, 'i');
/** Residency / jurisdiction wording, whatever place it names. */
const RESIDENCY = /\b(?:residents?|resident in|citizens?|nationals?|customers? (?:in|from|based|located|outside)|users? (?:in|from|outside)|members? (?:in|from|outside)|living in|based in|located in|outside (?:of )?(?:the )?[a-z]|countr(?:y|ies)|jurisdictions?|territor(?:y|ies)|provinces?|states? of|state law|regions?|regional|local law|domestic|international|overseas|worldwide)\b/i;
/** Abbreviations: case-sensitive capitals, or dotted forms in any case ("u.s."). "us" the pronoun is not matched. */
const REGION_ABBR_CAPS = /\b(?:UK|GB|US|USA|EU|EEA|UAE|NZ|AU|EMEA|APAC|LATAM)\b/;
const REGION_ABBR_DOTTED = /(?:^|[^A-Za-z])(?:u\.s\.(?:a\.)?|u\.k\.|e\.u\.)/i;

const MONTH = '(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
/** Any explicit year, calendar date or numeric date: the text is dated, so it may not be current. */
const DATED = new RegExp(`\\b(?:19|20)\\d{2}\\b|\\b\\d{1,2}(?:st|nd|rd|th)?\\s+${MONTH}\\b|\\b${MONTH}\\.?\\s+\\d{1,2}(?:st|nd|rd|th)?\\b|\\b\\d{1,2}[/.-]\\d{1,2}[/.-]\\d{2,4}\\b`, 'i');
/** Version / validity wording. */
const OUTDATED = /\b(?:previous|prior|old|older|archived?|former(?:ly)?|superseded|outdated|expired?|legacy|deprecated|discontinued|obsolete|historic(?:al)?|replaced|replacement|no longer|valid (?:through|thru|until|till|to)|effective (?:until|till|through|from)|(?:applied|applies|apply|in effect|in force|was valid|were valid) (?:until|till|through|before|from)|until further notice|version|revision|last updated|updated on|as of)\b/i;
/** Currency tokens. Prefixed dollars (CA$, A$, HK$ …) are other currencies; a bare "$" or "US$" is USD. */
const PREFIXED_DOLLAR = /\b([A-Z]{1,3})\s?\$/g;
const CURRENCY_SYMBOLS: Readonly<Record<string, string>> = { '£': 'GBP', '€': 'EUR', '¥': 'JPY', '₹': 'INR', '₩': 'KRW', '₽': 'RUB', '₺': 'TRY', '₪': 'ILS', '₫': 'VND', '฿': 'THB', '₱': 'PHP', '₦': 'NGN', '₴': 'UAH', '₣': 'CHF', '₡': 'CRC', '₲': 'PYG', '₵': 'GHS', '¢': '¢' };
const ISO_CURRENCY = /\b(USD|EUR|GBP|JPY|INR|CAD|AUD|NZD|CHF|CNY|RMB|HKD|SGD|SEK|NOK|DKK|PLN|CZK|HUF|BRL|MXN|ZAR|KRW|TRY|RUB|AED|SAR|ILS|THB|PHP|IDR|MYR|VND|NGN|EGP|ARS|CLP|COP|PEN|TWD)\b/;
/** Unambiguous currency words only ("real", "won", "rand" are ordinary English words). */
const CURRENCY_WORDS = /\b(?:pounds? sterling|sterling|euros?|yen|rupees?|pesos?|reais|brazilian real|francs?|kron(?:a|or|er|e)|zlot(?:y|ys)|south african rand|korean won|lira|shekels?|dirhams?|riyals?|yuan|renminbi|baht|ringgit|rupiah|vietnamese dong|naira)\b/i;

export type ScopeFinding =
  | { kind: 'different_merchant'; selected: string; checkout: string }
  | { kind: 'other_plan'; name: string; checkoutPlan: string }
  | { kind: 'several_plans'; names: string[] }
  | { kind: 'region'; phrase: string }
  | { kind: 'foreign_currency'; token: string }
  | { kind: 'dated'; phrase: string }
  | { kind: 'outdated'; phrase: string }
  | { kind: 'unusual_characters' }
  | { kind: 'audience'; word: string }
  | { kind: 'qualifier'; phrase: string }
  | { kind: 'version_marker'; phrase: string }
  | { kind: 'unrecognised'; words: string[] }
  | { kind: 'context_cut' }
  | { kind: 'cadence'; phrase: string; checkout: string | null }
  | { kind: 'unreadable_media' }
  | { kind: 'hidden_text' }
  | { kind: 'language' };

export type SelectionJudgement = {
  scope: SourceScope;
  applicability: 'applies' | 'does_not_apply' | 'unknown';
  /** Every reason the text is not combined (empty iff applies). */
  findings: ScopeFinding[];
  /** True when the text names exactly the checkout's selected plan (and nothing else). */
  namesCheckoutPlan: boolean;
};

export const hostOf = (sanitizedUrl: string): string => {
  try { return new URL(sanitizedUrl).host.slice(0, 120) || 'unknown-merchant'; } catch { return 'unknown-merchant'; }
};
export const originOfUrl = (sanitizedUrl: string): string => {
  try { const o = new URL(sanitizedUrl).origin; return o === 'null' ? '' : o; } catch { return ''; }
};

// ── allowlist (re-review R1): only these words may remain once the checkout's own plan label is removed ──
/** Function words. */
const FUNCTION_WORDS = new Set(`a an the this that these those it its is are was were be been being am do does did done can could may might must shall
should will would not no nor or and but if then than so as at by for from in into of on onto off out over per to up upon via with within without
before after during until till while when whenever where which who what how any each every all both either neither some such only also just even
still yet again once there here you your yours we our ours us they their them i me my one other another same own more most less least very too
much many few s t don doesn isn aren won can't don't doesn't isn't let lets`.split(/\s+/));
/** Term vocabulary of cancellation / renewal / access / processing / charge clauses and help-page headings. */
const TERM_WORDS = new Set(`cancel cancels cancelled canceled cancelling canceling cancellation cancellations request requests requested requesting receive receives
received receipt submit submits submitted submitting send sends sent make makes made take takes taking took taken effect effects effective
effectively time times timing immediately immediate instantly instant right away process processes processed processing complete completes
completed completion completing finish finishes finished end ends ended ending period periods billing bill billed bills cycle cycles current
currently pay pays paying payment payments charge charges charged charging fee fees cost costs price prices refund refunds refunded
refundable non prorated pro rata unused remaining remainder access accessible keep keeps kept continue continues continued continuing stop
stops stopped lose loses lost renew renews renewed renewal renewals renewing automatic automatically auto recurring recur recurs
subscription subscriptions membership memberships plan plans trial trials day days hour hours week weeks month months year years minute
minutes working calendar business help centre center faq faqs frequently asked question questions answer answers terms term conditions
condition policy policies note notes page pages site online settings manage cancelation date dates deadline deadlines notice notify notified
written writing confirm confirms confirmation confirmed confirming start starts started begin begins beginning following followed next first
then later earlier soon possible reasonable least up long short utc gmt zone zones apply applies applied rules rule information details
detail service services yes ok via email link button order orders purchase purchases purchased buy bought checkout total totals amount
amounts due today tomorrow`.split(/\s+/));
/** Audience / group nouns: text addressed to a group is limited to it (re-review R1). */
const AUDIENCE = /\b(?:members?|subscribers?|customers?|clients?|users?|students?|famil(?:y|ies)|residents?|citizens?|accounts?|teams?|business(?:es)?|enterprises?|companies|company|organi[sz]ations?|employees?|staff|seniors?|veterans?|teachers?|educators?|nonprofits?|charities|charity|partners?|resellers?|affiliates?|individuals?|households?|kids?|children|adults?|minors?|guests?|groups?|couples?|premium|plus|basic|standard|gold|silver|platinum|vip|family|student)\b/i;
/** "plan/tier/version for|in|at X" qualifiers. */
const QUALIFIER = /\b(?:plans?|tiers?|versions?|memberships?|subscriptions?|editions?)\s+(?:for|in|at|from|with)\s+(?!the\b|your\b|our\b|a\b|an\b|this\b|any\b|all\b)[a-z]/i;
/** Version / time markers. */
const VERSION_MARK = new RegExp(`\\bv\\d|\\bversion\\b|\\b(?:last|previous|prior|next|this) (?:year|quarter|season)\\b|\\bq[1-4]\\b|['’]\\d{2}\\b|\\b(?:january|february|march|april|june|july|august|september|october|november|december|jan|feb|apr|jun|jul|aug|sept?|oct|nov|dec)\\b|\\bm[aä]rz\\b|\\bstand\\s*:|\\bas (?:of|at)\\b|\\b\\d{4}-\\d{2}-\\d{2}\\b`, 'i');
/** Region abbreviations, any case or spacing ("U. S.", "uk"). */
const REGION_ABBR_ANY = /(?:^|[^a-z])(?:u\s*\.\s*s\s*\.?(?:\s*a\b)?|u\s*\.\s*k\b|u\s+s\b|uk|gb|usa|eu|eea|uae|nz|emea|apac|latam|nyc|benelux|nordics?|dach)(?![a-z])/i;

/**
 * Billing cadence (re-review B1(d)): "each/every/per/a month", "monthly", "/yr" … name a billing
 * period. Allowed only when it is the checkout's own billing period; any other cadence (or one the
 * checkout has no period for) means the text may be about another plan.
 */
const CADENCE = /\b(?:(?:each|every|per|a|an|one)\s+(day|week|month|year)|(daily|weekly|bi-?weekly|fortnightly|monthly|quarterly|yearly|annual(?:ly)?|per annum))\b|\/\s?(mo|month|yr|year|wk|week)\b/gi;
function cadenceUnit(m: RegExpMatchArray): string {
  const w = (m[1] ?? m[2] ?? m[3] ?? '').toLowerCase();
  if (/^(day|daily)$/.test(w)) return 'day';
  if (/^(week|weekly|wk)$/.test(w)) return 'week';
  if (/^(month|monthly|mo)$/.test(w)) return 'month';
  if (/^(year|yearly|annual|annually|per annum|yr)$/.test(w)) return 'year';
  return 'other'; // bi-weekly, fortnightly, quarterly
}
/** The checkout's own billing period for the selected option, as a cadence unit (null = none evidenced). */
function checkoutCadence(offer: Offer): string | null {
  const o = offer.options.find((x) => x.id === offer.selectedOptionId);
  const r = o?.recurring;
  if (!r || (r.kind !== 'observed' && r.kind !== 'derived')) return null;
  const p = r.value.period;
  if (p.unit === 'calendar_year' && p.n === 1) return 'year';
  if (p.unit === 'calendar_month' && p.n === 1) return 'month';
  if (p.unit === 'calendar_day' && p.n === 7) return 'week';
  if (p.unit === 'calendar_day' && p.n === 1) return 'day';
  return null;
}

/** Words left after removing labels, function words, term vocabulary and numbers/amounts. */
function unrecognisedWords(work: string): string[] {
  const out: string[] = [];
  for (const raw of work.replace(/\uE000(?:SELF|OTHER)\uE000/g, ' ').split(/[^A-Za-z0-9'’]+/)) {
    const w = raw.replace(/['’]s$/i, '').replace(/['’]/g, '').toLowerCase();
    if (!w || /^\d+$/.test(w) || FUNCTION_WORDS.has(w) || TERM_WORDS.has(w)) continue;
    if (!out.includes(raw)) out.push(raw);
  }
  return out;
}

const esc = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const short = (s: string): string => normalizeText(s).slice(0, 60);

/** Any letter outside the Latin script (Cyrillic/Greek look-alikes, mixed-script words) cannot be cleared. */
function unusualCharacters(s: string): boolean {
  const folded = s.normalize('NFKC');
  const letters = (x: string): string => x.replace(/[^\p{L}\p{N}]/gu, '');
  if (letters(folded) !== letters(s.normalize('NFC'))) return true; // compatibility letters (fullwidth, ligatures, math letters)
  const d = s.normalize('NFD');
  if (/\p{M}/u.test(d)) return true; // combining marks (accents, macron below …) — re-review R1
  return /[^A-Za-z0-9]/.test(letters(d)); // any non-ASCII letter (Cyrillic/Greek look-alikes, other scripts)
}

/** Currency tokens in `text` that are not the checkout currency. */
export function foreignCurrencyTokens(text: string, checkoutCurrency: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(PREFIXED_DOLLAR)) {
    const p = (m[1] ?? '').toUpperCase();
    if (!(checkoutCurrency === 'USD' && p === 'US')) out.push(`${p}$`);
  }
  if (checkoutCurrency !== 'USD' && /\$/.test(text)) out.push('$');
  for (const [sym, code] of Object.entries(CURRENCY_SYMBOLS)) if (text.includes(sym) && code !== checkoutCurrency) out.push(sym);
  for (const m of text.matchAll(new RegExp(ISO_CURRENCY.source, 'g'))) if (m[1] !== checkoutCurrency) out.push(m[1] ?? '');
  const w = CURRENCY_WORDS.exec(text);
  if (w) out.push(w[0]);
  if (checkoutCurrency === 'USD') { /* "dollars" alone is ambiguous (CAD/AUD …) */ if (/\b(?:canadian|australian|hong kong|singapore|new zealand) dollars?\b/i.test(text)) out.push('non-US dollars'); }
  return [...new Set(out)];
}

/**
 * Plan names in the text. Option labels are matched case-insensitively, longest first. Every
 * plan-like word ("plan", "tier", "membership" …, any case) must then be attached to the checkout's
 * own plan label or to determiners only; anything else names a plan Square Deal cannot match.
 * "Plan: Family" / "Plan - Family" forms are read after the colon/dash.
 */
function namedPlans(text: string, offer: Offer): { names: Map<string, string>; self: boolean; work: string } {
  const names = new Map<string, string>();
  let work = text;
  let self = false;
  const labels = offer.options.map((o) => ({ id: o.id, label: normalizeText(o.label) }))
    .filter((o) => o.label.length >= 2 && o.label.length <= 60).sort((a, b) => b.label.length - a.label.length);
  for (const o of labels) {
    const re = new RegExp(`(?<![\\p{L}\\p{N}])${esc(o.label)}(?![\\p{L}\\p{N}])`, 'giu');
    if (!re.test(work)) continue;
    if (o.id === offer.selectedOptionId) self = true; else names.set(o.id, o.label);
    work = work.replace(re, ` ${o.id === offer.selectedOptionId ? SELF : '\uE000OTHER\uE000'} `);
  }
  for (const m of work.matchAll(PLAN_WORD)) {
    const at = m.index ?? 0;
    // After a colon/dash: "Plan: Family", "Tier — Gold".
    const after = /^\s*[:\-–—]\s*([^\s.,;:!?]+)/u.exec(work.slice(at + m[0].length));
    const aw = (after?.[1] ?? '').toLowerCase();
    if (after?.[1] && !after[1].includes(SELF) && !DETERMINERS.has(aw) && !FUNCTION_WORDS.has(aw) && !TERM_WORDS.has(aw)) names.set(`named:${aw}`, short(after[1]));
    // Before: the word right before (after at most one generic adjective) must be the checkout's own
    // label or a determiner; any other word names a plan Square Deal cannot match.
    const before = work.slice(Math.max(0, at - 80), at).split(/[\s,]+/).filter(Boolean);
    let i = before.length - 1;
    const clean = (w: string): string => w.toLowerCase().replace(/[^a-z]/g, '');
    if (i >= 0 && GENERIC_ADJ.has(clean(before[i] ?? ''))) i--;
    const wd = i >= 0 ? before[i] ?? '' : '';
    if (wd === '' || wd.includes(SELF) || wd.includes('\uE000OTHER\uE000') || /[.;:!?()"“”]$/.test(wd) || DETERMINERS.has(clean(wd))) continue;
    names.set(`named:${wd.toLowerCase()}`, short(`${wd} ${m[0]}`));
  }
  return { names, self, work };
}

/**
 * Deterministic scope of the selected text + its heading + the visible text just before it,
 * judged against the checkout offer. Default: NOT used unless positively in scope.
 */
export function judgeSelection(sel: SelectionResult, offer: Offer): SelectionJudgement {
  if (!sel.selection) throw new RangeError('no selected text');
  // Parts are joined as separate sentences so a word of one part never attaches to a plan word of the next.
  const context = [...sel.selection.outline, sel.selection.heading ?? '', sel.selection.context ?? '', sel.selection.text, sel.selection.after ?? ''].join('.\n');
  const findings: ScopeFinding[] = [];
  const selected = offer.options.find((o) => o.id === offer.selectedOptionId);
  const checkoutPlan = normalizeText(selected?.label ?? 'the selected plan');
  const checkoutCurrency = selected && (selected.dueNow.kind === 'observed' || selected.dueNow.kind === 'derived') ? selected.dueNow.value.currency : 'USD';

  if (unusualCharacters(context)) findings.push({ kind: 'unusual_characters' });
  const folded = context.normalize('NFKC');
  const { names, self, work: planWork } = namedPlans(folded, offer);
  let planId: string | undefined;
  if (names.size === 1) {
    const [[id, name]] = [...names.entries()] as [[string, string]];
    planId = id.slice(0, 120);
    findings.push(self ? { kind: 'several_plans', names: [checkoutPlan, name] } : { kind: 'other_plan', name, checkoutPlan });
  } else if (names.size > 1) {
    findings.push({ kind: 'several_plans', names: [...(self ? [checkoutPlan] : []), ...names.values()] });
  } else if (self) planId = offer.selectedOptionId;

  const place = PLACE_NAMES.exec(folded) ?? RESIDENCY.exec(folded) ?? REGION_ABBR_CAPS.exec(folded) ?? REGION_ABBR_DOTTED.exec(folded);
  if (place) findings.push({ kind: 'region', phrase: short(place[0]) });
  const fx = foreignCurrencyTokens(folded, checkoutCurrency);
  if (fx.length) findings.push({ kind: 'foreign_currency', token: fx.join(', ') });
  const abbr = REGION_ABBR_ANY.exec(folded);
  if (abbr && !findings.some((f) => f.kind === 'region')) findings.push({ kind: 'region', phrase: short(abbr[0]) });
  const aud = AUDIENCE.exec(planWork.replace(/\uE000(?:SELF|OTHER)\uE000/g, ' '));
  if (aud) findings.push({ kind: 'audience', word: short(aud[0]) });
  const qual = QUALIFIER.exec(planWork);
  if (qual) findings.push({ kind: 'qualifier', phrase: short(qual[0]) });
  const ver = VERSION_MARK.exec(folded);
  if (ver) findings.push({ kind: 'version_marker', phrase: short(ver[0]) });
  if (sel.selection.contextCut) findings.push({ kind: 'context_cut' });
  if (sel.selection.unreadable) findings.push({ kind: 'unreadable_media' });
  // ADR-0010 v3: the source page holds possibly-hidden worded text, so nothing from it is applied as definite.
  if (sel.selection.hiddenOnPage === true) findings.push({ kind: 'hidden_text' });
  // Cadence words must match the checkout's own billing period (B1(d)).
  const own = checkoutCadence(offer);
  let cadenceFree = planWork;
  for (const cm of planWork.matchAll(CADENCE)) {
    const unit = cadenceUnit(cm);
    if (own !== null && unit === own) { cadenceFree = cadenceFree.replace(cm[0], ' '); continue; }
    findings.push({ kind: 'cadence', phrase: short(cm[0]), checkout: own });
    break;
  }
  // Allowlist: once the checkout's own label, function words, term vocabulary and numbers are removed,
  // nothing may remain that could name an audience, variant, place or version.
  const rest = unrecognisedWords(cadenceFree);
  if (rest.length) findings.push({ kind: 'unrecognised', words: rest.slice(0, 5) });
  const dated = DATED.exec(folded);
  if (dated) findings.push({ kind: 'dated', phrase: short(dated[0]) });
  const old = OUTDATED.exec(folded);
  if (old) findings.push({ kind: 'outdated', phrase: short(old[0]) });

  const scope: SourceScope = {
    merchantKey: hostOf(sel.sanitizedUrl), observedAt: sel.capturedAt, language: sel.language,
    ...(planId !== undefined ? { planId } : {}),
    ...(findings.some((f) => f.kind === 'region') ? { region: 'named' } : {}),
  };
  const target: SourceScope = { merchantKey: offer.scope.merchantKey, planId: offer.selectedOptionId, observedAt: offer.scope.observedAt, language: offer.scope.language };
  let applicability = scopeApplies(scope, target);
  if (scope.merchantKey !== target.merchantKey) findings.unshift({ kind: 'different_merchant', selected: scope.merchantKey, checkout: target.merchantKey });
  if (scope.language !== target.language) findings.push({ kind: 'language' });
  // Anything scopeApplies cannot express also blocks: default to NOT used.
  if (applicability === 'applies' && findings.length > 0) applicability = 'unknown';
  return { scope, applicability, findings, namesCheckoutPlan: self && names.size === 0 };
}

/** Plain, neutral reasons for not using the text. */
export function findingText(f: ScopeFinding): string {
  switch (f.kind) {
    case 'different_merchant': return `It is from a different website (${f.selected}) than the checkout (${f.checkout}).`;
    case 'other_plan': return `It is about “${f.name}”, but the checkout you checked is for ${f.checkoutPlan}.`;
    case 'several_plans': return `It mentions more than one plan (${f.names.join(', ')}), so it is not clear which one it applies to.`;
    case 'region': return `It is limited to a place or group of customers (“${f.phrase}”); the checkout doesn’t say it is for them.`;
    case 'foreign_currency': return `It mentions another currency (${f.token}) than the checkout’s.`;
    case 'dated': return `It mentions a date (“${f.phrase}”), so it may be an older or later version of the terms.`;
    case 'outdated': return `It has version or validity wording (“${f.phrase}”), so it may not be the current terms.`;
    case 'unusual_characters': return 'It contains characters from another alphabet or look-alike letters, so its wording can’t be checked reliably.';
    case 'audience': return `It is addressed to a group of customers or a kind of account (“${f.word}”); the checkout doesn’t say you are in it.`;
    case 'qualifier': return `It is limited to a variant (“${f.phrase}”), so it may not be the plan you are checking.`;
    case 'version_marker': return `It has a version or time marker (“${f.phrase}”), so it may not be the current terms.`;
    case 'unrecognised': return `It contains words Square Deal can’t rule out as limiting who or what it applies to (${f.words.map((w) => `“${w}”`).join(', ')}).`;
    case 'context_cut': return 'The text around it on the page is too long to check for a plan or region it might be limited to.';
    case 'cadence': return f.checkout
      ? `It mentions a billing period (“${f.phrase}”) that is not the checkout’s (every ${f.checkout}), so it may be about another plan.`
      : `It mentions a billing period (“${f.phrase}”), and the checkout has no billing period it can be matched to.`;
    case 'unreadable_media': return 'The page shows styling or images next to it that Square Deal can’t read, so it can’t tell whether they limit the text to another plan.';
    case 'hidden_text': return 'Text that may be hidden, or that Square Deal can’t read, is on that page, so Square Deal can’t rely on what it says.';
    case 'language': return 'It is in a different language from the checkout.';
  }
}

// ── combining evidence ────────────────────────────────────────────────────────────────────────

export type AppliedSelection = {
  selection: SelectionResult & { status: 'ok'; selection: NonNullable<SelectionResult['selection']> };
  sourceKind: Extract<SourceKind, 'checkout' | 'policy'>;
  scope: SourceScope;
};

export type CombineError = 'capture_full' | 'invalid_combined_capture';

/** Checkout capture + applied selections (page-level 'terms' snippets after the page's own). */
export function combineCapture(base: CaptureResult, applied: readonly AppliedSelection[], revision: string): CaptureResult | CombineError {
  const ids = new Set(base.snippets.map((s) => s.evidenceId));
  let order = base.snippets.reduce((m, s) => Math.max(m, s.order), -1);
  const extra = [];
  for (const a of applied) {
    const t = a.selection.selection;
    if (ids.has(t.evidenceId)) continue; // the same text selected again
    ids.add(t.evidenceId);
    order = Math.min(order + 1, 100000);
    extra.push({ evidenceId: t.evidenceId, role: 'terms' as const, text: t.text, visibility: 'visible' as const, order });
  }
  if (base.snippets.length + extra.length > MAX_SNIPPETS) return 'capture_full';
  const parsed = CaptureResultSchema.safeParse({ ...base, revision, snippets: [...base.snippets, ...extra] });
  return parsed.success ? parsed.data : 'invalid_combined_capture';
}

/** Re-label the compiled evidence of each applied selection with its real provenance. */
export function relabelEvidence(evidence: readonly Evidence[], applied: readonly AppliedSelection[]): Evidence[] {
  const byId = new Map(applied.map((a) => [a.selection.selection.evidenceId, a]));
  return evidence.map((e) => {
    const a = byId.get(e.id);
    if (!a) return e;
    return {
      ...e, sourceKind: a.sourceKind, captureMethod: 'selection', scope: { ...a.scope },
      sanitizedOrigin: originOfUrl(a.selection.sanitizedUrl), capturedAt: a.selection.capturedAt,
      redaction: a.selection.selection.redactions > 0 ? 'redacted' : 'none',
    };
  });
}
