# UI proof: persist gift card logins

- Base (`before`): `f707df3bd97314da7c47cb27c3a44539a4b832f5` (`origin/main`)
- Head (`after`): `be0fac0765238e1b7f0f987f67a829c23955fa34` (`t3/persist-gift-card-login`)
- Environment: Playwright Chromium (`1280x820`, `en-US`, fixture wallet, `network=mainnet`)
- State: Accounts sheet opened after CTX transiently fell back to `canSignIn` and recovered on the backend.
