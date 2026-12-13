import type { TipRecipient } from "../../dashpay/tips";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { NetworkInfo, SendRouteView } from "../../api/generated/types";
import { keys, SEND_ROUTE_WATCH_MS, useBackend, useLockStatus, useSendRoutes, useShieldedStatus } from "../../api/queries";
import { SHIELDED_CODES } from "../../api/pending";
import { isCode, SHIELDED_COPY } from "../../shielded/flow";
import { DashButton, Icon } from "../../components/basics";
import { QuestionSheet, Sheet } from "../../components/sheet";
import { useT } from "../../i18n";
import { useModel } from "../../onboarding/model";
import { GrantSheet } from "../tools/common";
import { useFormats } from "../ShieldedSheet";
import { sourceLabel } from "./fromBalance";
import { autoRefusalText, paymentTotal, routeErrorText, routeOpen, routeProgress, routeText, sendRouteFor, type PaymentQuote, type RouteProgress, type SendRouteFlow } from "./sendRouteFlow";

function Row({ label, testId, children, address }: { label: string; testId: string; children: ReactNode; address?: boolean }) {
  return (
    <div className="detail-row">
      <dt className="detail-label">{label}</dt>
      <dd className={address ? "detail-value withdraw-to" : "detail-value"} data-testid={testId}>
        {children}
      </dd>
    </div>
  );
}

/** A payment the sheet started, from Send to its result: on its way, paid, or stopped. Sending and
 * sent share one footprint, so nothing moves when the payment lands; a stopped one says more. */
function RouteProgressView({ progress, amount, recipient, refused, starting, resuming, onResume, onClose, onDone }: {
  progress: RouteProgress;
  amount: string;
  recipient: string;
  /** Why Resume did not send it. */
  refused: string | null;
  /** Start still runs: the payment can't be left yet. */
  starting: boolean;
  resuming: boolean;
  onResume: () => void;
  onClose: () => void;
  onDone: () => void;
}) {
  const t = useT();
  const to = <bdi className="withdraw-to" dir="ltr">{recipient}</bdi>;
  const sent = progress.kind === "sent";
  const stopped = progress.kind === "stopped" ? progress : null;
  const look = sent ? "result-sent" : stopped?.ended ? "result-failed" : stopped ? "result-unknown" : "";
  return (
    <div className="form-stack">
      <div className={`result pay-route-progress ${look}`} role="status" data-testid="pay-route-progress" data-state={progress.kind} data-result-success={sent || undefined}>
        <span className="pay-route-progress-mark">
          {progress.kind === "sending" ? <span className="spinner" aria-hidden="true" /> : <Icon id={sent ? "txDetailSent" : stopped?.ended ? "txDetailError" : "messageWarning"} size={50} />}
        </span>
        <p className="result-amount">
          <bdi dir="ltr">{amount}</bdi>
        </p>
        <p className="result-text pay-route-progress-text" data-testid="pay-route-progress-text">
          {stopped ? stopped.text : t.rich(sent ? "pay.route.sheet.sentTo" : "pay.route.sheet.sendingTo", { recipient: to })}
        </p>
        <p className="pay-route-progress-note" data-testid="pay-route-progress-note">
          {progress.kind === "sending" && !starting ? t("pay.route.sheet.keepsGoing") : null}
        </p>
      </div>
      {refused && (
        <p className="form-problem" role="alert" data-testid="pay-route-refused">
          {refused}
        </p>
      )}
      <div className="sheet-actions">
        {sent ? (
          <DashButton variant="filledBlue" size="large" data-testid="pay-route-done" data-autofocus data-result-action onClick={onDone}>
            {t("transfer.outcome.done")}
          </DashButton>
        ) : (
          <>
            <DashButton variant="tintedGray" size="large" data-testid="pay-route-close" data-autofocus={!stopped?.resume || undefined} disabled={starting || resuming} onClick={onClose}>
              {t("pay.result.close")}
            </DashButton>
            {stopped?.resume && (
              <DashButton variant="filledBlue" size="large" data-testid="pay-route-resume" data-autofocus disabled={resuming} onClick={onResume}>
                {resuming ? t("pay.route.card.finishing") : t("pay.route.card.finish")}
              </DashButton>
            )}
          </>
        )}
      </div>
    </div>
  );
}

