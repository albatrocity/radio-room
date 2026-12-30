output "deploy_variables" {
  description = "GitHub Actions variables per site."
  value = {
    web = merge(module.web.deploy, {
      ASSET_S3_BUCKET           = var.asset_bucket_name
      ASSET_CDN_DISTRIBUTION_ID = var.asset_cdn_distribution_id
    })
    scheduler = module.scheduler.deploy
    archive   = module.archive.deploy
  }
}

output "cloudfront_domains" {
  description = "Distribution hostnames, for testing before DNS cutover."
  value = {
    web       = module.web.cloudfront_domain
    scheduler = module.scheduler.cloudfront_domain
    archive   = module.archive.cloudfront_domain
  }
}
