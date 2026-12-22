// What the engine's `dashpay://sign` sheet says for two of Yappr's moderation-charter requests,
// captured from live testnet (dw-engine `testnet_app_sign` `live_testnet_dashpay_sign_uri_file`):
// an electedCharter create carrying a 0.5 DASH contest deposit, and a submittedCharter create
// with a 4,090-byte description. Array rows (`members`, `reasons`) are in the engine's current
// bracketed form, added after the capture. The fixture's `engine` signing request shows the one a test puts
// in `world.signSheet`.

import type { EngineSignSheet } from "../src/fixture/sign";

/** Sheets for actions on the user's own username and profile, as dw-engine's `app_sign_system.rs` says them. */
const signed = (summary: string, summaryAmount: string | null, warning: string, fields: EngineSignSheet["fields"], complete: boolean): EngineSignSheet => ({
  transitionHash: "77aeefd20749c4667d6ffe0a9f063af5a8d98d1de7612dc1f49d0559c87587c6",
  signingKey: { keyId: 2, purpose: "AUTHENTICATION", securityLevel: "HIGH", keyType: "ECDSA_SECP256K1" },
  appId: null,
  appOwner: null,
  kind: "batch",
  summary: `#1: ${summary}`,
  summaryAmount,
  warnings: complete ? ["movesFunds"] : ["movesFunds", "partialDescription"],
  fields: [{ label: "Actions in batch", value: "1", mono: false }],
  items: [{ heading: `#1: ${summary}`, fields, warning }],
  rawFieldsJson: "{}",
  descriptionComplete: complete,
  userFeeIncrease: 0,
});

const named = (contract: string, type: string) => [
  { label: "Contract ID", value: contract, mono: true },
  { label: "Document type", value: type, mono: true },
  { label: "Document ID", value: "87EaxM7M6MCvLa8fsASf2epnBayXshBjYTquPtjGAfEy", mono: true },
  { label: "Contract nonce", value: "3", mono: true },
];
const DPNS = "GWRSAVFMjXx8HpQFaNJMqBV7MBgMK4br5UESsB4S31Ec";
const DASHPAY = "Bwr4WHCPz5rFVAD87RqTs3izo4zpzwsEdKPWUT1NS1C7";
const NEW_ADDRESS = "yY97JxAmYaQ4sAbcwMzpbJVUKKPg6FbWd3";

export const OWN_SHEETS = {
  usernameSale: signed(
    "Lists your username alice for sale for 0.00000000001 DASH",
    "0.00000000001 DASH",
    "Anyone can buy it at this price. Payments to alice then go to the buyer.",
    [...named(DPNS, "domain"), { label: "Price", value: "0.00000000001 DASH (1 credits)", mono: false }],
    true,
  ),
  paymentAddress: signed(
    `Changes the address people pay you at to ${NEW_ADDRESS}`,
    null,
    "Payments to your username go to the addresses in your profile. Approve only if these are yours.",
    [...named(DASHPAY, "profile"), { label: "corePaymentAddress", value: NEW_ADDRESS, mono: true }, { label: "displayName", value: "Alice", mono: false }],
    false,
  ),
  unnamed: signed(
    "Changes your usernames in a way this wallet can't describe",
    null,
    "Approve it only if you know exactly what it does.",
    named(DPNS, "domain"),
    false,
  ),
} satisfies Record<string, EngineSignSheet>;

