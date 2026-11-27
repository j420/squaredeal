/** F40/F23: two lanes — what ran on this device, and which public pack (if any) was used. */
import { useId, type ReactNode } from 'react';
import { localLaneView, packLaneView, type LocalLaneInput, type PackInput } from '../provenance.js';

export function ProvenanceStrip({ local, pack }: { local: LocalLaneInput | null | undefined; pack: PackInput }): ReactNode {
  const l = localLaneView(local);
  const k = packLaneView(pack);
  const id = useId();
  return (
    <section className="sd-provenance" aria-labelledby={`${id}-t`}>
      <h3 className="sd-visually-hidden" id={`${id}-t`}>Where this result came from</h3>
      <div className={`sd-lane sd-lane--${l.tone}`}>
        <p className="sd-lane__title">On this device</p>
        <p className="sd-lane__label">{l.label}</p>
        <p className="sd-lane__detail">{l.detail}</p>
      </div>
      <div className={`sd-lane sd-lane--${k.tone}`}>
        <p className="sd-lane__title">Public pack</p>
        <p className="sd-lane__label">{k.label}</p>
        <p className="sd-lane__detail">{k.detail}</p>
        {k.identity ? (
          <details className="sd-lane__details">
            <summary>Details</summary>
            <p className="sd-lane__detail">Pack <code>{k.identity}</code></p>
            <p className="sd-lane__detail">Fingerprint <code>{k.fingerprint}</code> identifies this pack version; it doesn&rsquo;t prove who wrote it.</p>
          </details>
        ) : null}
      </div>
    </section>
  );
}
