locals {
  hostnames = compact([var.hostname, var.apex_hostname])
  fallback = var.fallback == "spa" ? {
    path = "/index.html"
    code = 200
    } : {
    path = "/404.html"
    code = 404
  }
}

# ---------------------------------------------------------------------------
# Private S3 bucket (CloudFront-only reads; deploy role writes)
# ---------------------------------------------------------------------------

resource "aws_s3_bucket" "site" {
  bucket = var.bucket_name
}

resource "aws_s3_bucket_ownership_controls" "site" {
  bucket = aws_s3_bucket.site.id

  rule {
    object_ownership = "BucketOwnerEnforced"
  }
}

resource "aws_s3_bucket_public_access_block" "site" {
  bucket = aws_s3_bucket.site.id

  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

# ---------------------------------------------------------------------------
# ACM certificate (us-east-1) + Netlify DNS validation
# ---------------------------------------------------------------------------

resource "aws_acm_certificate" "site" {
  domain_name               = var.hostname
  subject_alternative_names = var.apex_hostname == null ? [] : [var.apex_hostname]
  validation_method         = "DNS"

  lifecycle {
    create_before_destroy = true
  }
}

resource "netlify_dns_record" "acm_validation" {
  for_each = {
    for dvo in aws_acm_certificate.site.domain_validation_options : dvo.domain_name => {
      name  = trimsuffix(dvo.resource_record_name, ".")
      type  = dvo.resource_record_type
      value = trimsuffix(dvo.resource_record_value, ".")
    }
  }

  zone_id  = var.netlify_zone_id
  type     = each.value.type
  hostname = each.value.name
  value    = each.value.value
}

resource "aws_acm_certificate_validation" "site" {
  certificate_arn = aws_acm_certificate.site.arn
  validation_record_fqdns = [
    for dvo in aws_acm_certificate.site.domain_validation_options : dvo.resource_record_name
  ]

  depends_on = [netlify_dns_record.acm_validation]
}

# ---------------------------------------------------------------------------
# CloudFront
# ---------------------------------------------------------------------------

resource "aws_cloudfront_origin_access_control" "site" {
  name                              = "${var.bucket_name}-oac"
  description                       = "OAC for the Listening Room ${var.name} site"
  origin_access_control_origin_type = "s3"
  signing_behavior                  = "always"
  signing_protocol                  = "sigv4"
}

data "aws_cloudfront_cache_policy" "caching_optimized" {
  name = "Managed-CachingOptimized"
}

resource "aws_cloudfront_response_headers_policy" "site" {
  name    = "${var.bucket_name}-security"
  comment = "Security headers for the Listening Room ${var.name} site"

  security_headers_config {
    strict_transport_security {
      access_control_max_age_sec = 31536000
      override                   = true
    }

    content_type_options {
      override = true
    }

    referrer_policy {
      referrer_policy = "strict-origin-when-cross-origin"
      override        = true
    }

    dynamic "frame_options" {
      for_each = var.deny_framing ? [1] : []
      content {
        frame_option = "DENY"
        override     = true
      }
    }

    dynamic "xss_protection" {
      for_each = var.deny_framing ? [1] : []
      content {
        protection = true
        mode_block = true
        override   = true
      }
    }
  }
}

resource "aws_cloudfront_function" "viewer_request" {
  count = var.viewer_request_code == null ? 0 : 1

  name    = "${var.bucket_name}-viewer-request"
  runtime = "cloudfront-js-2.0"
  comment = "Redirects and clean URLs for the ${var.name} site"
  code    = var.viewer_request_code
  publish = true
}

resource "aws_cloudfront_distribution" "site" {
  enabled             = true
  is_ipv6_enabled     = true
  http_version        = "http2and3"
  comment             = "Listening Room ${var.name} site (ADR 0297)"
  aliases             = local.hostnames
  price_class         = "PriceClass_100"
  default_root_object = "index.html"

  origin {
    domain_name              = aws_s3_bucket.site.bucket_regional_domain_name
    origin_id                = "s3-${var.name}"
    origin_access_control_id = aws_cloudfront_origin_access_control.site.id
  }

  default_cache_behavior {
    allowed_methods            = ["GET", "HEAD", "OPTIONS"]
    cached_methods             = ["GET", "HEAD"]
    target_origin_id           = "s3-${var.name}"
    viewer_protocol_policy     = "redirect-to-https"
    compress                   = true
    cache_policy_id            = data.aws_cloudfront_cache_policy.caching_optimized.id
    response_headers_policy_id = aws_cloudfront_response_headers_policy.site.id

    dynamic "function_association" {
      for_each = aws_cloudfront_function.viewer_request
      content {
        event_type   = "viewer-request"
        function_arn = function_association.value.arn
      }
    }
  }

  # A private bucket answers 403 for a missing key.
  dynamic "custom_error_response" {
    for_each = [403, 404]
    content {
      error_code            = custom_error_response.value
      response_code         = local.fallback.code
      response_page_path    = local.fallback.path
      error_caching_min_ttl = 0
    }
  }

  restrictions {
    geo_restriction {
      restriction_type = "none"
    }
  }

  viewer_certificate {
    acm_certificate_arn      = aws_acm_certificate_validation.site.certificate_arn
    ssl_support_method       = "sni-only"
    minimum_protocol_version = "TLSv1.2_2021"
  }
}

resource "aws_s3_bucket_policy" "site" {
  bucket = aws_s3_bucket.site.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid       = "AllowCloudFrontServicePrincipalRead"
        Effect    = "Allow"
        Principal = { Service = "cloudfront.amazonaws.com" }
        Action    = "s3:GetObject"
        Resource  = "${aws_s3_bucket.site.arn}/*"
        Condition = {
          StringEquals = {
            "AWS:SourceArn" = aws_cloudfront_distribution.site.arn
          }
        }
      },
    ]
  })

  depends_on = [
    aws_s3_bucket_public_access_block.site,
    aws_s3_bucket_ownership_controls.site,
  ]
}

