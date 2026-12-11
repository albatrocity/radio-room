locals {
  cdn_hostname    = "${var.cdn_subdomain}.${var.domain}"
  netlify_zone_id = coalesce(var.netlify_dns_zone_id, one(data.netlify_dns_zone.primary[*].id))
  logo_key        = "assets/logo.png"
}

# ---------------------------------------------------------------------------
# Netlify DNS zone lookup (skipped when netlify_dns_zone_id is provided)
# ---------------------------------------------------------------------------

data "netlify_dns_zone" "primary" {
  count = var.netlify_dns_zone_id == null ? 1 : 0
  name  = var.domain
}

# ---------------------------------------------------------------------------
# Private S3 bucket (CloudFront-only reads; browser PUTs via presigned URL)
# ---------------------------------------------------------------------------

resource "aws_s3_bucket" "assets" {
  bucket = var.bucket_name
}

resource "aws_s3_bucket_ownership_controls" "assets" {
  bucket = aws_s3_bucket.assets.id

  rule {
    object_ownership = "BucketOwnerEnforced"
  }
}

resource "aws_s3_bucket_public_access_block" "assets" {
  bucket = aws_s3_bucket.assets.id

  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_cors_configuration" "assets" {
  bucket = aws_s3_bucket.assets.id

  # PUT: browser presigned uploads (newsletter images, music uploads).
  cors_rule {
    allowed_headers = ["*"]
    allowed_methods = ["PUT"]
    allowed_origins = var.cors_allowed_origins
    expose_headers  = ["ETag"]
    max_age_seconds = 3000
  }

  # GET/HEAD: direct S3 reads (rare; CloudFront is the public path for assets/*).
  cors_rule {
    allowed_headers = ["*"]
    allowed_methods = ["GET", "HEAD"]
    allowed_origins = var.cors_allowed_origins
    max_age_seconds = 3000
  }
}

# Private music uploads (presigned PUT from web app; not served via CloudFront)
# Room-scoped chat/artwork under media/rooms/ expires; library covers/previews do not.
resource "aws_s3_bucket_lifecycle_configuration" "assets" {
  bucket = aws_s3_bucket.assets.id

  rule {
    id     = "expire-uploads-after-30-days"
    status = "Enabled"

    filter {
      prefix = "uploads/"
    }

    expiration {
      days = 30
    }
  }

  rule {
    id     = "expire-media-rooms-after-90-days"
    status = "Enabled"

    filter {
      prefix = "media/rooms/"
    }

    expiration {
      days = 90
    }
  }

  # Private voicemails (presigned PUT/GET; not served via CloudFront). ADR 0212.
  rule {
    id     = "expire-voicemails-after-120-days"
    status = "Enabled"

    filter {
      prefix = "voicemails/"
    }

    expiration {
      days = 120
    }
  }
}

# ---------------------------------------------------------------------------
# ACM certificate (us-east-1) + Netlify DNS validation
# ---------------------------------------------------------------------------

resource "aws_acm_certificate" "cdn" {
  domain_name       = local.cdn_hostname
  validation_method = "DNS"

  lifecycle {
    create_before_destroy = true
  }
}

resource "netlify_dns_record" "acm_validation" {
  for_each = {
    for dvo in aws_acm_certificate.cdn.domain_validation_options : dvo.domain_name => {
      name  = trimsuffix(dvo.resource_record_name, ".")
      type  = dvo.resource_record_type
      value = trimsuffix(dvo.resource_record_value, ".")
    }
  }

  zone_id  = local.netlify_zone_id
  type     = each.value.type
  hostname = each.value.name
  value    = each.value.value
}

resource "aws_acm_certificate_validation" "cdn" {
  certificate_arn = aws_acm_certificate.cdn.arn
  validation_record_fqdns = [
    for dvo in aws_acm_certificate.cdn.domain_validation_options : dvo.resource_record_name
  ]

  depends_on = [netlify_dns_record.acm_validation]
}

# ---------------------------------------------------------------------------
# CloudFront + Origin Access Control
# ---------------------------------------------------------------------------