export function RouteConfirmSheet({ tip, quote, walletId, network, onClose }: {
  tip?: TipRecipient;
  quote: PaymentQuote;
  walletId: string;
  network: NetworkInfo;
  onClose: (started: boolean) => void;
}) {
  const t = useT();
  const b = useBackend();
  const client = useQueryClient();
  const flow = useModel(sendRouteFor(b, walletId));
  const fmt = useFormats(network);
  const total = paymentTotal(quote);
  const status = useShieldedStatus(walletId);
  const warning = quote.source === "shielded" && (!!status.data?.unrecordedSpends.length || isCode(flow.error?.error, SHIELDED_CODES.unrecordedSpend));
  const [result, setResult] = useState<"sent" | "pending" | "unknown" | null>(null);
  // The two-step payment this sheet started: it stays up until the payment lands or the user
  // leaves it to its card.
  const [started, setStarted] = useState<SendRouteView | null>(null);
  // From Send to Start's answer, once it had its authorization: the model reports the answer a
  // render before `started` is set, and the sending view must not blink in between.
  const [launching, setLaunching] = useState(false);
  const authorized = useRef(false);
  if (launching && flow.sending) authorized.current = true;
  // The routes there before Send, read fresh as Send is pressed: the one that appears since, to
  // this recipient for this amount, is this payment, whose record the engine writes before the
  // funds move. `null`: that read failed, and no route is taken for this payment before Start
  // answers.
  const known = useRef<ReadonlySet<string> | null>(null);
  const asking = useRef(false);
  const gone = useRef(false);
  useEffect(() => {
    gone.current = false;
    return () => {
      gone.current = true;
    };
  }, []);
  const format = { credits: fmt.credits, duffs: fmt.duffs, chain: fmt.shown.chain, unit: fmt.shown.amountUnit };
  // Read often only while it is on its way: not once it landed or stopped.
  const [watching, setWatching] = useState(false);
  const routes = useSendRoutes(walletId, watching ? SEND_ROUTE_WATCH_MS : undefined);
  const starting = quote.source !== "core" && launching && authorized.current;
  // Start answers only once its own records are settled, which can be well after the recipient
  // was paid: the payment's result is shown as soon as its route says so.
  const paidIn = (all: SendRouteView[] | undefined) => known.current === null ? undefined : all?.find((r) => !known.current?.has(r.id) && r.state.kind === "sent" && r.recipient === quote.recipient.trim() && r.amountDuffs === quote.amountDuffs);
  const paidEarly = starting && !started ? paidIn(routes.data) : undefined;
  const route = started ? (routes.data?.find((r) => r.id === started.id) ?? started) : (paidEarly ?? null);
  const progress: RouteProgress | null = route ? routeProgress(route, format) : starting ? { kind: "sending" } : null;
  const onItsWay = progress?.kind === "sending";
  useEffect(() => setWatching(onItsWay), [onItsWay]);
  const routeId = route?.id ?? null;
  useEffect(() => {
    flow.watch(routeId);
    return () => flow.watch(null);
  }, [flow, routeId]);
  const close = () => {
    if (launching || flow.busy !== null) return;
    flow.clearError();
    onClose(result !== null || started !== null);
  };
  const refused = flow.error !== null && flow.error.id === null ? routeErrorText(flow.error.error, flow.error.call, format, quote.source) : null;
  const after = () => void client.invalidateQueries({ queryKey: keys.sendRoutes(walletId) });
  // A paid route's Done (or Escape) forgets it: nothing of a finished payment stays on Send. A
  // refusal to forget it is left to its card, which shows it.
  const done = () => {
    if (route?.state.kind !== "sent") return close();
    flow.forgetWhenIdle(route, () => {
      if (flow.error === null) client.setQueryData<SendRouteView[]>(keys.sendRoutes(walletId), (all) => all?.filter((r) => r.id !== route.id));
      after();
    });
    onClose(true);
  };
  // Resume's answer is the route as it stands: shown at once, so Resume can't be pressed again
  // before the list is read.
  const resume = async (v: SendRouteView) => {
    const paid = await flow.finish(v);
    if (paid) client.setQueryData<SendRouteView[]>(keys.sendRoutes(walletId), (all) => all?.map((r) => (r.id === paid.id ? paid : r)));
    after();
  };
  const start = async () => {
    if (asking.current) return;
    asking.current = true;
    authorized.current = false;
    known.current = null;
    setLaunching(true);
    const before = await routes.refetch();
    known.current = before.status === "success" ? new Set(before.data.map((r) => r.id)) : null;
    const view = gone.current ? null : await flow.start(quote, warning, tip);
    asking.current = false;
    // The sheet is gone (Done on a payment that had already landed, or the screen left): what
    // Start says now has no reader here, and the payment's card shows the rest.
    if (gone.current) return flow.clearError();
    // Start failed: if the recipient was paid all the same, the payment's record stands, and the
    // sheet stays on it rather than offer the payment again.
    const paid = view === null || view === "unknown" ? paidIn((await routes.refetch()).data) : undefined;
    if (gone.current) return flow.clearError();
    after();
    setLaunching(false);
    if (paid) {
      flow.clearError();
      return setStarted(paid);
    }
    if (view === null) return;
    if (view === "unknown") setResult("unknown");
    else if ("txid" in view) {
      void client.invalidateQueries({ queryKey: keys.shieldedStatus(walletId) });
      setResult(view.state.kind === "applied" ? "sent" : "pending");
    } else setStarted(view);
  };
  if (progress) {
    const stopped = progress.kind === "stopped" ? progress : null;
    const title = progress.kind === "sending" ? t("pay.result.sendingTitle") : progress.kind === "sent" ? t("pay.result.title.sent") : stopped?.ended ? t("pay.result.title.failed") : t("pay.route.pendingTitle");
    return (
      <Sheet title={title} width="small" testId="pay-route-sheet" focusKey={route === null ? "starting" : progress.kind} onClose={progress.kind === "sent" ? done : close}>
        <RouteProgressView
          progress={progress}
          amount={fmt.duffs(quote.amountDuffs)}
          recipient={quote.recipient}
          refused={route && flow.error?.id === route.id ? routeErrorText(flow.error.error, flow.error.call, format) : null}
          starting={route === null}
          resuming={flow.busy === "finish"}
          onResume={() => route && void resume(route)}
          onClose={close}
          onDone={done}
        />
      </Sheet>
    );
  }
  return (
    <Sheet title={result === null ? t("pay.confirm.title") : result === "sent" ? t("pay.result.title.sent") : result === "pending" ? t("pay.route.pendingTitle") : t("pay.result.title.unknown")} width="small" testId="pay-route-sheet" focusKey="confirm" onClose={close}>
      <div className="form-stack">
        <dl className="detail-list topup-quote" data-testid="pay-route-confirm">
          <Row label={t("pay.route.confirm.to")} testId="pay-route-confirm-to" address>
            {quote.recipient}
          </Row>
          <Row label={t("pay.route.confirm.amount")} testId="pay-route-confirm-amount">
            <bdi dir="ltr">{fmt.duffs(quote.amountDuffs)}</bdi>
          </Row>
          <Row label={t("pay.route.confirm.from")} testId="pay-route-confirm-from">
            {sourceLabel(quote.source)}
          </Row>
          <Row label={t("pay.confirm.networkFee")} testId="pay-route-fee">{fmt.duffs(total - quote.amountDuffs)}</Row>
          <Row label={t("pay.confirm.total")} testId="pay-route-total">{fmt.duffs(total)}</Row>
        </dl>
        {result === "pending" && <p role="status" className="sheet-text">{t("pay.route.pending")}</p>}
        {result === "unknown" && <p role="status" className="sheet-text">{t("pay.route.unknown")}</p>}
        {warning && !result && <p className="sheet-text" role="alert" data-testid="pay-route-unrecorded">{SHIELDED_COPY.unrecorded.text}</p>}
        {refused && !isCode(flow.error?.error, SHIELDED_CODES.unrecordedSpend) && (
          <p className="form-problem" role="alert" data-testid="pay-route-refused">
            {refused}
          </p>
        )}
        <div className="sheet-actions">
          {result === null && <DashButton variant="tintedGray" size="large" data-testid="pay-route-back" disabled={launching || flow.busy !== null} onClick={close}>
            {t("pay.route.confirm.back")}
          </DashButton>}
          <DashButton variant="filledBlue" size="large" data-testid="pay-route-go" disabled={launching || flow.busy !== null} onClick={() => result ? close() : void start()}>
            {result ? t("pay.route.card.dismiss") : flow.busy === "start" ? t("pay.route.card.finishing") : warning ? SHIELDED_COPY.unrecorded.go.send : t("pay.confirm.send")}
          </DashButton>
        </div>
      </div>
    </Sheet>
  );
}

