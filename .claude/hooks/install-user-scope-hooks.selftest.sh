#!/usr/bin/env bash
# Self-test for install-user-scope-hooks.mjs -- run it after touching that installer or the hook
# roster in .claude/settings.json:
#
#   .claude/hooks/install-user-scope-hooks.selftest.sh
#
# The cases live in the installer itself (`--self-test`, with its battery floor and verdict
# handshake); this file exists so the hook self-test collector in the lint workflow, which
# discovers `.claude/hooks/**/*.selftest.sh`, runs them. Needs node, git and bash; hermetic
# (fixtures under $TMPDIR), no install, no build, no network. Exit 0 = all cases hold.

set -u
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
command -v node >/dev/null 2>&1 || { echo "selftest needs node" >&2; exit 1; }
exec node "$here/install-user-scope-hooks.mjs" --self-test
