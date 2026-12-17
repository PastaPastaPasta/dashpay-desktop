import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import type { NetworkInfo } from "../../api/generated/types";
import { keys } from "../../api/queries";
import { ActionOnPhone, RegularOnly, SwitchRow } from "../../components/adaptive";
import { useT } from "../../i18n";
import {
  EXPERIMENTAL_FEATURES,
  experimentalOverride,
  featureDefault,
  isExperimentalEnabled,
  networkOverrideCount,
  withExperimentalOverride,
  withoutNetworkOverrides,
  type ExperimentalFeatureId,
} from "../../settings/experimental";
import { Hint, Problem, SettingsCard } from "./parts";
import { useSavePrefs } from "./savePrefs";

export function invalidateExperimentalQueries(client: QueryClient) {
  void Promise.all([
    client.invalidateQueries({ queryKey: keys.dashpayAll }),
    client.invalidateQueries({ queryKey: ["platformMoveQuote"] }),
    client.invalidateQueries({ queryKey: ["platformFundQuote"] }),
    client.invalidateQueries({ queryKey: ["platformSendQuote"] }),
    client.invalidateQueries({ queryKey: ["sendRouteQuote"] }),
    client.invalidateQueries({ queryKey: ["shieldedQuote"] }),
    client.invalidateQueries({ queryKey: ["ctxGiftCards"] }),
    client.invalidateQueries({ queryKey: ["masternodes"] }),
    client.invalidateQueries({ queryKey: ["walletconnect"] }),
  ]);
}

export function ExperimentalCard({ network }: { network: NetworkInfo }) {
  const t = useT();
  const client = useQueryClient();
  const { prefs, save, problem } = useSavePrefs();
  const overrides = networkOverrideCount(prefs, network);

  const toggle = (feature: ExperimentalFeatureId, enabled: boolean) => {
    const experimentalOverrides = withExperimentalOverride(prefs.experimentalOverrides, network, feature, enabled);
    void save({ experimentalOverrides }).then((ok) => {
      if (ok) invalidateExperimentalQueries(client);
    });
  };

  const resetNetwork = () => {
    const experimentalOverrides = withoutNetworkOverrides(prefs.experimentalOverrides, network.dirName);
    void save({ experimentalOverrides }).then((ok) => {
      if (ok) invalidateExperimentalQueries(client);
    });
  };

  return (
    <SettingsCard title={t("settings.experimental.title")} testId="settings-experimental">
      <RegularOnly>
        <Hint>{t("settings.experimental.hint")}</Hint>
      </RegularOnly>
      <Problem text={problem} testId="settings-experimental-error" />
      {EXPERIMENTAL_FEATURES.map((feature) => {
        const enabled = isExperimentalEnabled(prefs, network, feature.id);
        const defaultOn = featureDefault(feature.id, network.kind);
        const override = experimentalOverride(prefs, network.dirName, feature.id);
        const overridden = override !== undefined && override !== defaultOn;
        return (
          <SwitchRow
            key={feature.id}
            icon={feature.icon}
            tone={feature.tone}
            data-testid={`settings-experimental-${feature.id}`}
            rowTestId={`settings-experimental-row-${feature.id}`}
            checked={enabled}
            onChange={(e) => toggle(feature.id, e.target.checked)}
          >
            <span>{t(`settings.experimental.features.${feature.id}`)}</span>{" "}
            <RegularOnly>
              <span
                className={overridden ? "settings-experimental-meta is-overridden" : "settings-experimental-meta"}
                data-testid={`settings-experimental-state-${feature.id}`}
              >
                {overridden
                  ? t("settings.experimental.overridden")
                  : t(defaultOn ? "settings.experimental.defaultOn" : "settings.experimental.defaultOff")}
              </span>
            </RegularOnly>
          </SwitchRow>
        );
      })}
      <ActionOnPhone
        variant="tintedGray"
        size="small"
        chevron={false}
        link
        disabled={overrides === 0}
        data-testid="settings-experimental-reset"
        onClick={resetNetwork}
      >
        {t("settings.experimental.restoreDefaults")}
      </ActionOnPhone>
    </SettingsCard>
  );
}