function RouteRow({ view, flow, network, onCancel }: { view: SendRouteView; flow: SendRouteFlow; network: NetworkInfo; onCancel: () => void }) {
  const t = useT();
  const client = useQueryClient();
  const fmt = useFormats(network);
  const { title, text } = routeText(view, fmt.duffs, useLockStatus().data?.encrypted !== false);
  const format = { credits: fmt.credits, duffs: fmt.duffs, chain: fmt.shown.chain, unit: fmt.shown.amountUnit };
  const refused = flow.error?.id === view.id ? routeErrorText(flow.error.error, flow.error.call, format) : null;
  const autoRefused = refused === null ? autoRefusalText(view, format) : null;
  const after = () => void client.invalidateQueries({ queryKey: keys.sendRoutes(flow.walletId) });
  return (
    <li className="pay-route-row" data-testid="pay-route-row" data-state={view.state.kind} data-auto={view.auto.kind}>
      <p className="pay-route-row-title">{title}</p>
      <p className="pay-route-row-to verbatim" data-testid="pay-route-row-to">{view.recipient}</p>
      <p className="sheet-text" data-testid="pay-route-row-text" role="status">
        {text}
      </p>
      {refused && (
        <p className="form-problem" role="alert" data-testid="pay-route-row-refused">
          {refused}
        </p>
      )}
      {autoRefused && (
        <p className="form-problem" role="alert" data-testid="pay-route-row-auto-refused">
          {autoRefused}
        </p>
      )}
      <div className="pay-route-row-actions">
        {view.state.kind === "ready" && view.auto.kind !== "armed" && (
          <DashButton variant="filledBlue" size="small" data-testid="pay-route-finish" disabled={flow.busy !== null} onClick={() => void flow.finish(view).then(after)}>
            {flow.busy === "finish" ? t("pay.route.card.finishing") : t("pay.route.card.finish")}
          </DashButton>
        )}
        {routeOpen(view) && (
          <DashButton variant="tintedGray" size="small" data-testid="pay-route-cancel" disabled={flow.busy !== null} onClick={onCancel}>
            {t("pay.route.card.cancel")}
          </DashButton>
        )}
        {!routeOpen(view) && (
          <DashButton variant="tintedGray" size="small" data-testid="pay-route-dismiss" disabled={flow.busy !== null} onClick={() => void flow.dismiss(view).then(after)}>
            {t("pay.route.card.dismiss")}
          </DashButton>
        )}
      </div>
    </li>
  );
}

