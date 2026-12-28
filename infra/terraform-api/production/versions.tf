terraform {
  required_version = ">= 1.7.0"

  # HCP Terraform stores and locks state only. The workspace must use Execution Mode: Local, so plan and apply run on
  # the GitHub runner and the plan guard can read the saved plan.
  cloud {
    organization = "cultpodcasts"

    workspaces {
      name = "cultpodcasts-api-d1"
    }
  }

  required_providers {
    cloudflare = {
      source  = "cloudflare/cloudflare"
      version = "~> 5.22"
    }
  }
}
