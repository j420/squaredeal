/**
 * BUILD-TIME SHA-256 allowlist for the D1 hybrid route (ADR-0008). Literal digests, reviewed and
 * committed with the fixtures; the runtime never derives this table from fixture content. Before any
 * model call the route recomputes both digests of the selected fixture and requires an exact match:
 *   payload = SHA-256 of the exact UTF-8 text sent to the model (fixturePayload)
 *   fixture = SHA-256 of the whole fixture (capture used for validation, intent, clock, plan)
 * Any edit to a fixture changes its digests, so it is refused until this table is updated on purpose.
 * `apps/web/hybrid/test/allowlist.test.ts` fails (and prints the recomputed values) if they drift.
 */
export type FixtureAllowlist = Readonly<Record<string, { readonly payload: string; readonly fixture: string }>>;

export const HYBRID_FIXTURE_ALLOWLIST: FixtureAllowlist = {
  'fitness-annual-original': {
    payload: 'a641f175809aa93adf1e4f9eb7c5f862f303efe916248f15d86c34f7002b1103',
    fixture: '0941d2ec859611951765a93e24be1d835e1f8bdcf948064c3844a8ada811cbf1',
  },
  'fitness-annual-effective-time': {
    payload: 'b950bb98a976356029b09ebb7122985b5ec71d53f4b94d30eaf4701f54e40c55',
    fixture: '7e0c0e82961b61d35ed28d68d2696f8aeccea3882c7ff4685909eb51b586be4b',
  },
  'fitness-annual-paraphrase': {
    payload: '123dad032b37b582c5d255b5849fa8b7a2eb2f6c2311eff1543df117c990c0fd',
    fixture: '200435fca9c8fbae0380ad4fb7cc9906f0b9630d511aa082b0b22454921ea63f',
  },
  'meal-box-intro': {
    payload: '2dd863a1dfeaa9995131d18d726f9345e915ab9781e30c2ae69b9ff72c978e6c',
    fixture: 'f425ddf10f763048d1212266ff48c24f2fd6d18412d9f40da1da75dc68b95c13',
  },
};