resource "aws_cloudfront_origin_access_control" "assets" {
  name                              = "${var.bucket_name}-oac"
  description                       = "OAC for Listening Room asset CDN"
  origin_access_control_origin_type = "s3"
  signing_behavior                  = "always"
  signing_protocol                  = "sigv4"
}

data "aws_cloudfront_cache_policy" "caching_optimized" {
  name = "Managed-CachingOptimized"
}

# CORS on CDN responses so browsers can decode assets via Web Audio / fetch
# (Howler default path, canvas, etc.). Origins match S3 PUT CORS allowlist.
resource "aws_cloudfront_response_headers_policy" "assets_cors" {
  name    = "${var.bucket_name}-cors"
  comment = "CORS for Listening Room asset CDN (SFX, images)"

  cors_config {
    access_control_allow_credentials = false

    access_control_allow_headers {
      items = ["*"]
    }

    access_control_allow_methods {
      items = ["GET", "HEAD", "OPTIONS"]
    }

    access_control_allow_origins {
      items = var.cors_allowed_origins
    }

    access_control_max_age_sec = 600
    origin_override            = true
  }
}

resource "aws_cloudfront_distribution" "assets" {
  enabled         = true
  is_ipv6_enabled = true
  comment         = "Listening Room newsletter / static assets"
  aliases         = [local.cdn_hostname]
  price_class     = "PriceClass_100"

  origin {
    domain_name              = aws_s3_bucket.assets.bucket_regional_domain_name
    origin_id                = "s3-assets"
    origin_access_control_id = aws_cloudfront_origin_access_control.assets.id
  }

  default_cache_behavior {
    allowed_methods            = ["GET", "HEAD", "OPTIONS"]
    cached_methods             = ["GET", "HEAD"]
    target_origin_id           = "s3-assets"
    viewer_protocol_policy     = "redirect-to-https"
    compress                   = true
    cache_policy_id            = data.aws_cloudfront_cache_policy.caching_optimized.id
    response_headers_policy_id = aws_cloudfront_response_headers_policy.assets_cors.id
  }

  restrictions {
    geo_restriction {
      restriction_type = "none"
    }
  }

  viewer_certificate {
    acm_certificate_arn      = aws_acm_certificate_validation.cdn.certificate_arn
    ssl_support_method       = "sni-only"
    minimum_protocol_version = "TLSv1.2_2021"
  }

  depends_on = [aws_acm_certificate_validation.cdn]
}

resource "aws_s3_bucket_policy" "assets" {
  bucket = aws_s3_bucket.assets.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid       = "AllowCloudFrontServicePrincipalReadAssets"
        Effect    = "Allow"
        Principal = { Service = "cloudfront.amazonaws.com" }
        Action    = "s3:GetObject"
        Resource  = "${aws_s3_bucket.assets.arn}/assets/*"
        Condition = {
          StringEquals = {
            "AWS:SourceArn" = aws_cloudfront_distribution.assets.arn
          }
        }
      },
      {
        Sid       = "AllowCloudFrontServicePrincipalReadNewsletter"
        Effect    = "Allow"
        Principal = { Service = "cloudfront.amazonaws.com" }
        Action    = "s3:GetObject"
        Resource  = "${aws_s3_bucket.assets.arn}/newsletter/*"
        Condition = {
          StringEquals = {
            "AWS:SourceArn" = aws_cloudfront_distribution.assets.arn
          }
        }
      },
      {
        Sid       = "AllowCloudFrontServicePrincipalReadMedia"
        Effect    = "Allow"
        Principal = { Service = "cloudfront.amazonaws.com" }
        Action    = "s3:GetObject"
        Resource  = "${aws_s3_bucket.assets.arn}/media/*"
        Condition = {
          StringEquals = {
            "AWS:SourceArn" = aws_cloudfront_distribution.assets.arn
          }
        }
      },
    ]
  })

  depends_on = [
    aws_s3_bucket_public_access_block.assets,
    aws_s3_bucket_ownership_controls.assets,
  ]
}

