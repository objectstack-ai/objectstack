#!/usr/bin/env bash
# PROBE ONLY. The git reads spec's build (packages/spec/scripts/build-schemas.ts)
# makes to anchor its authorable-surface checks, in the order it makes them and
# from the directory it makes them in (packages/spec). Each answer is printed;
# file contents are printed as a sha256 so a missing or unreadable blob shows as
# a different line. Run from the clone root.
#
#   bash spec-readers.sh anchor   # resolveSurfaceBase + verifyCommittedSurfaceBase
#   bash spec-readers.sh tag      # retiredAtTombstoneDatingTag (fetches the tag at
#                                 # depth 1, which re-grafts a complete clone shallow
#                                 # at the tag commit, so readers.sh runs it last)
set -uo pipefail
MODE=${1:-anchor}
cd packages/spec || exit 1
DIR=authorable-surface

keys_at() { # rev -> "files=<n> sha256=<...> status=<ok|fail>"
  local rev=$1 files st=ok f
  files=$(git ls-tree -r --name-only "$rev" -- "./$DIR/" 2> /dev/null | grep '\.json$' | sort)
  {
    for f in $files; do git show "$rev:./$f" || st=fail; done
  } > /tmp/spec-readers.$$ 2> /dev/null
  echo "files=$(echo "$files" | grep -c .) sha256=$(sha256sum < /tmp/spec-readers.$$ | cut -c1-16) status=$st"
  rm -f /tmp/spec-readers.$$
}

if [ "$MODE" = anchor ]; then
# resolveSurfaceBase()
tip=$(git rev-parse --verify --quiet 'origin/main^{commit}')
if [ -z "$tip" ]; then
  git fetch --quiet --depth=1 origin '+refs/heads/main:refs/remotes/origin/main'
  tip=$(git rev-parse --verify --quiet 'origin/main^{commit}')
  echo "tip: fetched at depth 1"
fi
echo "tip: $tip"
mb=$(git merge-base HEAD "$tip"); mbrc=$?
echo "merge-base HEAD tip: exit=$mbrc $mb"
anchor=${mb:-}
echo "keys at anchor: $(keys_at "${anchor:-$tip}")"

# verifyCommittedSurfaceBase()
base=$(node -e 'process.stdout.write(JSON.parse(require("fs").readFileSync("authorable-surface.base.json","utf8")).baseRev)')
echo "baseRev: $base"
if git cat-file -e "$base^{commit}" 2> /dev/null; then
  echo "baseRev present: yes"
else
  git fetch --quiet --depth=1 origin "$base"
  if git cat-file -e "$base^{commit}" 2> /dev/null; then echo "baseRev present: after depth-1 fetch"; else echo "baseRev present: no"; fi
fi
probe() { # probeAncestry(ancestor, descendant)
  git merge-base --is-ancestor "$1" "$2" 2> /dev/null; local rc=$?
  if [ $rc = 0 ]; then echo yes; elif [ $rc != 1 ]; then echo "unknown(git-declined $rc)";
  elif [ "$(git rev-parse --is-shallow-repository)" = true ]; then echo 'unknown(shallow)'; else echo no; fi
}
echo "probeAncestry(baseRev, tip): $(probe "$base" "$tip")"
echo "probeAncestry(baseRev, anchor): $(probe "$base" "${anchor:-$tip}")"
echo "probeAncestry(anchor, baseRev): $(probe "${anchor:-$tip}" "$base")"
echo "keys at baseRev: $(keys_at "$base")"
exit 0
fi

# retiredAtTombstoneDatingTag()
major=$(node -e 'process.stdout.write(String(parseInt(require("./package.json").version,10)-1))')
ref="refs/tags/@objectstack/spec@$major.0.0"
if ! git rev-parse --verify --quiet "$ref^{commit}" > /dev/null; then
  git fetch --quiet --depth=1 origin "+$ref:$ref"
fi
trev=$(git rev-parse --verify --quiet "$ref^{commit}")
echo "tag $ref: ${trev:-unresolved}"
[ -n "$trev" ] && echo "keys at tag: $(keys_at "$trev")"
exit 0