/** Every two-step payment of the wallet that was not dismissed: on Pay and on Home, so one that a
 * restart interrupted is offered to finish or cancel where the app opens. */
export function SendRoutesCard({ walletId, network }: { walletId: string; network: NetworkInfo }) {
  const t = useT();
  const b = useBackend();
  const client = useQueryClient();
  const flow = useModel(sendRouteFor(b, walletId));
  const [asking, setAsking] = useState<SendRouteView | null>(null);
  // The flow's grant prompt, for the confirm's step 1 too: one per flow.
  const all = useSendRoutes(walletId).data;
  // A route its own sheet is showing on its way stays out of the card until that sheet lets go.
  const routes = all?.filter((v) => v.id !== flow.watched && v.id !== flow.forgetting);
  if (!routes || routes.length === 0) return <GrantSheet grants={flow.grants} />;
  return (
    <section className="pay-routes card-l1" data-testid="pay-routes" aria-labelledby="pay-routes-title">
      <h2 className="pay-routes-title" id="pay-routes-title">
        {t("pay.route.card.title")}
      </h2>
      <ul className="pay-routes-list">
        {routes.map((v) => (
          <RouteRow key={v.id} view={v} flow={flow} network={network} onCancel={() => setAsking(v)} />
        ))}
      </ul>
      {asking && (
        <QuestionSheet
          title={t("pay.route.cancelAsk.title")}
          text={t("pay.route.cancelAsk.text")}
          confirm={t("pay.route.cancelAsk.confirm")}
          testId="pay-route-cancel-ask"
          confirmTestId="pay-route-cancel-yes"
          onConfirm={() => {
            const v = asking;
            setAsking(null);
            void flow.cancel(v).then(() => client.invalidateQueries({ queryKey: keys.sendRoutes(walletId) }));
          }}
          onClose={() => setAsking(null)}
        />
      )}
      <GrantSheet grants={flow.grants} />
    </section>
  );
}
