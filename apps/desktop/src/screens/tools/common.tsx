// What every Tools tab shares (U-05): the passphrase sheet of a pending grant (D7, D15, D17),
// a card with a title, a "not yet" row naming its owning task (ROADMAP §0), and the wallet a tab
// needs.

import { useEffect, useEffectEvent, useLayoutEffect, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useDeviceApproval, useSyncStatus } from "../../api/queries";
import { ui } from "../../app/ui";
import { isPinWallet } from "../../app/pin";
import { useDeviceUnlock } from "../../app/useDeviceUnlock";
import { DashButton } from "../../components/basics";
import { PassphrasePrompt } from "../../components/passphrase";
import { askedFrom, AUTOFOCUS, FOCUSABLE, pressedJustNow, Sheet, useTopSheetHost, type SheetHost } from "../../components/sheet";
import { useBackHandler } from "../../app/navigation";
import { device } from "../../app/device";
import { messageTable, useT } from "../../i18n";
import { useModel } from "../../onboarding/model";
import { grantPurposes, PAYMENT_PROMPT, type GrantModel, type GrantRequest } from "../../tools/grant";
import { EmptyState } from "../../components/history";
import { copyWithToast } from "../../components/toast";

/** On a PIN wallet these grants take the PIN itself, never the biometric (briefs/pin-unlock.md). */
const PIN_ONLY: ReadonlySet<string> = new Set(["revealSecret", "wipe", "changeCredential"]);

const PURPOSE_TEXT: Readonly<Record<string, string>> = messageTable("tools.grant", ["spend", "signMessage", "platformOp", "platformSend", "appDisconnect"]);

/** The credential for the grant a flow is waiting on, with U-02's lockout policy. Asked by a control
 * of the open sheet (a review's Confirm), or by the press that opened it, it is that sheet's next
 * step, in place: the sheet's own
 * actions give way to it, a phone asks its biometric or lock at once, and closing the sheet cancels
 * the request. Otherwise it is a sheet of its own, which a phone asks at once only right after the
 * tap that asked. */
export function GrantSheet({ grants }: { grants: GrantModel }) {
  const t = useT();
  // The grant model passes on its lock model's changes.
  useModel(grants);
  const host = useTopSheetHost();
  const request = grants.pending;
  // The sheet the request began in: when it closes, the request goes with it.
  const began = useRef<{ request: GrantRequest; host: SheetHost | null; tapped: boolean } | null>(null);
  if (request && began.current?.request !== request)
    began.current = { request, host: host && askedFrom(host) ? host : null, tapped: pressedJustNow() };
  if (!request) {
    began.current = null;
    return null;
  }
  const at = began.current!.host;
  if (at) return <GrantInPlace grants={grants} request={request} host={at} />;
  return (
    // Not closed while the passphrase is checked: the grant it brings has to find its request.
    <Sheet title={t("tools.grant.title")} width="small" testId="grant-sheet" closable={!grants.lock.working} onClose={() => grants.cancel()}>
      <GrantCredential grants={grants} request={request} askAtOnce={device.info.mobile && began.current!.tapped} />
    </Sheet>
  );
}

function GrantInPlace({ grants, request, host }: { grants: GrantModel; request: GrantRequest; host: SheetHost }) {
  const t = useT();
  const step = useRef<HTMLDivElement>(null);
  // The action that asked (a review's Confirm): focus goes back to it when the step is cancelled.
  const opener = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const active = document.activeElement;
    opener.current = active instanceof HTMLElement && host.panel.contains(active) ? active : null;
    host.panel.dataset.authorizing = "";
    // A keyboard's focus goes to the step; a phone's to the step itself (it is announced), never to
    // a secret field by itself.
    const el = step.current;
    if (el && !device.info.mobile) (el.querySelector<HTMLElement>(AUTOFOCUS) ?? el.querySelector<HTMLElement>("input, button:not(:disabled)"))?.focus();
    else el?.focus({ preventScroll: true });
    return () => void delete host.panel.dataset.authorizing;
  }, [host]);
  const back = () => {
    if (grants.lock.working) return;
    grants.cancel();
    // Once the sheet's own actions are back.
    requestAnimationFrame(() => {
      if (opener.current?.isConnected) opener.current.focus();
    });
  };
  // System back backs out of the step, as Escape does.
  useBackHandler(true, back);
  // The sheet closed under the step (drag, Back, its own close): nothing waits for the answer. A
  // layout effect, so it runs before a prompt's own effect could ask again, and at unmount too.
  useLayoutEffect(() => {
    if (!host.panel.isConnected && grants.pending === request) grants.cancel();
  });
  useLayoutEffect(
    () => () => {
      if (!host.panel.isConnected && grants.pending === request) grants.cancel();
    },
    [grants, request, host],
  );
  // On a page the step takes the page's action bar (pinned under the thumb on a phone).
  const page = !host.panel.classList.contains("sheet");
  return createPortal(
    <div
      ref={step}
      className={page ? "grant-in-place action-bar" : "grant-in-place"}
      data-testid="grant-sheet"
      role="group"
      tabIndex={-1}
      aria-label={t("tools.grant.title")}
      onKeyDown={(e) => {
        // Tab stays in the sheet: the step is in its panel but not under its own key handling.
        if (e.key === "Tab") {
          const items = [...host.panel.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.getClientRects().length > 0);
          const at = items.indexOf(document.activeElement as HTMLElement);
          if (at === (e.shiftKey ? 0 : items.length - 1)) {
            e.preventDefault();
            items.at(e.shiftKey ? -1 : 0)?.focus();
          }
          return;
        }
        // Escape backs out of the step, not out of the sheet it is in.
        if (e.key !== "Escape") return;
        e.stopPropagation();
        back();
      }}
    >
      <GrantCredential grants={grants} request={request} askAtOnce={device.info.mobile} />
      <div className="sheet-actions">
        <DashButton variant="tintedGray" size="large" data-testid="grant-sheet-cancel" disabled={grants.lock.working} onClick={back}>
          {t("common.cancel")}
        </DashButton>
      </div>
    </div>,
    host.slot,
  );
}

