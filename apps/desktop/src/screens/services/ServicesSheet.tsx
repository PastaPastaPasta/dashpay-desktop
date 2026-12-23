// Shown once, before the first swap and the first gift card purchase: which outside services the
// flow goes through and what they see. Closing it leaves the flow; nothing typed was sent yet.

import { useState, type ReactNode } from "react";
import { DashButton } from "../../components/basics";
import { VectorIcon, type VectorName } from "../../components/icons/vector";
import { Sheet } from "../../components/sheet";
import { useT } from "../../i18n";
import { listed } from "../../network/choice";
import type { ProviderId } from "../giftCards/model";
import { useProviderName } from "../giftCards/ProviderIdentity";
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

type Point = { icon: VectorName; title: string; text: string };

function ServicesSheet({ title, names, points, testId, onContinue, onClose, children }: { title: string; names: string[]; points: Point[]; testId: string; onContinue: () => void; onClose: () => void; children?: ReactNode }) {
  const t = useT();
  return (
    <Sheet title={title} width="small" testId={testId} onClose={onClose}>
      <p className="services-names" data-testid="services-names">
        {listed(names)}
      </p>
      <ul className="services-points" role="list">
        {points.map((p) => (
          <li key={p.title}>
            <span className="services-icon" aria-hidden="true">
              <VectorIcon name={p.icon} size={22} />
            </span>
            <span className="services-point">
              <strong>{p.title}</strong>
              <span>{p.text}</span>
            </span>
          </li>
        ))}
      </ul>
      <div className="services-actions">
        <DashButton variant="filledBlue" size="large" fill data-autofocus data-testid="services-continue" onClick={onContinue}>
          {t("services.continue")}
        </DashButton>
        {children}
      </div>
    </Sheet>
  );
}

export function SwapServicesSheet({ onContinue, onClose }: { onContinue: () => void; onClose: () => void }) {
  const t = useT();
  return (
    <ServicesSheet
      title={t("services.swap.title")}
      names={[t("dex.route.near"), t("dex.route.maya")]}
      points={[
        { icon: "swap", title: t("services.swap.detailsTitle"), text: t("services.swap.details") },
        { icon: "globe", title: t("services.swap.ipTitle"), text: t("services.swap.ip") },
        { icon: "eye", title: t("services.swap.publicTitle"), text: t("services.swap.public") },
      ]}
      testId="swap-services"
      onContinue={onContinue}
      onClose={onClose}
    />
  );
}

const SELLERS: ProviderId[] = ["ctx", "piggy", "bitrefill", "cardsrelay"];

export function GiftServicesSheet({ sellers, onContinue, onChoose, onClose }: { sellers: Record<ProviderId, boolean>; onContinue: () => void; onChoose: () => void; onClose: () => void }) {
  const t = useT();
  const name = useProviderName();
  return (
    <ServicesSheet
      title={t("services.giftCards.title")}
      names={SELLERS.filter((s) => sellers[s]).map(name)}
      points={[
        { icon: "mail", title: t("services.giftCards.emailTitle"), text: t(sellers.piggy ? "services.giftCards.emailPiggy" : "services.giftCards.email") },
        { icon: "giftCard", title: t("services.giftCards.orderTitle"), text: t("services.giftCards.order") },
        { icon: "globe", title: t("services.giftCards.ipTitle"), text: t(sellers.bitrefill ? "services.giftCards.ipBitrefill" : "services.giftCards.ip") },
      ]}
      testId="gift-services"
      onContinue={onContinue}
      onClose={onClose}
    >
      <DashButton variant="tintedGray" size="large" fill data-testid="services-choose" onClick={onChoose}>
        {t("services.giftCards.choose")}
      </DashButton>
    </ServicesSheet>
  );
}
