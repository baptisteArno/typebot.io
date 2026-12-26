#!/usr/bin/env bash
# Runs a heavy command once one of a few slots shared by every worktree of this
# repository is free, so commits made at the same time don't exhaust the
# machine's memory.
#
# HEAVY_SLOTS sets how many run at once (2 by default, 0 for no limit).
# HEAVY_SLOT_TIMEOUT sets how many seconds to wait before running anyway (300).
set -euo pipefail

slots="${HEAVY_SLOTS:-2}"
timeout="${HEAVY_SLOT_TIMEOUT:-300}"

# A command that already runs in a slot never waits for a second one.
if [ -n "${HEAVY_SLOT_HELD:-}" ] || [ "$slots" -eq 0 ] || [ -n "${CI:-}" ] || ! command -v flock >/dev/null; then
  exec "$@"
fi

slots_dir="$(git rev-parse --path-format=absolute --git-common-dir)/heavy-slots"
mkdir -p "$slots_dir"

waited=0
while true; do
  for slot in $(seq "$slots"); do
    exec 9>"$slots_dir/$slot"
    if flock --nonblock 9; then
      # The command must not inherit the lock: a daemon it leaves would keep it.
      HEAVY_SLOT_HELD=1 "$@" 9>&-
      exit
    fi
  done
  if [ "$waited" -ge "$timeout" ]; then
    echo "No heavy slot was free after ${timeout}s, running anyway: $*" >&2
    exec "$@" 9>&-
  fi
  if [ "$waited" -eq 0 ]; then
    echo "Waiting for one of $slots heavy slots, held by other worktrees." >&2
  fi
  sleep 1
  waited=$((waited + 1))
done
