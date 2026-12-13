#!/usr/bin/env bash
# Does this change touch the search stack's Terraform? (Api#367)
#
# The HCP Terraform jobs and steps of search-stack.yml run only when it does, so an HCP outage
# cannot fail a PR that changes no Terraform. "Touches Terraform" means a changed file under
# infra/terraform/** (the Auth0 stacks have their own workflow, and Markdown is documentation)
# or the workflow file itself, the same set the `paths:` filter treats as search-stack triggers.
#
# Fail-safe: when the changed files cannot be worked out (unknown or all-zero base, shallow
# history, a git error) the answer is true, i.e. the full Terraform chain runs, as before.
# A manual run is always true: it exists for the first apply and for rebuilds from scratch.
#
# Writes terraform=true|false to $GITHUB_OUTPUT (when set) and stdout.
# Usage: detect-terraform-change.sh <event-name> <base-sha> <head-sha>
#   pull_request: git diff base...head (merge base)    push: git diff before..after
set -uo pipefail
usage="usage: detect-terraform-change.sh <event-name> <base-sha> <head-sha>"
event="${1:?$usage}"
base="${2-}"
head="${3-}"

is_terraform_path() {
  case "$1" in
    *.md) return 1 ;;
    infra/terraform/auth0/* | infra/terraform/modules/auth0-search-index-writer/* | infra/terraform/modules/auth0-mcp-read/*) return 1 ;;
    infra/terraform/* | .github/workflows/search-stack.yml) return 0 ;;
    *) return 1 ;;
  esac
}

emit() {
  echo "terraform=$1"
  if [ -n "${GITHUB_OUTPUT:-}" ]; then echo "terraform=$1" >> "$GITHUB_OUTPUT"; fi
  exit 0
}

if [ "$event" = "workflow_dispatch" ]; then
  echo "Manual run: treated as a Terraform change." >&2
  emit true
fi
if [[ -z "$base" || "$base" =~ ^0+$ ]] || ! git cat-file -e "${base}^{commit}" 2>/dev/null || ! git cat-file -e "${head}^{commit}" 2>/dev/null; then
  echo "::notice title=Search stack::Base commit unknown, so every change is treated as touching Terraform." >&2
  emit true
fi
if [ "$event" = "pull_request" ]; then
  range="$base...$head"
else
  range="$base..$head"
fi
# --no-renames: a rename is a delete of the old path plus an add of the new one. Without it only the
# NEW path is listed, so moving a Terraform file out of infra/terraform (or into an excluded folder)
# would read as "no Terraform change".
if ! files="$(git diff --no-renames --name-only "$range" 2>/dev/null)"; then
  echo "::notice title=Search stack::Could not list the changed files for $range, so the change is treated as touching Terraform." >&2
  emit true
fi
while IFS= read -r file; do
  [ -n "$file" ] || continue
  if is_terraform_path "$file"; then
    echo "Terraform change: $file" >&2
    emit true
  fi
done <<< "$files"
echo "No Terraform change in $range." >&2
emit false
