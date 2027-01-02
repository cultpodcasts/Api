/**
 * Auth0 post-login action "User-Roles", one per tenant. Managed by Terraform (cultpodcasts/Api#549): edit it here,
 * not in the dashboard, or the next apply puts this back.
 */
exports.onExecutePostLogin = async (event, api) => {
  const namespace = 'https://api.cultpodcasts.com';
  if (event.authorization) {
    api.idToken.setCustomClaim(`${namespace}/roles`, event.authorization.roles);
    api.accessToken.setCustomClaim(`${namespace}/roles`, event.authorization.roles);
  }

  // The supervisors of a supervised curator. Azure reads this claim (DiscoveryPermissions.SupervisorsClaim);
  // without it any supervisor may review.
  const supervisorIds = event.user.app_metadata?.supervisorIds;
  if (Array.isArray(supervisorIds) && supervisorIds.length > 0 && supervisorIds.every((id) => typeof id === 'string')) {
    api.accessToken.setCustomClaim(`${namespace}/supervisors`, supervisorIds);
  }

  // The name Jon sets for a curator, shown on the Discovery review page (cultpodcasts/Api#623). Only
  // app_metadata, which the user cannot edit: never the account name, nickname or email.
  const displayName = event.user.app_metadata?.displayName;
  if (typeof displayName === 'string' && displayName.trim() !== '') {
    api.accessToken.setCustomClaim(`${namespace}/display_name`, displayName.trim());
  }
};
