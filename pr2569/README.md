# PR 2569: the Dash wallet pays a username who publishes only a Shielded address

- Before: the exact base, main at `4082fdec872058ee38fd3ae302cc0b010f1c812e`.
- After: the pull request head `ff9c677a36e58b3ee4c23e0e55d8fb1e851d5249`.
- Both from the renderer's fixture backend, scenario `dashpay-registered` (testnet), with the fixture user `@mallory` set to publish a Shielded address only and this wallet's Shielded balance set to zero. Fixture data only.
- Window: Chromium 1280x820. Phone: the compact layout, Android (Chromium, 360x740) and iPhone (WebKit, 390x844). All in the pinned Playwright image.

| File | State |
|---|---|
| `form-{light,dark}.png` | Send with the username picked and the Dash wallet in From |
| `held-{light,dark}.png` | the same, with an earlier Shielded payment unresolved (before: no difference from `form`) |
| `review-{light,dark}.png` | after only: the review of the payment |
| `sent-{light,dark}.png` | after only: the sent result |
| `offer-{light,dark}.png` | after only: the contact request offered when the sent payment is dismissed |
| `phone-{android,iphone}-{form,held,review}-{light,dark}.png` | the same states on a phone (review: after only) |
