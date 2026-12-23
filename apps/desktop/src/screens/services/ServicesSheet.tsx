// Shown once, before the first swap and the first gift card purchase: the outside services the flow
// goes through and what each one gets. Closing it leaves the flow; nothing typed was sent yet.

import { useState } from "react";
import { DashButton } from "../../components/basics";
import { Sheet } from "../../components/sheet";
import { useT } from "../../i18n";
import type { ProviderId } from "../giftCards/model";
import { servicesSeen, setServicesSeen, type ServiceFlow } from "./seen";
import "./services.css";

/** Whether `flow`'s sheet was accepted on this device, and how to accept it. */
export function useServicesSeen(flow: ServiceFlow): [seen: boolean, accept: () => void] {
  const [seen, setSeen] = useState(() => servicesSeen(flow));
  return [
    seen,
    () => {
      setServicesSeen(flow);
      setSeen(true);
    },
  ];
}

type Row = { id: string; name: string; role?: string; gets: string[] };

function ServiceRows({ rows }: { rows: Row[] }) {
  return (
    <dl className="services-rows">
      {rows.map((row) => (
        <div key={row.id} className="services-row" data-testid={`services-row-${row.id}`}>
          <dt>
            {row.name}
            {row.role && <span className="services-role">{row.role}</span>}
          </dt>
          <dd>
            {row.gets.map((what) => (
              <span key={what}>{what}</span>
            ))}
          </dd>
        </div>
      ))}
    </dl>
  );
}

export function SwapServicesSheet({ onContinue, onClose }: { onContinue: () => void; onClose: () => void }) {
  const t = useT();
  return (
    <Sheet title={t("services.swap.title")} width="medium" testId="swap-services" onClose={onClose}>
      <p className="sheet-text">{t("services.swap.lead")}</p>
      <ServiceRows
        rows={[
          { id: "near", name: t("dex.route.near"), role: t("services.swap.nearRole"), gets: [t("services.gets.coins"), t("services.gets.dashAddress"), t("services.gets.otherAddress")] },
          { id: "maya", name: t("dex.route.maya"), role: t("services.swap.mayaRole"), gets: [t("services.gets.coins"), t("services.gets.otherAddress")] },
          { id: "all", name: t("services.swap.both"), gets: [t("services.gets.ip")] },
        ]}
      />
      <p className="sheet-text">{t("services.swap.compare")}</p>
      <p className="sheet-text">{t("services.swap.public")}</p>
      <div className="sheet-actions">
        <DashButton variant="filledBlue" size="large" data-autofocus data-testid="services-continue" onClick={onContinue}>
          {t("services.continue")}
        </DashButton>
      </div>
    </Sheet>
  );
}

export function GiftServicesSheet({ sellers, onContinue, onChoose, onClose }: { sellers: Record<ProviderId, boolean>; onContinue: () => void; onChoose: () => void; onClose: () => void }) {
  const t = useT();
  const rows: Row[] = [
    { id: "ctx", name: t("giftCards.ctxName"), gets: [t("services.gets.email"), t("services.gets.refundAddress")] },
    { id: "piggy", name: t("giftCards.piggyName"), gets: [t("services.gets.name"), t("services.gets.email"), t("services.gets.state")] },
    { id: "bitrefill", name: t("giftCards.bitrefillName"), gets: [t("services.gets.email"), t("services.gets.country")] },
    { id: "cardsrelay", name: t("giftCards.cardsrelayName"), gets: [t("services.gets.email"), t("services.gets.refundAddress")] },
  ];
  return (
    <Sheet title={t("services.giftCards.title")} width="medium" testId="gift-services" onClose={onClose}>
      <p className="sheet-text">{t("services.giftCards.lead")}</p>
      <ServiceRows rows={[...rows.filter((r) => sellers[r.id as ProviderId]), { id: "all", name: t("services.giftCards.all"), gets: [t("services.gets.ipBrowsing")] }]} />
      <p className="sheet-text">{t("services.giftCards.public")}</p>
      <div className="sheet-actions">
        <DashButton variant="tintedGray" size="large" data-testid="services-choose" onClick={onChoose}>
          {t("services.giftCards.choose")}
        </DashButton>
        <DashButton variant="filledBlue" size="large" data-autofocus data-testid="services-continue" onClick={onContinue}>
          {t("services.continue")}
        </DashButton>
      </div>
    </Sheet>
  );
}
