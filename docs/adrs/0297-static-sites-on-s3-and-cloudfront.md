# 0297. Web, scheduler and archive on S3 and CloudFront

**Date:** 2026-12-30
**Status:** Accepted

## Context

The web app, the scheduler and the archive (a separate SvelteKit repo) were built and hosted by Netlify. Each build installs the whole monorepo, which uses up the plan's build minutes. Hosted trip maps already run on S3 and CloudFront with GitHub Actions deploys ([0263](0263-hosted-trip-maps.md)), and that ADR named the stack as the pattern the others could follow.

Alternatives considered:

- **AWS Amplify Hosting.** Closest to Netlify, with previews, but bills for build minutes and transfer.
- **Moving DNS to Route 53.** About $0.50 a month, but means copying mail, SES, API and stream records, changing nameservers, and reworking the `cdn`, `maps` and `ses` stacks.
- **One distribution for all three sites.** Saves nothing, since distributions are free, and ties their error handling and deploys together.

## Decision

1. **One Terraform stack, `infra/sites`,** with a `static-site` module used once per site: private bucket, CloudFront distribution, ACM certificate, security headers, and a deploy role. `infra/maps` is unchanged.
2. **DNS stays on Netlify DNS.** Only hosting and builds leave Netlify. A `dns_live` switch per hostname allows testing before cutover.
3. **GitHub Actions deploys from `main`** through one reusable workflow. Each role trusts one GitHub environment, or for the private archive repo, its `main` branch. There are no deploy previews.
4. **Deploys never delete old files.** Hashed files upload first and HTML last. A listener whose tab was open before a deploy can still lazy-load its chunks. The deploy roles have no `s3:DeleteObject`.
5. **Web and scheduler are SPAs:** a missing file serves `/index.html` with 200. **The archive is fully prerendered** (`adapter-static`): a CloudFront Function maps clean URLs to `.html` files, and a missing page is a real 404.
6. **The root domain redirects to `www`** in a CloudFront Function on the web distribution.
7. **Item models publish from the web workflow** with its deploy role instead of the long-lived `ASSET_SYNC_*` keys. This amends [0199](0199-item-models-and-lore.md) §5.
8. **State for this stack is in a versioned S3 bucket,** and an AWS budget emails when account spend passes a set amount.

## Consequences

- Hosting costs cents a month while traffic stays in CloudFront's free tier, which the whole AWS account shares. There is no hard spending cap; the budget only warns.
- No CORS, OAuth or Heroku changes, because no origin changes.
- Rolling back means re-running an earlier workflow run, not a one-click publish. Deploys depend on GitHub Actions.
- `PriceClass_100` serves from North America, Europe and Israel. Listeners elsewhere may see slower first loads.
- The Netlify account must stay for DNS.

## See also

- [infra/sites/README.md](../../infra/sites/README.md) — setup, cutover and rollback
- [0263](0263-hosted-trip-maps.md) — the pattern this follows
- [0121](0121-installable-web-app-no-service-worker.md) — repeat visits rely on hashed-asset cache headers, which this keeps
