variable "name" {
  description = "Short site name, used in resource names (e.g. web)."
  type        = string
}

variable "bucket_name" {
  description = "Globally unique S3 bucket name."
  type        = string
}

variable "hostname" {
  description = "Canonical hostname (e.g. www.listeningroom.club)."
  type        = string
}

variable "apex_hostname" {
  description = "Root domain this site also answers for. Null when it serves only its own hostname."
  type        = string
  default     = null
}

variable "apex_dns_live" {
  description = "Create the ALIAS record for apex_hostname. Needs dns_live."
  type        = bool
  default     = false
}

variable "dns_live" {
  description = "Point public DNS at CloudFront. Keep false until the hostname is removed from its Netlify site."
  type        = bool
}

variable "netlify_zone_id" {
  type = string
}

variable "fallback" {
  description = "spa: missing files serve /index.html with 200. static: missing files serve /404.html with 404."
  type        = string

  validation {
    condition     = contains(["spa", "static"], var.fallback)
    error_message = "fallback must be spa or static."
  }
}

variable "deny_framing" {
  description = "Send X-Frame-Options: DENY and X-XSS-Protection."
  type        = bool
}

variable "viewer_request_code" {
  description = "CloudFront Function source for viewer requests, or null for none."
  type        = string
  default     = null
}

variable "github_oidc_provider_arn" {
  type = string
}

variable "github_subject" {
  description = "Exact OIDC subject allowed to deploy (repo:<owner>/<repo>:environment:<name> or :ref:refs/heads/main)."
  type        = string
}
