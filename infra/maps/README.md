# Hosted trip maps (Terraform)

Self-contained Terraform for **maps.listeningroom.club**: private **S3** bucket, **CloudFront** SPA distribution, custom hostname via **ACM** + **Netlify DNS**, and a **GitHub Actions OIDC** deploy role ([ADR 0263](../../docs/adrs/0263-hosted-trip-maps.md)).

DNS for the root domain stays on Netlify. This stack does not create a Netlify site.

Apply [infra/cdn](../cdn/) first so `https://maps.listeningroom.club` is on the asset CDN CORS list and the API sender can `HeadObject` under `assets/maps/*`.

## What this creates

| Resource | Purpose |
|----------|---------|
| `aws_s3_bucket` (+ public access block, ownership) | Static site objects |
| `aws_acm_certificate` + validation | TLS for `maps.<domain>` (must be **us-east-1**) |
| `aws_cloudfront_origin_access_control` + distribution | CDN in front of S3; SPA 403/404 → `/index.html` |
| `netlify_dns_record` × N | ACM validation CNAME(s) + `maps` → CloudFront |
| `aws_iam_openid_connect_provider` (optional) | GitHub Actions OIDC |
| `aws_iam_role` `listening-room-maps-deploy` | Sync bucket + invalidate CloudFront |

## Prerequisites

1. **Apply [infra/cdn](../cdn/)** with `https://maps.listeningroom.club` in `cors_allowed_origins`.
2. **AWS member account** with SSO configured (`aws sso login --profile lr-prod`).
3. **Netlify DNS** hosting the domain.
4. **Terraform** 1.0+ or OpenTofu 1.0+.
5. Region must stay **`us-east-1`**.

## Quick start

```bash
cd infra/maps
cp terraform.tfvars.example terraform.tfvars
# Edit terraform.tfvars (domain, bucket_name, github_repository)

export TF_VAR_netlify_api_token="nfp_..."
aws sso login --profile lr-prod
terraform init
terraform plan
terraform apply
```

After apply:

```bash
# Heroku / API
heroku config:set MAPS_URL=https://maps.listeningroom.club -a <api-app>

# GitHub Actions (repository or environment secrets/vars)
# MAPS_DEPLOY_ROLE_ARN=<terraform output maps_deploy_role_arn>
# MAPS_S3_BUCKET=<terraform output bucket_name>
# MAPS_CLOUDFRONT_DISTRIBUTION_ID=<terraform output cloudfront_distribution_id>
# AWS_REGION=us-east-1
```

## Deploy

[.github/workflows/deploy-maps.yml](../../.github/workflows/deploy-maps.yml) builds Game Studio with `VITE_STUDIO_MODE=maps` and syncs the bucket via OIDC.

Create a GitHub Actions environment named **`maps`** with secrets:

| Secret | Source |
|--------|--------|
| `MAPS_DEPLOY_ROLE_ARN` | `terraform output -raw maps_deploy_role_arn` |
| `MAPS_S3_BUCKET` | `terraform output -raw bucket_name` |
| `MAPS_CLOUDFRONT_DISTRIBUTION_ID` | `terraform output -raw cloudfront_distribution_id` |

Optional variable: `AWS_REGION` (workflow defaults to `us-east-1`).

### Database

After the API has `MAPS_URL` and migration `0015_trip_map` has run:

```bash
DATABASE_URL=… UPDATED_BY=<admin-user-id> npx tsx scripts/import-hosted-trip-maps.ts
```

That upserts `apps/game-studio/maps/*.json` into `trip_map`. Re-running is safe. Rooms still load maps by pasting JSON. Show segments may also attach a hosted map id ([0266](../../docs/adrs/0266-show-segment-trip-map.md)).

### Local Docker

`docker compose up maps` runs the same SPA mode as production (`VITE_STUDIO_MODE=maps`) at **http://127.0.0.1:8006**, talking to the local API’s `/api/maps`. Compose sets `MAPS_URL` on the API for auth CORS. This is separate from `make game-studio` (**8005**), which still saves JSON under `apps/game-studio/maps/`.