function GrantCredential({ grants, request, askAtOnce }: { grants: GrantModel; request: GrantRequest; askAtOnce: boolean }) {
  const t = useT();
  const { lock } = grants;
  const { purpose } = request;
  const provider = useDeviceApproval(purpose.kind === "platformSend"
    ? purpose.credits ? [{ kind: "platformOp", maxDuffs: 0, maxCredits: purpose.credits }] : null
    : grantPurposes(purpose));
  const prompt = grants.prompt === PAYMENT_PROMPT ? t("tools.grant.spend") : grants.prompt;
  // A PIN wallet's pad says what it takes: no line about a passphrase.
  const pinWallet = isPinWallet(useDeviceUnlock());
  return (
    <>
      {!pinWallet && <p className="sheet-text">{prompt ?? PURPOSE_TEXT[request.purpose.kind] ?? t("tools.grant.continue")}</p>}
      {provider && (
        <DashButton type="button" variant="tintedBlue" fill data-testid="grant-device" disabled={lock.working || lock.blocked} onClick={() => void grants.submit(null)}>
          {t("settings.security.deviceUse", { provider })}
        </DashButton>
      )}
      <PassphrasePrompt
        testId="grant-sheet"
        pinOnly={PIN_ONLY.has(request.purpose.kind)}
        error={lock.message}
        busy={lock.working}
        disabled={lock.blocked}
        submitLabel={t("tools.grant.submit")}
        askAtOnce={askAtOnce}
        onSubmit={(p) => grants.submit(p)}
      />
    </>
  );
}

export function ToolCard({ title, testId, actions, children }: { title: string; testId: string; actions?: ReactNode; children?: ReactNode }) {
  return (
    <section className="tool-card card-l1" data-testid={testId} aria-label={title}>
      <header className="tool-card-header">
        <h2 className="card-title">{title}</h2>
        {actions && <div className="card-actions">{actions}</div>}
      </header>
      {children}
    </section>
  );
}

/** A tab that needs a wallet, on a network without one. */
export function NeedsWallet({ testId }: { testId: string }) {
  const t = useT();
  return (
    <EmptyState
      testId={testId}
      art="wallet"
      title={t("tools.common.noWalletTitle")}
      message={t("tools.common.noWalletMessage")}
      action={
        <DashButton variant="filledBlue" data-testid={`${testId}-create`} onClick={() => ui.set({ onboarding: true })}>
          {t("tools.common.createWallet")}
        </DashButton>
      }
    />
  );
}

/** Reads again whenever the sync status is read anew (every `sync` event refreshes it, D4). */
export function useReloadOnSync(reload: () => void) {
  const synced = useSyncStatus().dataUpdatedAt;
  const latest = useEffectEvent(reload);
  useEffect(() => latest(), [synced]);
}

/** An outcome line under an action: the result, or what went wrong. `reserved`: keeps one line's
 * room when empty so nearby controls stay in place when the result appears or clears. */
export function Outcome({ ok, text, testId, polite = false, reserved = false }: { ok: boolean; text: string | null; testId: string; polite?: boolean; reserved?: boolean }) {
  return (
    <p className={`outcome ${ok ? "form-ok" : "form-problem"}${reserved ? " outcome-reserved" : ""}`} role={ok || polite ? "status" : "alert"} data-testid={testId}>
      {text}
    </p>
  );
}

/** One item of a row's menu: a copy (`copy`; an empty text is disabled) or an action. */
export type MenuItem = { id: string; title: string; copy: string } | { id: string; title: string; run: () => void; disabled?: boolean };

/** A row's menu, as dash-qt's context menus: copies and actions behind one summary. */
/** `name` says whose menu it is to a screen reader ("Actions for …"), as rows look alike. */
export function RowMenu({ label, name, items, testId }: { label: string; name: string; items: MenuItem[]; testId: string }) {
  return (
    <details
      className="row-menu"
      onKeyDown={(e) => {
        // Escape closes the menu and gives focus back to its button, as a native menu does.
        if (e.key !== "Escape" || !e.currentTarget.open) return;
        e.preventDefault();
        e.stopPropagation();
        e.currentTarget.removeAttribute("open");
        e.currentTarget.querySelector("summary")?.focus();
      }}
    >
      <summary data-testid={testId} aria-label={name}>
        {label}
      </summary>
      <div className="row-menu-items">
        {items.map((item) => (
          <button
            key={item.id}
            type="button"
            data-testid={`${testId}-${item.id}`}
            disabled={"copy" in item ? item.copy === "" : item.disabled}
            onClick={(e) => {
              e.currentTarget.closest("details")?.removeAttribute("open");
              if ("copy" in item) void copyWithToast(item.copy);
              else item.run();
            }}
          >
            {item.title}
          </button>
        ))}
      </div>
    </details>
  );
}
