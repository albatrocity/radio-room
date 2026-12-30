locals {
  netlify_zone_id = coalesce(var.netlify_dns_zone_id, one(data.netlify_dns_zone.primary[*].id))
  www_hostname    = "www.${var.domain}"
}

data "netlify_dns_zone" "primary" {
  count = var.netlify_dns_zone_id == null ? 1 : 0
  name  = var.domain
}

# Created by infra/maps; an account can hold only one provider per URL.
data "aws_iam_openid_connect_provider" "github" {
  url = "https://token.actions.githubusercontent.com"
}

module "web" {
  source = "./modules/static-site"

  name          = "web"
  bucket_name   = "${var.bucket_prefix}-web"
  hostname      = local.www_hostname
  apex_hostname = var.domain
  fallback      = "spa"
  deny_framing  = true
  dns_live      = var.dns_live.web
  apex_dns_live = var.dns_live.apex
  viewer_request_code = replace(
    replace(file("${path.module}/functions/web.js"), "__APEX__", var.domain),
    "__CANONICAL__", local.www_hostname,
  )

  netlify_zone_id          = local.netlify_zone_id
  github_oidc_provider_arn = data.aws_iam_openid_connect_provider.github.arn
  github_subject           = "repo:${var.github_repository}:environment:web"
}

module "scheduler" {
  source = "./modules/static-site"

  name         = "scheduler"
  bucket_name  = "${var.bucket_prefix}-scheduler"
  hostname     = "scheduler.${var.domain}"
  fallback     = "spa"
  deny_framing = true
  dns_live     = var.dns_live.scheduler

  netlify_zone_id          = local.netlify_zone_id
  github_oidc_provider_arn = data.aws_iam_openid_connect_provider.github.arn
  github_subject           = "repo:${var.github_repository}:environment:scheduler"
}

module "archive" {
  source = "./modules/static-site"

  name                = "archive"
  bucket_name         = "${var.bucket_prefix}-archive"
  hostname            = "archive.${var.domain}"
  fallback            = "static"
  deny_framing        = false
  dns_live            = var.dns_live.archive
  viewer_request_code = file("${path.module}/functions/archive.js")

  netlify_zone_id          = local.netlify_zone_id
  github_oidc_provider_arn = data.aws_iam_openid_connect_provider.github.arn
  # The archive repo is private, and GitHub environments there need a paid plan, so trust its main branch.
  github_subject = "repo:${var.archive_github_repository}:ref:refs/heads/main"
}

# ---------------------------------------------------------------------------
# Web deploys also publish item GLBs to the asset CDN (ADR 0199)
# ---------------------------------------------------------------------------

resource "aws_iam_role_policy" "web_item_models" {
  name = "publish-item-models"
  role = module.web.deploy_role_name

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "PutItemModels"
        Effect   = "Allow"
        Action   = ["s3:PutObject"]
        Resource = "arn:aws:s3:::${var.asset_bucket_name}/assets/items/*"
      },
      {
        Sid      = "ListItemModels"
        Effect   = "Allow"
        Action   = ["s3:ListBucket"]
        Resource = "arn:aws:s3:::${var.asset_bucket_name}"
        Condition = {
          StringLike = { "s3:prefix" = ["assets/items/*", "assets/items/"] }
        }
      },
      {
        Sid      = "InvalidateAssetCdn"
        Effect   = "Allow"
        Action   = ["cloudfront:CreateInvalidation"]
        Resource = "arn:aws:cloudfront::${data.aws_caller_identity.current.account_id}:distribution/${var.asset_cdn_distribution_id}"
      },
    ]
  })
}

# ---------------------------------------------------------------------------
# Spend alert for the whole account. It warns; it does not stop spending.
# ---------------------------------------------------------------------------

resource "aws_budgets_budget" "monthly" {
  name         = "listening-room-monthly"
  budget_type  = "COST"
  limit_amount = tostring(var.monthly_budget_usd)
  limit_unit   = "USD"
  time_unit    = "MONTHLY"

  dynamic "notification" {
    for_each = ["ACTUAL", "FORECASTED"]
    content {
      comparison_operator        = "GREATER_THAN"
      threshold                  = 100
      threshold_type             = "PERCENTAGE"
      notification_type          = notification.value
      subscriber_email_addresses = [var.budget_alert_email]
    }
  }
}
