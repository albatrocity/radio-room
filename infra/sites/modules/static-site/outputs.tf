output "deploy" {
  description = "GitHub Actions variables for this site."
  value = {
    DEPLOY_ROLE_ARN            = aws_iam_role.deploy.arn
    S3_BUCKET                  = aws_s3_bucket.site.id
    CLOUDFRONT_DISTRIBUTION_ID = aws_cloudfront_distribution.site.id
  }
}

output "cloudfront_domain" {
  description = "Distribution hostname, for testing before DNS points at it."
  value       = aws_cloudfront_distribution.site.domain_name
}

output "deploy_role_name" {
  value = aws_iam_role.deploy.name
}
