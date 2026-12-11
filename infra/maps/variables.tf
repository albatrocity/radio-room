variable "aws_region" {
  description = "AWS region for S3 (ACM for CloudFront custom domains must be us-east-1)."
  type        = string
  default     = "us-east-1"

  validation {
    condition     = var.aws_region == "us-east-1"
    error_message = "aws_region must be us-east-1 so the ACM certificate can be used by CloudFront."
  }
}

variable "aws_profile" {
  description = "AWS CLI profile for SSO or credentials (e.g. lr-prod). When null, uses the default credential chain."
  type        = string
  default     = null
}

variable "domain" {
  description = "Root domain for Netlify DNS zone lookup and maps hostname (e.g. listeningroom.club)."
  type        = string
}

variable "maps_subdomain" {
  description = "Maps app subdomain prefix (creates maps.example.com when domain is example.com)."
  type        = string
  default     = "maps"
}

variable "bucket_name" {
  description = "S3 bucket name for the static maps site. Must be globally unique."
  type        = string
  default     = "listening-room-maps"
}

variable "github_repository" {
  description = "GitHub org/repo allowed to assume the deploy role via OIDC (e.g. your-org/radio-room)."
  type        = string
}

variable "github_oidc_provider_arn" {
  description = "Existing GitHub Actions OIDC provider ARN. When null, this stack creates one."
  type        = string
  default     = null
}

variable "netlify_api_token" {
  description = "Netlify personal access token for DNS record management. May also set NETLIFY_API_TOKEN env var."
  type        = string
  sensitive   = true
  default     = null
}

variable "netlify_dns_zone_id" {
  description = "Optional Netlify DNS zone ID. When set, skips netlify_dns_zone data source lookup by domain name."
  type        = string
  default     = null
}
