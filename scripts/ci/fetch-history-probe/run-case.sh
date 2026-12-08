#!/usr/bin/env bash
# PROBE ONLY. One (case, variant) cell: a fresh depth-1 checkout, the variant
# fetch (timed), then every history reader.
#
#   bash run-case.sh CASE VARIANT ORIGIN_URL RESULTS_DIR WORK_DIR NODE_MODULES_ROOT
#
# CASE is a row of cases.tsv; VARIANT a row of variants.tsv (both beside this
# script). The clone is always WORK_DIR/ws and RUNNER_TEMP WORK_DIR/rt, so the
# readers' outputs are byte-comparable across variants.
set -uo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
CASE=$1 VARIANT=$2 URL=$3 RES=$4 WORK=$5 NM=$6
row=$(awk -F'\t' -v c="$CASE" '$1==c' "$HERE/cases.tsv")
[ -n "$row" ] || { echo "no case $CASE" >&2; exit 2; }
IFS=$'\t' read -r _ ev head ref prbase pinned mgbase before <<< "$row"
dash() { [ "$1" = '-' ] || printf '%s' "$1"; }
prbase=$(dash "$prbase") pinned=$(dash "$pinned") mgbase=$(dash "$mgbase") before=$(dash "$before")
vrow=$(awk -F'\t' -v v="$VARIANT" '$1==v' "$HERE/variants.tsv")
[ -n "$vrow" ] || { echo "no variant $VARIANT" >&2; exit 2; }
args=$(cut -f2 <<< "$vrow"); [ "$args" = '-' ] && args=''
out="$RES/$CASE/$VARIANT"
rm -rf "$out" "$WORK/rt"; mkdir -p "$out" "$WORK/rt"
bash "$HERE/checkout.sh" "$WORK/ws" "$URL" "$head" "$ref" || { echo "checkout failed" > "$out/FAILED"; exit 1; }
cd "$WORK/ws" || exit 1
s=$(date +%s.%N)
PR_BASE_REF=$prbase FETCH_HISTORY_PROBE_ARGS=$args RUNNER_TEMP="$WORK/rt" \
  bash "$HERE/fetch-history.variant.sh" > "$out/fetch.log" 2>&1
rc=$?
e=$(date +%s.%N)
printf 'fetch %.1f exit=%s\n' "$(echo "$e - $s" | bc)" "$rc" > "$out/timings.txt"
CASE_EVENT=$ev CASE_PR_BASE_REF=$prbase CASE_PINNED_BASE=$pinned CASE_MG_BASE=$mgbase CASE_PUSH_BEFORE=$before \
  bash "$HERE/readers.sh" "$out" "$WORK/rt" "$NM"
cat "$out/timings.txt"
