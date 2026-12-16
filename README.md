# Shared masternode payout change after an Activity abandon

| Capture | Source revision |
| --- | --- |
| Before | `f14677eb73f735f6db04e22e7477d516161af382` |
| After | `e47457e08c11ce5ad9696b947e64ad80f9e2ce4f` |

Playwright Chromium at 1280 × 820, using the same synthetic testnet wallet, Masternode 4 and payout-change fee coin on both revisions. The fixture supplies the operation and coin states exercised by the Rust regression.

In progress still offers Send again before the fix. After the fix it reads Abandoned and only offers Open in Activity. Coin selection shows the same fee coin locked in the first capture and selected in the second. The capture stops at coin selection.
