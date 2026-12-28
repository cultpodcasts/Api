# The EXISTING post-login action of the tenant (cultpodcasts/Api#549). Each root imports it by id: it is never
# created (the Free plan caps a tenant at 5 actions) and never deleted. Its binding to the post-login trigger is
# NOT managed here, so the order of the trigger's actions stays as it is in the tenant.
resource "auth0_action" "user_roles" {
  name = "User-Roles"
  # Auth0's recommended runtime (the page "Migrate from Node 18 to Node 22"). Node 18 is deprecated.
  runtime = "node22"
  # Deploying a bound action makes the new version live for every login at once.
  deploy = true
  # LF, so a plan from a Windows checkout does not differ from CI's.
  code = replace(file("${path.module}/user-roles.js"), "\r\n", "\n")

  supported_triggers {
    id      = "post-login"
    version = "v3"
  }

  lifecycle {
    prevent_destroy = true
  }
}
