# Token from TF_VAR_cloudflare_api_token: TF_PLAN_CLOUDFLARE_API_TOKEN (read) for plans and the cloudflare-production
# environment secret TF_APPLY_CLOUDFLARE_API_TOKEN (edit) for apply. Never written to a file.
provider "cloudflare" {
  api_token = var.cloudflare_api_token
}
