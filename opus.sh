#!/usr/bin/env bash
#
# Delegate a task to Claude Opus 4.6 through the local Antigravity CLI.
#
#   echo "review the chart wiring" | ./opus.sh --mode plan
#   ./opus.sh --mode build < task.md
#
# The task comes from stdin so nothing has to survive shell quoting. Mode is
# plan or build. Without --mode the script reads the agent of the current
# OpenCode session and maps plan to plan, everything else to build.
#
# This script lives next to the plugin that runs it. The working directory is
# the project the session is in, not the directory this script is installed
# from: that is what agy treats as its workspace, and what the lock file is
# keyed on.

set -euo pipefail

if ! command -v agy > /dev/null; then
  echo "opus: agy is not on PATH" >&2
  exit 1
fi

if ! command -v jq > /dev/null; then
  echo "opus: jq is not installed" >&2
  exit 1
fi

# A nested call would be Opus delegating to Opus. Refuse instead of looping.
#
# Two guards, because a nested call can arrive by two roads. The env var stops
# a shell inside Opus from calling this script again: the script exports it,
# so every child process carries it. The lock file stops the other road, where
# a nested opencode session asks the server, which spawns this script from
# its own environment where the env var is not set.
#
# The lock is per project and lasts for the whole delegation. One delegation
# at a time is deliberate: Opus acts with Antigravity's own tools, so two of
# them writing the same tree at once is a mess neither can undo.
if [ -n "${OPUS_DEPTH:-}" ]; then
  echo "opus: nested delegation refused, a delegation is already running" >&2
  exit 1
fi
export OPUS_DEPTH=1

mode=""
while [ $# -gt 0 ]; do
  case "$1" in
    --mode)
      mode="${2:-}"
      shift 2
      ;;
    *)
      echo "opus: unknown argument $1" >&2
      exit 2
      ;;
  esac
done

if [ -z "$mode" ] && [ -n "${OPENCODE_SESSION_ID:-}" ]; then
  agent=$(opencode api get "/api/session/$OPENCODE_SESSION_ID" 2>/dev/null |
    jq -r '.data.agent // empty' 2>/dev/null || true)
  if [ "$agent" = plan ]; then
    mode=plan
  fi
fi
mode="${mode:-build}"

case "$mode" in
  plan | build) ;;
  *)
    echo "opus: mode must be plan or build, got $mode" >&2
    exit 2
    ;;
esac

task=$(cat)
if [ -z "${task//[[:space:]]/}" ]; then
  echo "opus: empty task on stdin" >&2
  exit 1
fi

# The lock is taken once the call is known to be good, so a rejected call
# never holds it.
lock="${TMPDIR:-/tmp}"
lock="${lock%/}/opencode-opus-$(printf '%s' "$PWD" | shasum | cut -c1-12).lock"
if [ -f "$lock" ]; then
  holder=$(cat "$lock" 2>/dev/null || true)
  if [ -n "$holder" ] && kill -0 "$holder" 2>/dev/null; then
    echo "opus: another delegation is running in this project (pid $holder), one at a time" >&2
    exit 1
  fi
fi
printf '%s' "$$" > "$lock"
trap 'rm -f "$lock"' EXIT

# agy spells the acting mode accept-edits. The account has no "auto" mode, so
# asking for it prints a warning and falls back to the default.
agy_mode=accept-edits
if [ "$mode" = plan ]; then
  agy_mode=plan
fi

err_file=$(mktemp)
raw=$(agy -p "$task" \
  --model claude-opus-4-6-thinking \
  --mode "$agy_mode" \
  --dangerously-skip-permissions \
  --output-format json 2>"$err_file") || true

# agy prints a banner before the JSON on some failures, so take the last line
# that starts like an object.
json=$(printf '%s\n' "$raw" | grep '^{' | tail -n 1 || true)
if [ -z "$json" ]; then
  # No JSON at all means agy died before answering. Its stderr says why.
  cat "$err_file" >&2
  printf '%s\n' "$raw" >&2
  rm -f "$err_file"
  echo "opus: agy returned no JSON" >&2
  exit 1
fi

status=$(jq -r '.status // "ERROR"' <<< "$json" 2>/dev/null || echo ERROR)
if [ "$status" != SUCCESS ]; then
  # The reason goes to stderr. The caller reads stderr when the exit code is
  # not zero, and stdout is the answer on success.
  jq -r '.error // "opus: agy failed without an error message"' <<< "$json" >&2 ||
    cat "$err_file" >&2
  rm -f "$err_file"
  exit 1
fi

rm -f "$err_file"
jq -r '.response' <<< "$json"
