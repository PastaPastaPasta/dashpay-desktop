# Candidate update feed

`candidate/latest.json` is what DashPay Desktop reads when "Get release candidates" is on. The Release workflow writes
it for each new release candidate. Don't edit it by hand, and don't delete this branch: publishing a candidate fails
without it. See `docs/release/updater.md` on `main`.