# ---------------------------------------------------------------------------
# CDN hostname in Netlify DNS
# ---------------------------------------------------------------------------

resource "netlify_dns_record" "cdn" {
  zone_id  = local.netlify_zone_id
  type     = "CNAME"
  hostname = local.cdn_hostname
  value    = aws_cloudfront_distribution.assets.domain_name
}

# ---------------------------------------------------------------------------
# IAM: allow existing SES sender user to PutObject (presigned uploads)
# ---------------------------------------------------------------------------

data "aws_iam_user" "sender" {
  user_name = var.iam_user_name
}

resource "aws_iam_user_policy" "sender_s3_put" {
  name = "asset-cdn-s3-put"
  user = data.aws_iam_user.sender.user_name

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "PutNewsletterAssets"
        Effect   = "Allow"
        Action   = ["s3:PutObject"]
        Resource = "${aws_s3_bucket.assets.arn}/*"
      },
      {
        # HeadObject for content-addressed map art uploads from the API (ADR 0263).
        Sid      = "GetMapSiteArt"
        Effect   = "Allow"
        Action   = ["s3:GetObject"]
        Resource = "${aws_s3_bucket.assets.arn}/assets/maps/*"
      },
      {
        Sid      = "GetMediaObjects"
        Effect   = "Allow"
        Action   = ["s3:GetObject"]
        Resource = "${aws_s3_bucket.assets.arn}/media/*"
      },
      {
        # HeadObject + presigned GET for show voicemails (ADR 0212).
        Sid      = "GetVoicemailObjects"
        Effect   = "Allow"
        Action   = ["s3:GetObject"]
        Resource = "${aws_s3_bucket.assets.arn}/voicemails/*"
      },
      {
        # `aws s3 sync` of item GLBs from the production web build (ADR 0199).
        Sid      = "ListItemModels"
        Effect   = "Allow"
        Action   = ["s3:ListBucket"]
        Resource = aws_s3_bucket.assets.arn
        Condition = {
          StringLike = { "s3:prefix" = ["assets/items/*", "assets/items/"] }
        }
      },
      {
        Sid      = "InvalidateAssetCdn"
        Effect   = "Allow"
        Action   = ["cloudfront:CreateInvalidation"]
        Resource = aws_cloudfront_distribution.assets.arn
      },
    ]
  })
}

# ---------------------------------------------------------------------------
# IAM: Game Studio map designers publish Trip Map site art (ADR 0210)
# ---------------------------------------------------------------------------

resource "aws_iam_policy" "map_designer" {
  name        = "listening-room-map-designer"
  description = "Game Studio uploads content-addressed site art under assets/maps/. No delete."

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        # HeadObject authorizes as GetObject; keys are content hashes, so a put never replaces other art.
        Sid      = "PutAndHeadSiteArt"
        Effect   = "Allow"
        Action   = ["s3:PutObject", "s3:GetObject"]
        Resource = "${aws_s3_bucket.assets.arn}/assets/maps/*"
      },
      {
        # Lets HeadObject report a missing key as 404 instead of 403.
        Sid      = "ListSiteArt"
        Effect   = "Allow"
        Action   = ["s3:ListBucket"]
        Resource = aws_s3_bucket.assets.arn
        Condition = {
          StringLike = { "s3:prefix" = ["assets/maps/*", "assets/maps/"] }
        }
      },
    ]
  })
}

resource "aws_iam_group" "map_designers" {
  name = "listening-room-map-designers"
}

resource "aws_iam_group_policy_attachment" "map_designers" {
  group      = aws_iam_group.map_designers.name
  policy_arn = aws_iam_policy.map_designer.arn
}

# ---------------------------------------------------------------------------
# Seed logo (placeholder until brand PNG replaces assets/logo.png)
# ---------------------------------------------------------------------------

resource "aws_s3_object" "logo" {
  bucket       = aws_s3_bucket.assets.id
  key          = local.logo_key
  source       = "${path.module}/assets/logo.png"
  content_type = "image/png"
  etag         = filemd5("${path.module}/assets/logo.png")

  depends_on = [aws_s3_bucket_policy.assets]
}
