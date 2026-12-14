// A phone's balance sheet (B-07): Home shortens its figures, so the sheet a balance opens gives the
// total and every balance whole, each with its name, what its figure holds and its value in the
// currency.

import { FiatLine, type Fiat } from "../fiat/rates";
import type { Display } from "../format/display";
import type { Pool } from "../format/homeBalance";
import { useT } from "../i18n";

export interface ExactEntry {
  pool: Pool;
  title: string;
  /** The row's whole figure; `null` while it is not read (or the read failed, `failed`). */
  duffs: number | null;
  failed: boolean;
  facts: string[];
  current: boolean;
}

export function ExactBalances({ total, entries, shown, fiat, discreet }: { total: number; entries: ExactEntry[]; shown: Display; fiat: Fiat; discreet: boolean }) {
  const tr = useT();
  const amount = (duffs: number) => (discreet ? shown.masked() : shown.withUnit(duffs));
  return (
    <dl className="review-fee-sheet-parts exact-balances" data-testid="balance-info-exact">
      <div className="detail-row" data-testid="exact-total">
        <dt className="detail-label">{tr("home.poolInfo.total")}</dt>
        <dd className="detail-value">
          <span className="exact-amount">{amount(total)}</span>
          <FiatLine fiat={fiat} duffs={total} hidden={discreet} className="exact-fiat" testId="exact-total-fiat" />
        </dd>
      </div>
      {entries.map((entry) => (
        <div key={entry.pool} className="detail-row" data-testid={`exact-${entry.pool}`} aria-current={entry.current || undefined}>
          <dt className="detail-label">{entry.title}</dt>
          <dd className="detail-value">
            <span className="exact-amount">{entry.duffs === null ? (entry.failed ? "—" : "…") : amount(entry.duffs)}</span>
            {entry.duffs !== null && <FiatLine fiat={fiat} duffs={entry.duffs} hidden={discreet} className="exact-fiat" testId={`exact-${entry.pool}-fiat`} />}
            {entry.facts.map((fact) => (
              <span key={fact} className="exact-fact">
                {fact}
              </span>
            ))}
          </dd>
        </div>
      ))}
    </dl>
  );
}
