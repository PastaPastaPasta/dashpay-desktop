// Lock screen (UX-SPEC §4.4, IOS-012, IOS-013, QT-111, QT-112; U-02 D8, D9): full-window overlay
// on hero blue with the white wordmark and the passphrase prompt, the iOS lockout policy
// (`LockModel`), For mixing only and Forgot passphrase. The unlock sheet (D12) asks for the full
// unlock from mixing only with the same model and copy.

import { useEffect, useRef, useState, type FormEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import type { Backend } from "../api/backend";
import type { LockOutcome, NetworkInfo } from "../api/generated/types";
import { FLOW_NAME, OUTCOME_LINE, reportsAnything, summarizeLockReport } from "../api/lockReport";
import { keys, useBackend, useLastLockReport, useLockDrain, useLockReconcile, useLockStatus, useQuickUnlockProvider } from "../api/queries";
import { DashButton, DashLogo, NetworkCapsule } from "../components/basics";
import { QrCode, QrPlaceholder } from "../components/qr";
import { CopyValue, DetailRow } from "../components/detail";
import { PassphrasePrompt } from "../components/passphrase";
import { Sheet } from "../components/sheet";
import { useT, type Translate } from "../i18n";
import { LockModel } from "../onboarding/lock";
import { useModel } from "../onboarding/model";

/** Re-renders with `model` and clears its wait when it runs out. */
export function useLockTimer(model: LockModel) {
  useModel(model);
  const { retryAt } = model;
  useEffect(() => {
    if (retryAt === null) return;
    const t = window.setTimeout(() => model.refresh(), Math.max(0, retryAt - Date.now()) + 50);
    return () => window.clearTimeout(t);
  }, [model, retryAt]);
}

/** A `LockModel` that reads the vault's count and wait when it appears. */
function useLockModel(backend: Backend): LockModel {
  const [model] = useState(() => new LockModel(backend));
  useLockTimer(model);
  useEffect(() => void model.load(), [model]);
  return model;
}

/** "2 more actions, 1 more step" in the language in use. */
function omittedText(t: Translate, counts: [number, "lock.report.moreActions" | "lock.report.moreSteps" | "lock.report.moreWallets"][]): string {
  const items = counts.filter(([n]) => n > 0).map(([count, key]) => t(key, { count }));
  return t("lock.report.notListed", { items: items.join(t("common.listSeparator")) });
}

/** What the last lock did to running flows (E0-13 D3, E0-04 §16.10 C4). Hidden while a newer
 * lock drains: until its `done`, the last report is the previous lock's. */
function LockReportNotice() {
  const t = useT();
  const drain = useLockDrain().data;
  const report = useLastLockReport().data;
  if (drain)
    return (
      <section className="lock-report" data-testid="lock-drain">
        <p className="lock-report-title" role="status">
          {t("lock.report.stopping", { count: drain.inFlight })}
        </p>
      </section>
    );
  return report && reportsAnything(report) ? <LockReportBody report={report} /> : null;
}

/** Unresolved while anything listed may still be sent, or anything left out cannot be shown not
 * to be; `leases`, `dispatchStatus` and `lockStatus` settle only what the report lets them. */
function LockReportBody({ report }: { report: LockOutcome }) {
  const t = useT();
  const summary = summarizeLockReport(report);
  const reconciled = useLockReconcile(report, summary.unresolved);
  const resolved = !summary.unresolved || reconciled.data?.settled === true;
  const { flows, artifacts, wallets } = summary.omitted;
  const check = resolved
    ? null
    : summary.beyondReach
      ? t("lock.report.beyondReach")
      : reconciled.isError
        ? t("lock.report.checkFailed")
        : t("lock.report.checking");
  return (
    <section
      className="lock-report"
      data-testid="lock-report"
      data-resolved={resolved}
      data-checked-at={reconciled.data?.checkedAt}
      aria-labelledby="lock-report-title"
    >
      <p id="lock-report-title" className="lock-report-title" role="status">
        {resolved ? t("lock.report.allEnded") : t("lock.report.signedBeforeLock")}
      </p>
      {check && (
        <p className="lock-report-note" data-testid="lock-report-check">
          {check}
        </p>
      )}
      <ul className="lock-report-flows" aria-label={t("lock.report.atLockTime")}>
        {report.flows.map((f) => (
          <li key={f.lease} data-testid="lock-report-flow" data-outcome={f.outcome}>
            {t("lock.report.flowLine", { flow: FLOW_NAME[f.flow], outcome: OUTCOME_LINE[f.outcome] })}
          </li>
        ))}
      </ul>
      {!summary.complete && (
        <p className="lock-report-note" data-testid="lock-report-omitted">
          {omittedText(t, [
            [flows, "lock.report.moreActions"],
            [artifacts, "lock.report.moreSteps"],
            [wallets, "lock.report.moreWallets"],
          ])}
        </p>
      )}
    </section>
  );
}

function DeviceIcon({ provider }: { provider: string }) {
  return (
    <svg className="lock-icon" width="22" height="22" viewBox="0 0 24 24" aria-hidden="true">
      {provider === "Touch ID" ? (
        <path d="M4.5 6a9.5 9.5 0 0 1 17 5.8M2 15c.5-1.6.1-3.8.8-6M5 18c1.2-2.4.6-4.3 1-7a6.1 6.1 0 0 1 12.1.9c0 3 .5 4.2 1.5 6M8 20.5c1.3-2.5 1.4-5.6 1.4-8.4a2.7 2.7 0 0 1 5.4 0c0 3.5.6 6.1 1.8 8.4M12 12v2.2m-.2 3.1c-.1 1.6-.4 3.2-1 4.7" />
      ) : (
        <path d="M3 8V5a2 2 0 0 1 2-2h3m8 0h3a2 2 0 0 1 2 2v3m0 8v3a2 2 0 0 1-2 2h-3M8 21H5a2 2 0 0 1-2-2v-3M8.5 9v1m7-1v1M8 14a4.5 4.5 0 0 0 8 0" />
      )}
    </svg>
  );
}

export function LockScreen({ network, walletId, covered = false, onForgot }: { network: NetworkInfo; walletId: string | null; covered?: boolean; onForgot: () => void }) {
  const t = useT();
  // Auto lock while mixing (dw-engine `auto_lock_vault`): locked, and mixing goes on.
  const status = useLockStatus().data;
  const enrolled = status?.quickUnlockEnrolled === true && !status.legacyQuickUnlock;
  const provider = useQuickUnlockProvider(enrolled).data;
  const mixingContinues = status?.mixingContinues === true;
  const backend = useBackend();
  const model = useLockModel(backend);
  const [passphrase, setPassphrase] = useState("");
  const [mixingOnly, setMixingOnly] = useState(false);
  // No attempt is taken during a wait, nor after eight failures; then Forgot passphrase is
  // the way on.
  const { blocked, disabled, working } = model;
  const device = enrolled && !mixingOnly && !passphrase && !blocked && !working ? provider : null;
  const action = device ? t("settings.security.deviceUse", { provider: device }) : t(working ? "lock.unlocking" : "lock.unlock");
  const root = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (covered || working || root.current?.querySelector('[aria-modal="true"]')) return;
    if (!blocked) field.current?.focus();
    else if (disabled) root.current?.querySelector<HTMLElement>('[data-testid="lock-forgot"]')?.focus();
  }, [blocked, covered, disabled, working]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!passphrase || model.working || blocked) return;
    // The DOM copy of the passphrase is cleared after every attempt (H-01 note in the G-01 report).
    const typed = passphrase;
    setPassphrase("");
    await model.unlock(typed, mixingOnly);
  };

  return (
    <div ref={root} className="lock-screen" role="dialog" aria-modal="true" aria-labelledby="lock-title" data-testid="lock-screen" inert={covered}>
      <div className="lock-header">
        <DashLogo className="lock-logo" />
        <NetworkCapsule network={network} />
        {walletId && <QuickReceiveButton walletId={walletId} />}
      </div>
      <div className="lock-column" data-testid="lock-column">
        <div className="lock-emblem" aria-hidden="true">
          <svg className="lock-icon" width="36" height="36" viewBox="0 0 24 24">
            <rect x="4.5" y="10" width="15" height="11" rx="3" />
            <path d="M7.5 10V7a4.5 4.5 0 0 1 9 0v3M12 14.5v2" />
          </svg>
        </div>
        <h1 id="lock-title" className="lock-title">
          {t("lock.title")}
        </h1>
        {mixingContinues && (
          <p className="lock-prompt" role="status" data-testid="lock-mixing-continues">
            {t("lock.mixingContinues")}
          </p>
        )}
        <form className="lock-form" onSubmit={submit} data-testid="lock-form">
          <span id="lock-hint" className="sr-only">{t("lock.prompt")}</span>
          <input
            ref={field}
            className="lock-field"
            data-testid="lock-field"
            type="password"
            aria-label={t("lock.passphrase")}
            placeholder={t("lock.passphrase")}
            autoComplete="current-password"
            autoFocus
            value={passphrase}
            disabled={blocked || working}
            aria-invalid={model.message !== null}
            aria-describedby={model.message ? "lock-error" : "lock-hint"}
            onChange={(e) => setPassphrase(e.target.value)}
          />
          <DashButton
            type={device ? "button" : "submit"}
            className="lock-action"
            variant="filledWhiteBlue"
            size="large"
            fill
            disabled={blocked || working || (!device && !passphrase)}
            data-testid={device ? "lock-device" : "lock-submit"}
            onClick={device ? () => void model.device(() => backend.unlockWithDevice()) : undefined}
          >
            {device && <DeviceIcon provider={device} />}
            {action}
          </DashButton>
          <div className="lock-options">
            <label className="check-row lock-check">
              <input type="checkbox" data-testid="lock-mixing-only" checked={mixingOnly} disabled={blocked || working} onChange={(e) => setMixingOnly(e.target.checked)} />
              {t("lock.mixingOnly")}
            </label>
            {model.canRecover && (
              <button type="button" className="lock-forgot" data-testid="lock-forgot" onClick={onForgot}>
                {t("lock.forgot")}
              </button>
            )}
          </div>
          <p id="lock-error" className="lock-error" role="alert" data-testid="lock-error">
            {model.message}
          </p>
        </form>
        <LockReportNotice />
      </div>
    </div>
  );
}

