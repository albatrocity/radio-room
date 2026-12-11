output "bucket_name" {
  description = "S3 bucket name for the maps static site."
  value       = aws_s3_bucket.maps.id
}

output "maps_hostname" {
  description = "Custom maps hostname (e.g. maps.listeningroom.club)."
  value       = local.maps_hostname
}

output "maps_base_url" {
  description = "HTTPS base URL for MAPS_URL (no trailing slash)."
  value       = "https://${local.maps_hostname}"
}

output "cloudfront_distribution_id" {
  description = "CloudFront distribution ID (for cache invalidations)."
  value       = aws_cloudfront_distribution.maps.id
}

output "maps_deploy_role_arn" {
  description = "IAM role ARN for GitHub Actions OIDC deploy."
  value       = aws_iam_role.maps_deploy.arn
}

output "heroku_env_snippet" {
  description = "Copy into Heroku config vars after apply."
  value       = <<-EOT
    MAPS_URL=https://${local.maps_hostname}
  EOT
}
