#!/bin/bash
# Delete old completed workflow runs, keeping the newest KEEP runs per workflow.
# Currently running/queued runs are never returned (status=completed filter).
#
# Env:
#   GITHUB_REPOSITORY  owner/repo (required)
#   GH_TOKEN           token with actions: write
#   KEEP               number of recent completed runs to keep (default 3)
#   DRY_RUN=1          only print what would be deleted

set -euo pipefail

: "${GITHUB_REPOSITORY:?GITHUB_REPOSITORY is required}"
KEEP="${KEEP:-3}"
case "$KEEP" in ''|*[!0-9]*) echo 'KEEP must be a number' >&2; exit 2 ;; esac

TMP="$(mktemp /tmp/zapret2-prune-runs.XXXXXX)"
trap 'rm -f "$TMP"' EXIT

gh api --paginate \
	"repos/$GITHUB_REPOSITORY/actions/runs?per_page=100&status=completed" \
	--jq '.workflow_runs[] | [.workflow_id, .id, .created_at, .name] | @tsv' > "$TMP"

deleted=0
for wf in $(awk '{print $1}' "$TMP" | sort -u); do
	name="$(awk -v wf="$wf" '$1==wf {print $4; exit}' "$TMP")"
	ids="$(awk -v wf="$wf" '$1==wf' "$TMP" | sort -k3,3r | tail -n +"$((KEEP + 1))" | awk '{print $2}')"
	[ -n "$ids" ] || continue
	while IFS= read -r id; do
		[ -n "$id" ] || continue
		if [ "${DRY_RUN:-0}" = 1 ]; then
			printf 'DRY_RUN: would delete %s run %s\n' "$name" "$id"
		else
			if gh api -X DELETE "repos/$GITHUB_REPOSITORY/actions/runs/$id" >/dev/null 2>&1; then
				printf 'deleted %s run %s\n' "$name" "$id"
				deleted=$((deleted + 1))
			else
				printf 'warning: could not delete %s run %s\n' "$name" "$id" >&2
			fi
		fi
	done <<EOF
$ids
EOF
done

if [ "${DRY_RUN:-0}" != 1 ]; then
	printf 'pruned %d old workflow runs (kept %d per workflow)\n' "$deleted" "$KEEP"
fi