export const SIGN_SHEETS: Record<"charterElected" | "charterProposal", EngineSignSheet> = {
  "charterElected": {
    "transitionHash": "77aeefd20749c4667d6ffe0a9f063af5a8d98d1de7612dc1f49d0559c87587c6",
    "signingKey": {
      "keyId": 2,
      "purpose": "AUTHENTICATION",
      "securityLevel": "HIGH",
      "keyType": "ECDSA_SECP256K1"
    },
    "appId": "8mjmcXmfLyFAX6BkawQbiuWUaNXyN3T7cSKTdTXhpDVU",
    "appOwner": "6dV6s3a6Qyr6n3fn1wWmjzc3FanqhnBV2V57469MiPog",
    "kind": "batch",
    "summary": "#1: Create electedCharter document with a 0.5 DASH (50000000000 credits) contest deposit",
    "summaryAmount": "0.5 DASH",
    "warnings": [
      "movesFunds",
      "partialDescription"
    ],
    "fields": [
      {
        "label": "Actions in batch",
        "value": "1",
        "mono": false
      }
    ],
    "items": [
      {
        "heading": "#1: Create electedCharter document with a 0.5 DASH (50000000000 credits) contest deposit",
        "fields": [
          {
            "label": "Contract ID",
            "value": "EG7RGfV8fDTayC2FyVr8HwdpJh3fXDbVztcfE94UmN88",
            "mono": true
          },
          {
            "label": "Document type",
            "value": "electedCharter",
            "mono": true
          },
          {
            "label": "Document ID",
            "value": "87EaxM7M6MCvLa8fsASf2epnBayXshBjYTquPtjGAfEy",
            "mono": true
          },
          {
            "label": "Contract nonce",
            "value": "3",
            "mono": true
          },
          {
            "label": "Contest deposit",
            "value": "0.5 DASH (50000000000 credits)",
            "mono": false
          },
          {
            "label": "Contested index",
            "value": "byTargetContract",
            "mono": true
          },
          {
            "label": "members",
            "value": "[CiSEwh7YJgLpZigfNoV2LGyrzk3s6m2W7Yb56fQP2ofh]",
            "mono": true
          },
          {
            "label": "submittedCharterId",
            "value": "QWmroo4YnnMqYW3cnxWkFdaTxGD3P7vMSzwMHGbUzwF",
            "mono": true
          },
          {
            "label": "targetContractId",
            "value": "63JuBhMjZKyBVJzj7ubCmGEacPsa8VtvgQomMsVrd36D",
            "mono": true
          }
        ],
        "warning": "Pays a 0.5 DASH (50000000000 credits) contest deposit from this identity's credits. It is not refunded."
      }
    ],
    "rawFieldsJson": "{\n  \"$type\": \"batch\",\n  \"$formatVersion\": \"1\",\n  \"ownerId\": \"6Enf2crg8TVmZBfuLr453NFY5yqznd4PSwScpgyjCqBu\",\n  \"transitions\": [\n    {\n      \"$transition\": \"document\",\n      \"$action\": \"create\",\n      \"$formatVersion\": \"0\",\n      \"$baseFormatVersion\": \"1\",\n      \"$id\": \"87EaxM7M6MCvLa8fsASf2epnBayXshBjYTquPtjGAfEy\",\n      \"$identityContractNonce\": 3,\n      \"$type\": \"electedCharter\",\n      \"$dataContractId\": \"EG7RGfV8fDTayC2FyVr8HwdpJh3fXDbVztcfE94UmN88\",\n      \"$tokenPaymentInfo\": null,\n      \"$entropy\": \"R1/IGfCI6BvFWWPZah+0/5/kgjVkSI7eVr0Zqw6ppGs=\",\n      \"members\": [\n        \"rg3opQ2ewG4wOLeaO23uEL+zLWsD7cZdatayhmMZhiQ=\"\n      ],\n      \"submittedCharterId\": \"BgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgY=\",\n      \"targetContractId\": \"SuHV5fvbJkEssKHcCrFM0VsezzdpDQk59zp5Npq6LSY=\",\n      \"$prefundedVotingBalance\": [\n        \"byTargetContract\",\n        50000000000\n      ]\n    }\n  ],\n  \"userFeeIncrease\": 0,\n  \"signaturePublicKeyId\": 0,\n  \"signature\": \"\"\n}",
    "descriptionComplete": false,
    "userFeeIncrease": 0
  },
  "charterProposal": {
    "transitionHash": "1ea49ce6e6edd1ce90377f5228cedb977b6654f0fbffdd8db94ad1378aa86b42",
    "signingKey": {
      "keyId": 2,
      "purpose": "AUTHENTICATION",
      "securityLevel": "HIGH",
      "keyType": "ECDSA_SECP256K1"
    },
    "appId": "8mjmcXmfLyFAX6BkawQbiuWUaNXyN3T7cSKTdTXhpDVU",
    "appOwner": "6dV6s3a6Qyr6n3fn1wWmjzc3FanqhnBV2V57469MiPog",
    "kind": "batch",
    "summary": "#1: Create submittedCharter document",
    "summaryAmount": null,
    "warnings": [
      "partialDescription"
    ],
    "fields": [
      {
        "label": "Actions in batch",
        "value": "1",
        "mono": false
      }
    ],
    "items": [
      {
        "heading": "#1: Create submittedCharter document",
        "fields": [
          {
            "label": "Contract ID",
            "value": "EG7RGfV8fDTayC2FyVr8HwdpJh3fXDbVztcfE94UmN88",
            "mono": true
          },
          {
            "label": "Document type",
            "value": "submittedCharter",
            "mono": true
          },
          {
            "label": "Document ID",
            "value": "8Jy65WoCEeWzzC4GAfNwfTsRturvdvezmXMifUX5aUC",
            "mono": true
          },
          {
            "label": "Contract nonce",
            "value": "2",
            "mono": true
          },
          {
            "label": "description",
            "value": "This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam",
            "mono": false
          },
          {
            "label": "moderatorsShare",
            "value": "60",
            "mono": true
          },
          {
            "label": "reasons",
            "value": "[GgBaCs3NCBuZN12kCJgAW63ydqohFkHEdfdEXBPzLHq]",
            "mono": true
          },
          {
            "label": "rewardSplit",
            "value": "{\"leader\":40,\"equal\":30,\"actions\":30}",
            "mono": true
          },
          {
            "label": "targetContractId",
            "value": "63JuBhMjZKyBVJzj7ubCmGEacPsa8VtvgQomMsVrd36D",
            "mono": true
          }
        ],
        "warning": null
      }
    ],
    "rawFieldsJson": "{\n  \"$type\": \"batch\",\n  \"$formatVersion\": \"1\",\n  \"ownerId\": \"6Enf2crg8TVmZBfuLr453NFY5yqznd4PSwScpgyjCqBu\",\n  \"transitions\": [\n    {\n      \"$transition\": \"document\",\n      \"$action\": \"create\",\n      \"$formatVersion\": \"0\",\n      \"$baseFormatVersion\": \"1\",\n      \"$id\": \"8Jy65WoCEeWzzC4GAfNwfTsRturvdvezmXMifUX5aUC\",\n      \"$identityContractNonce\": 2,\n      \"$type\": \"submittedCharter\",\n      \"$dataContractId\": \"EG7RGfV8fDTayC2FyVr8HwdpJh3fXDbVztcfE94UmN88\",\n      \"$tokenPaymentInfo\": null,\n      \"$entropy\": \"wWU1RfVpifKwkeCpjdgyFa8c7DbwxvAbInZfR8NDX+c=\",\n      \"description\": \"This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam and abuse on the target contract. This team hides spam\",\n      \"moderatorsShare\": 60,\n      \"reasons\": [\n        \"BAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQ=\"\n      ],\n      \"rewardSplit\": {\n        \"leader\": 40,\n        \"equal\": 30,\n        \"actions\": 30\n      },\n      \"targetContractId\": \"SuHV5fvbJkEssKHcCrFM0VsezzdpDQk59zp5Npq6LSY=\",\n      \"$prefundedVotingBalance\": null\n    }\n  ],\n  \"userFeeIncrease\": 0,\n  \"signaturePublicKeyId\": 0,\n  \"signature\": \"\"\n}",
    "descriptionComplete": false,
    "userFeeIncrease": 0
  }
};
