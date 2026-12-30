variable "aws_region" {
  description = "AWS region for S3 (ACM for CloudFront custom domains must be us-east-1)."
  type        = string
  default     = "us-east-1"

  validation {
    condition     = var.aws_region == "us-east-1"
    error_message = "aws_region must be us-east-1 so the ACM certificates can be used by CloudFront."
  }
}

variable "aws_profile" {
  description = "AWS CLI profile for SSO or credentials (e.g. lr-prod). When null, uses the default credential chain."
  type        = string
  default     = null
}

variable "domain" {
  description = "Root domain hosted on Netlify DNS (e.g. listeningroom.club)."
  type        = string
}

variable "bucket_prefix" {
  description = "Prefix for the site buckets (<prefix>-web, -scheduler, -archive). Must be globally unique."
  type        = string
  default     = "listening-room"
}

variable "github_repository" {
  description = "GitHub owner/repo that deploys web and scheduler."
  type        = string
}

variable "archive_github_repository" {
  description = "GitHub owner/repo that deploys the archive."
  type        = string
}

variable "asset_bucket_name" {
  description = "Asset CDN bucket (infra/cdn output bucket_name)."
  type        = string
  default     = "listening-room-assets"
}

variable "asset_cdn_distribution_id" {
  description = "Asset CDN distribution (infra/cdn output cloudfront_distribution_id)."
  type        = string
}

variable "dns_live" {
  description = "Which hostnames point at CloudFront. Turn each on only after removing it from its Netlify site. apex also needs web."
  type = object({
    web       = optional(bool, false)
    apex      = optional(bool, false)
    scheduler = optional(bool, false)
    archive   = optional(bool, false)
  })
  default = {}
}

variable "monthly_budget_usd" {
  description = "Account-wide monthly spend that triggers an email."
  type        = number
}

variable "budget_alert_email" {
  description = "Address that receives budget alerts."
  type        = string
}

variable "netlify_api_token" {
  description = "Netlify personal access token for DNS record management. May also set NETLIFY_API_TOKEN env var."
  type        = string
  sensitive   = true
  default     = null
}

variable "netlify_dns_zone_id" {
  description = "Optional Netlify DNS zone ID. When set, skips the lookup by domain name."
  type        = string
  default     = null
}
