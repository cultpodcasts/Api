# The STAGING tenant's existing post-login action (cultpodcasts/Api#549). See ../modules/user-roles-action.
module "user_roles_action" {
  source = "../modules/user-roles-action"
}

import {
  to = module.user_roles_action.auth0_action.user_roles
  id = "3f19a2b6-c47b-4b5a-a44e-c710a6412a28"
}
