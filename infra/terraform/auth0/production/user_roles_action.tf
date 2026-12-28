# The PRODUCTION tenant's existing post-login action (cultpodcasts/Api#549). See ../modules/user-roles-action.
module "user_roles_action" {
  source = "../modules/user-roles-action"
}

import {
  to = module.user_roles_action.auth0_action.user_roles
  id = "4721c7a5-c6f8-46b9-8ef1-8abba06f4b97"
}
