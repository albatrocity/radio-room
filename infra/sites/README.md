# Static sites (Terraform)

Hosting for the public static sites on private **S3** + **CloudFront** ([ADR 0297](../../docs/adrs/0297-static-sites-on-s3-and-cloudfront.md)):

| Site | Hostname | Deployed by |
|------|----------|-------------|
| web | `www.listeningroom.club`, plus the root domain, which redirects to it | [deploy-web.yml](../../.github/workflows/deploy-web.yml) |
| scheduler | `scheduler.listeningroom.club` | [deploy-scheduler.yml](../../.github/workflows/deploy-scheduler.yml) |
| archive | `archive.listeningroom.club` | `deploy.yml` in the `listening-room-archives` repo |

DNS for the domain stays on Netlify DNS. **Do not delete the Netlify account or its DNS zone.** `maps` and `cdn` have their own stacks.

`modules/static-site` creates one site: bucket, certificate, distribution, security headers, DNS records and GitHub deploy role. The stack also creates an account-wide budget alert by email. The alert warns; it does not stop spending.

## Prerequisites

- [infra/cdn](../cdn/) and [infra/maps](../maps/) applied. This stack uses the asset bucket and the GitHub OIDC provider they created.
- Terraform 1.10+ and `aws sso login --profile lr-prod`.

## First-time setup

State lives in S3, so create its bucket once:

```bash
export AWS_PROFILE=lr-prod BUCKET=listening-room-terraform-state
aws s3api create-bucket --bucket "$BUCKET" --region us-east-1
aws s3api put-bucket-versioning --bucket "$BUCKET" --versioning-configuration Status=Enabled
aws s3api put-public-access-block --bucket "$BUCKET" --public-access-block-configuration \
  BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true
```

Then:

```bash
cd infra/sites
cp backend.hcl.example backend.hcl
cp terraform.tfvars.example terraform.tfvars   # fill in
export TF_VAR_netlify_api_token="nfp_..."
terraform init -backend-config=backend.hcl
terraform plan
terraform apply
```

Copy `terraform output deploy_variables` into GitHub Actions **variables** (none are secret):

- `web` and `scheduler`: environments of the same name in this repo, limited to the `main` branch.
- `archive`: repository variables in the archive repo. It is private, and environments there need a paid GitHub plan, so its role trusts the `main` branch instead.

Do this before the workflows reach `main`; their first push deploys.

## Cutover

Test a site before its DNS moves:

```bash
curl -sI https://www.listeningroom.club/ --connect-to "::<cloudfront domain>:443"
```

Then, for one site at a time and never on a show day:

1. Remove the hostname from its Netlify site, and check that its `NETLIFY` record is gone from the DNS zone.
2. Set the site to `true` in `dns_live` and apply straight away.

Resolvers may cache the missing record for up to an hour (the zone's SOA minimum), so keep the gap between the two steps short.

To roll back, set `dns_live` to `false`, apply, and add the hostname back to the Netlify site.

## Day to day

- **Deploy:** merge to `main`, or run the workflow by hand.
- **Roll back a deploy:** re-run the last good workflow run.
- **Old files:** deploys never delete, so tabs opened before a deploy keep working. Storage grows by a few MB per deploy.
- **Archive redirects** live in `functions/archive.js`; apply after editing. Test with `node --test infra/sites/functions/functions.test.mjs`.
