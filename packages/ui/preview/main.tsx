/**
 * Dev-only preview (never shipped): renders the DecisionFlow from REAL engine outputs on the
 * synthetic oracle fixtures, with an interactive host that re-runs the engine for FutureLab and for
 * user-reported clarification answers — the same wiring the extension panel needs.
 * Query: ?case=ambiguous|honest|mealkit|missing|exit|noexit  &theme=dark  &zone=Asia/Kolkata
 */
import './boot.js';
import { StrictMode, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { Fact, Instant, Intent, Offer } from '@sd/domain';
import { evaluate, fieldDescriptors, planExits, trueTotal } from '@sd/engine';
import { DecisionFlow, type PrivacyEvent } from '../src/index.js';
import '../src/ui.css';
import {
  A_NOW, B_NOW, C_S, caseAIntent, caseAOffer, caseBIntent, caseBOffer, caseBPlan, caseCIntent, caseCOffer, obs, unk,
} from '../../engine/test/fixtures.js';
import { registryFor } from '../test/cases.js';

type Setup = { offer: Offer; intent: Intent; now: Instant; cancelAt: Instant | null };
const CASES: Record<string, () => Setup> = {
  ambiguous: () => ({ offer: caseBOffer(), intent: caseBIntent(), now: B_NOW, cancelAt: caseBPlan().cancelRequestAt }),
  honest: () => ({ offer: caseBOffer({ effectiveOn: obs('request') }), intent: caseBIntent(), now: B_NOW, cancelAt: caseBPlan().cancelRequestAt }),
  missing: () => ({ offer: caseBOffer({ effectiveOn: obs('completion') }, { recurring: unk('renewal price') }), intent: caseBIntent(), now: B_NOW, cancelAt: caseBPlan().cancelRequestAt }),
  mealkit: () => ({ offer: caseAOffer(), intent: caseAIntent(), now: A_NOW, cancelAt: null }),
  exit: () => ({ offer: caseCOffer(obs('at_period_end')), intent: caseCIntent(), now: C_S, cancelAt: null }),
  noexit: () => ({ offer: caseCOffer(unk('access after cancellation')), intent: caseCIntent(), now: C_S, cancelAt: null }),
};

const q = new URLSearchParams(globalThis.location.search);
if (q.get('theme') === 'dark') document.documentElement.dataset.theme = 'dark';

function Host() {
  const init = (CASES[q.get('case') ?? 'ambiguous'] ?? CASES.ambiguous)();
  const [offer, setOffer] = useState<Offer>(init.offer);
  const [intent, setIntent] = useState<Intent>(init.intent);
  const [cancelAt, setCancelAt] = useState<Instant | null>(init.cancelAt);
  const out = useMemo(() => {
    const plan = { optionId: offer.selectedOptionId, addOnIds: [], purchaseAt: init.now, cancelRequestAt: cancelAt };
    return {
      decision: evaluate({ offer, intent, now: init.now, plans: [plan] }),
      exitPlan: planExits({ offer, intent, now: init.now }),
      total: trueTotal({ offer, intent, now: init.now }),
    };
  }, [offer, intent, cancelAt, init.now]);
  const events: PrivacyEvent[] = [];
  return (
    <DecisionFlow capture={{ kind: 'captured', title: 'Fictional store checkout (synthetic)', capturedAt: init.now }}
      offer={offer} intent={intent} decision={out.decision} exitPlan={out.exitPlan} total={out.total}
      registry={registryFor(offer)} currentRevision={offer.revision} local={{ kind: 'rules' }} pack={null} privacyEvents={events}
      clock={() => init.now} format={{ localZone: q.get('zone') ?? undefined }}
      cancelAt={cancelAt} onCancelAtChange={setCancelAt}
      onAnswer={(field, value) => {
        const d = fieldDescriptors(offer).find((x) => x.id === field);
        if (!d) return;
        const fact: Fact<unknown> = { kind: 'observed', value, refs: [{ evidenceId: 'ev_user_note', quote: 'my note' }] };
        setOffer(d.replace(offer, fact));
      }}
      // No onShowOnPage / onCheckPage / onSaveRecord: this dev preview has no merchant page and no record
      // store, so those buttons are hidden (DecisionFlow renders them only with a real handler) instead of
      // buttons that do nothing.
      onIntentConfirmed={setIntent} />
  );
}

const root = document.getElementById('root');
if (root) createRoot(root).render(<StrictMode><main><h1 className="sd-visually-hidden">Square Deal</h1><Host /></main></StrictMode>);
