#!/usr/bin/env bash
#
# Delegate a task to a model through the local Antigravity CLI.
#
#   echo "review the chart wiring" | ./agy.sh --model claude-opus-5-5-high --mode plan
#   ./agy.sh --model gemini-4-neon-high --effort low --timeout 30m < task.md
#   ./agy.sh --model gemini-pro-orchestrator --mode plan < task.md
#   ./agy.sh --list
#
# The task comes from stdin so nothing has to survive shell quoting. The model
# is an id the account exposes, listed by --list. Mode is plan or build.
# Without --mode the script reads the agent of the current OpenCode session and
# maps plan to plan, everything else to build.
#
# Timeout bounds the run: agy stops the turn and the script reports what came
# out of it. The default is 30 minutes, and ANTIGRAVITY_TIMEOUT sets it.
#
# This script lives next to the plugin that runs it. The working directory is
# the project the session is in, not the directory this script is installed
# from: that is what agy treats as its workspace, and what the lock file is
# keyed on.

set -euo pipefail

if ! command -v agy > /dev/null; then
  echo "antigravity: agy is not on PATH" >&2
  exit 1
fi

if ! command -v jq > /dev/null; then
  echo "antigravity: jq is not installed" >&2
  exit 1
fi

# A nested call would be a model delegating to a model. Refuse instead of
# looping.
#
# Two guards, because a nested call can arrive by two roads. The env var stops
# a shell inside the model from calling this script again: the script exports
# it, so every child process carries it. The lock file stops the other road,
# where a nested opencode session asks the server, which spawns this script
# from its own environment where the env var is not set.
#
# The lock is per project and lasts for the whole delegation. One delegation
# at a time is deliberate: the model acts with Antigravity's own tools, so two
# of them writing the same tree at once is a mess neither can undo.
if [ -n "${ANTIGRAVITY_DEPTH:-}" ]; then
  echo "antigravity: nested delegation refused, a delegation is already running" >&2
  exit 1
fi
export ANTIGRAVITY_DEPTH=1

mode=""
model=""
effort=""
timeout=""
list=0
while [ $# -gt 0 ]; do
  case "$1" in
    --mode)
      mode="${2:-}"
      shift 2
      ;;
    --model)
      model="${2:-}"
      shift 2
      ;;
    --effort)
      effort="${2:-}"
      shift 2
      ;;
    --timeout)
      timeout="${2:-}"
      shift 2
      ;;
    --list)
      list=1
      shift
      ;;
    *)
      echo "antigravity: unknown argument $1" >&2
      exit 2
      ;;
  esac
done

# The list of models the account exposes. It is read before the task, so it
# does not touch stdin and does not need the lock.
if [ "$list" = 1 ]; then
  err_file=$(mktemp)
  trap 'rm -f "$err_file"' EXIT
  raw=$(agy models 2>"$err_file") || true
  # agy prints a banner before the list on some accounts. Keep the lines that
  # carry a model id and a name.
  models=$(printf '%s\n' "$raw" | awk -F'\t' 'NF >= 2 && $1 != "" { print $1 "\t" $2 }')
  if [ -z "$models" ]; then
    cat "$err_file" >&2
    echo "antigravity: agy returned no models" >&2
    exit 1
  fi
  printf '%s\n' "$models"
  exit 0
fi

if [ -z "$model" ]; then
  echo "antigravity: --model is required" >&2
  exit 2
fi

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
    echo "antigravity: mode must be plan or build, got $mode" >&2
    exit 2
    ;;
esac

if [ -n "$effort" ]; then
  case "$effort" in
    low | medium | high | xhigh | max) ;;
    *)
      echo "antigravity: effort must be low, medium, high, xhigh or max, got $effort" >&2
      exit 2
      ;;
  esac
fi

timeout="${timeout:-${ANTIGRAVITY_TIMEOUT:-30m}}"

task=$(cat)
if [ -z "${task//[[:space:]]/}" ]; then
  echo "antigravity: empty task on stdin" >&2
  exit 1
fi

# The lock is taken once the call is known to be good, so a rejected call
# never holds it.
lock="${TMPDIR:-/tmp}"
lock="${lock%/}/opencode-antigravity-$(printf '%s' "$PWD" | shasum | cut -c1-12).lock"
if [ -f "$lock" ]; then
  holder=$(cat "$lock" 2>/dev/null || true)
  if [ -n "$holder" ] && kill -0 "$holder" 2>/dev/null; then
    echo "antigravity: another delegation is running in this project (pid $holder), one at a time" >&2
    exit 1
  fi
fi
printf '%s' "$$" > "$lock"

# The traps go up right after the lock, so the lock is released however the
# script ends.
out_file=""
err_file=""
agy_pid=""

cleanup() {
  rm -f "$lock" ${out_file:+"$out_file"} ${err_file:+"$err_file"}
}

# Stops agy, so it does not keep working on the project after the caller has
# given up on the delegation.
stop() {
  if [ -n "$agy_pid" ] && kill -0 "$agy_pid" 2> /dev/null; then
    kill "$agy_pid" 2> /dev/null || true
  fi
}

trap cleanup EXIT
trap 'stop; exit 143' INT TERM HUP

# agy spells the acting mode accept-edits. The account has no "auto" mode, so
# asking for it prints a warning and falls back to the default.
agy_mode=accept-edits
if [ "$mode" = plan ]; then
  agy_mode=plan
fi

args=(-p "$task" --model "$model" --mode "$agy_mode" --dangerously-skip-permissions --output-format json --print-timeout "$timeout")
if [ -n "$effort" ]; then
  args+=(--effort "$effort")
fi

# agy runs in the background so the traps below can stop it. A signal that
# reaches only this shell leaves agy behind, still writing to the project.
out_file=$(mktemp)
err_file=$(mktemp)

agy "${args[@]}" > "$out_file" 2> "$err_file" &
agy_pid=$!
wait "$agy_pid" || true
raw=$(cat "$out_file")

# agy prints a banner before the JSON on some failures, so take the last line
# that starts like an object.
json=$(printf '%s\n' "$raw" | grep '^{' | tail -n 1 || true)
if [ -z "$json" ]; then
  # No JSON at all means agy died before answering. Its stderr says why.
  cat "$err_file" >&2
  printf '%s\n' "$raw" >&2
  echo "antigravity: agy returned no JSON" >&2
  exit 1
fi

status=$(jq -r '.status // "ERROR"' <<< "$json" 2> /dev/null || echo ERROR)
if [ "$status" != SUCCESS ]; then
  # The reason goes to stderr. The caller reads stderr when the exit code is
  # not zero, and stdout is the answer on success. A run that answered before
  # it failed keeps the answer, so the work is not lost.
  reason=$(jq -r '.error // "antigravity: agy failed without an error message"' <<< "$json" 2> /dev/null || echo "antigravity: agy failed without an error message")
  partial=$(jq -r '.response // empty' <<< "$json" 2> /dev/null || true)
  if [ -n "$partial" ]; then
    printf '%s\n\nOutput before the failure:\n%s\n' "$reason" "$partial" >&2
  else
    printf '%s\n' "$reason" >&2
  fi
  exit 1
fi

jq -r '.response' <<< "$json"
