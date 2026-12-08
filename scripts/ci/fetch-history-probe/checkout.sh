#!/usr/bin/env bash
# PROBE ONLY. The depth-1 checkout actions/checkout performs before
# fetch-history.sh runs, spelled as the action spells it:
#
#   bash checkout.sh DIR ORIGIN_URL SHA REF
#
# REF is the remote-tracking ref the action writes (refs/remotes/origin/<branch>
# for a merge group or push, refs/remotes/pull/N/merge for a pull request).
set -euo pipefail
dir=$1 url=$2 sha=$3 ref=$4
rm -rf "$dir"
git init -q "$dir"
cd "$dir"
git remote add origin "$url"
git config --local gc.auto 0
git -c protocol.version=2 fetch -q --no-tags --prune --no-recurse-submodules --depth=1 origin "+$sha:$ref"
git checkout -q --force "$ref"
# The probe links the worktree's installed node_modules into the clone, and git
# must not see them as changes (turbo --affected reads uncommitted files too).
printf '/node_modules\n/ui/node_modules\n' >> .git/info/exclude
