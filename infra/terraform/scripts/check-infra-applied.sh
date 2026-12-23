#!/usr/bin/env bash
# For a PRODUCTION deploy of a change that touches NO Terraform: has the last Terraform change on
# <ref> been applied to production? (Api#367) The guard that stops production code deploying onto
# unapplied infrastructure, now that such changes no longer run plan -> apply themselves. Used by the
# `apply` job only: previews are deliberately NOT gated on production's apply status (Jon, #367).
#
# "Applied" = a search-stack run on main at (or after) the last commit under infra/terraform/**
# (or the workflow) has a `production: apply ...` job that SUCCEEDED. That job re-plans, applies
# and deploys, so it also covers a later deploy-only run (which passed this same guard first).
# Fail-closed: no Terraform history is fine (nothing to apply); a missing, pending, failed or
# unreadable apply, or an API error, blocks the deploy with a message.
#
# Run INSIDE the production apply job, right before the deploy, so the answer is current after any approval
# or concurrency queue (a Terraform apply that finished while this run waited counts).
# Looks at the 100 most recent push / manual runs of the workflow on main (no pagination): more than
# 100 runs since the Terraform commit fails closed (blocks) until someone runs it manually.
#
# Needs full git history of <ref> and `gh` with GH_TOKEN (actions: read) and REPO=<owner>/<repo>.
# Exit 0 = applied (or nothing to apply), 1 = not applied or unknown: the deploy must not run.
# Also writes infra_applied=true|false and infra_message=<one line> to $GITHUB_OUTPUT (when set).
# Usage: check-infra-applied.sh <ref>      e.g. HEAD (push / manual run on main)
set -uo pipefail
ref="${1:?usage: check-infra-applied.sh <ref>}"
repo="${REPO:?REPO=owner/repo is required}"
workflow="${WORKFLOW_FILE:-search-stack.yml}"

emit() { # $1=true|false $2=message (one line: it goes into $GITHUB_OUTPUT)
  local msg="${2//[$'\r\n']/ }"
  echo "infra_applied=$1"
  if [ "$1" = "true" ]; then echo "$msg"; else echo "::error title=Search stack::Not deploying: $msg"; fi
  if [ -n "${GITHUB_OUTPUT:-}" ]; then
    printf 'infra_applied=%s\ninfra_message=%s\n' "$1" "$msg" >> "$GITHUB_OUTPUT"
  fi
  [ "$1" = "true" ]
  exit $?
}

# Same file set as detect-terraform-change.sh (Markdown and the Auth0 stacks do not run this workflow).
if ! tf_sha="$(git log -1 --format=%H "$ref" -- infra/terraform ':(exclude,glob)**/*.md' \
  ':(exclude)infra/terraform/auth0' ':(exclude)infra/terraform/modules/auth0-search-index-writer' ':(exclude)infra/terraform/modules/auth0-mcp-read' \
  .github/workflows/search-stack.yml 2>/dev/null)"; then
  emit false "could not read the git history of $ref."
fi
if [ -z "$tf_sha" ]; then
  emit true "no Terraform change in the history of $ref."
fi

if ! runs="$(gh api "repos/$repo/actions/workflows/$workflow/runs?branch=main&per_page=100" \
  --jq '.workflow_runs[] | select(.event == "push" or .event == "workflow_dispatch") | "\(.id) \(.head_sha)"' 2>&1)"; then
  emit false "could not list $workflow runs ($runs)."
fi
while read -r id sha; do
  [ -n "${id:-}" ] || continue
  # Only runs at or after the Terraform commit can have applied it (unknown commits are skipped).
  git cat-file -e "${sha}^{commit}" 2>/dev/null || continue
  git merge-base --is-ancestor "$tf_sha" "$sha" 2>/dev/null || continue
  if ! n="$(gh api "repos/$repo/actions/runs/$id/jobs?per_page=100" \
    --jq '[.jobs[] | select((.name | startswith("production: apply")) and .conclusion == "success")] | length' 2>&1)"; then
    emit false "could not read the jobs of run $id ($n)."
  fi
  if [ "${n:-0}" -ge 1 ]; then
    emit true "Terraform last changed in ${tf_sha:0:7}; production apply succeeded in run $id."
  fi
done <<< "$runs"
emit false "Terraform last changed in ${tf_sha:0:7} on main and no successful production apply has run at or after it (run this workflow manually on main: an apply waiting for approval may have been superseded by a newer run), so code is not deployed onto unapplied infrastructure."