function QuickReceiveButton({ walletId }: { walletId: string }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  return (
    <>
      <DashButton variant="tintedWhite" className="lock-receive" data-testid="lock-quick-receive" onClick={() => setOpen(true)}>
        <svg className="lock-icon" width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M3 3h6v6H3zM3 15h6v6H3zM15 3h6v6h-6zM14 14h3v3h-3zM21 14v3m-7 4h3m4 0h.01" />
        </svg>
        {t("lock.quickReceive.button")}
      </DashButton>
      {open && <QuickReceiveSheet walletId={walletId} onClose={() => setOpen(false)} />}
    </>
  );
}

function QuickReceiveSheet({ walletId, onClose }: { walletId: string; onClose: () => void }) {
  const t = useT();
  const b = useBackend();
  const address = useQuery({ queryKey: keys.receiveAddress(walletId), queryFn: () => b.currentReceiveAddress(walletId) });
  const uri = useQuery({
    queryKey: ["quickReceiveUri", walletId, address.data?.address ?? ""],
    queryFn: () => b.buildPaymentUri(address.data!.address, null, null, null, null),
    enabled: address.data !== undefined,
  });
  const qr = useQuery({ queryKey: ["quickReceiveQr", uri.data ?? ""], queryFn: () => b.qrMatrix(uri.data!), enabled: !!uri.data });
  return (
    <Sheet title={t("lock.quickReceive.title")} width="small" testId="quick-receive" onClose={onClose}>
      <p className="sheet-text">{t("lock.quickReceive.message")}</p>
      <div className="receive-qr">
        {qr.data ? <QrCode matrix={qr.data} size={220} label={t("lock.quickReceive.addressLabel")} testId="quick-receive-qr" /> : <QrPlaceholder size={220} label={t("lock.quickReceive.loadingQr")} testId="quick-receive-loading" showLabel />}
      </div>
      {address.data ? (
        <DetailRow label={t("lock.quickReceive.address")} testId="quick-receive-address">
          <CopyValue value={address.data.address} action={t("lock.quickReceive.copyAddress")} truncate />
        </DetailRow>
      ) : address.isError ? (
        <p role="alert">{t("lock.quickReceive.failed")}</p>
      ) : (
        <p role="status">{t("lock.quickReceive.loadingAddress")}</p>
      )}
      <div className="sheet-actions">
        <DashButton variant="filledWhiteBlue" size="large" onClick={onClose} data-testid="quick-receive-done">
          {t("lock.quickReceive.done")}
        </DashButton>
      </div>
    </Sheet>
  );
}

/** The full unlock from mixing only (UX-SPEC §4.4 `UnlockSheet`, U-02 D12). */
export function UnlockSheet({ onClose }: { onClose: () => void }) {
  const t = useT();
  const model = useLockModel(useBackend());
  return (
    <Sheet title={t("lock.title")} width="small" testId="unlock-sheet" onClose={onClose}>
      <p className="sheet-text">{t("lock.prompt")}</p>
      <PassphrasePrompt
        testId="unlock-sheet"
        error={model.message}
        busy={model.working}
        disabled={model.blocked}
        submitLabel={t("lock.unlock")}
        onSubmit={async (p) => {
          if (await model.unlock(p, false)) onClose();
        }}
      />
    </Sheet>
  );
}
