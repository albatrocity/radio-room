terraform {
  # S3 state locking without DynamoDB (use_lockfile)
  required_version = ">= 1.10"

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 5.0"
    }
    netlify = {
      source  = "netlify/netlify"
      version = "~> 0.4"
    }
  }

  # bucket and profile come from backend.hcl (see README)
  backend "s3" {
    key          = "infra/sites/terraform.tfstate"
    region       = "us-east-1"
    encrypt      = true
    use_lockfile = true
  }
}

provider "aws" {
  region  = var.aws_region
  profile = var.aws_profile
  default_tags {
    tags = {
      Project   = "listening-room"
      Component = "static-sites"
      ManagedBy = "terraform"
    }
  }
}

provider "netlify" {
  token = var.netlify_api_token
}

data "aws_caller_identity" "current" {}