# ---------------------------------------------------------------------------
# Public DNS (cutover switch)
# ---------------------------------------------------------------------------

resource "netlify_dns_record" "site" {
  count = var.dns_live ? 1 : 0

  zone_id  = var.netlify_zone_id
  type     = "CNAME"
  hostname = var.hostname
  value    = aws_cloudfront_distribution.site.domain_name
}

# A CNAME is not allowed at the root of a zone.
resource "netlify_dns_record" "apex" {
  count = var.dns_live && var.apex_dns_live && var.apex_hostname != null ? 1 : 0

  zone_id  = var.netlify_zone_id
  type     = "ALIAS"
  hostname = var.apex_hostname
  value    = aws_cloudfront_distribution.site.domain_name
}

# ---------------------------------------------------------------------------
# GitHub Actions OIDC deploy role
# ---------------------------------------------------------------------------

resource "aws_iam_role" "deploy" {
  name = "listening-room-${var.name}-deploy"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect    = "Allow"
        Action    = "sts:AssumeRoleWithWebIdentity"
        Principal = { Federated = var.github_oidc_provider_arn }
        Condition = {
          StringEquals = {
            "token.actions.githubusercontent.com:aud" = "sts.amazonaws.com"
            "token.actions.githubusercontent.com:sub" = var.github_subject
          }
        }
      },
    ]
  })
}

# No s3:DeleteObject: deploys leave old hashed files in place for tabs opened before the deploy.
resource "aws_iam_role_policy" "deploy" {
  name = "static-deploy"
  role = aws_iam_role.deploy.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "WriteSiteFiles"
        Effect   = "Allow"
        Action   = ["s3:PutObject"]
        Resource = "${aws_s3_bucket.site.arn}/*"
      },
      {
        Sid      = "ListSiteBucket"
        Effect   = "Allow"
        Action   = ["s3:ListBucket"]
        Resource = aws_s3_bucket.site.arn
      },
      {
        Sid      = "InvalidateSite"
        Effect   = "Allow"
        Action   = ["cloudfront:CreateInvalidation"]
        Resource = aws_cloudfront_distribution.site.arn
      },
    ]
  })
}
