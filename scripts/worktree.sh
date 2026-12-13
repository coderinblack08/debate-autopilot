#!/bin/sh
# Create an isolated worktree for one feature, branched from the latest origin/main.
#
#   pnpm worktree <feature-name>        # new branch feat/<feature-name>
#   pnpm worktree <feature-name> --pick-up   # check out an existing origin/feat/<feature-name>
#
# The worktree lands next to the main checkout as debate-autopilot-<feature-name>, gets its
# own node_modules, and links the main checkout's .env (gitignored) so AI features work.
# Prints the new directory on the last line.
set -e

name=$1
mode=$2
case "$name" in
  '' | -*)
    echo "usage: pnpm worktree <feature-name> [--pick-up]" >&2
    exit 1
    ;;
esac

# The first entry is always the main checkout, even when this runs from inside a worktree.
main=$(git worktree list --porcelain | sed -n '1s/^worktree //p')
dir="$(dirname "$main")/$(basename "$main")-$name"
branch="feat/$name"

if [ -e "$dir" ]; then
  echo "$dir already exists; cd into it instead." >&2
  exit 1
fi

git -C "$main" fetch --quiet origin
if [ "$mode" = "--pick-up" ]; then
  # Someone else's pushed branch: track it so pull/push just work.
  git -C "$main" worktree add --track -b "$branch" "$dir" "origin/$branch" 2>/dev/null ||
    git -C "$main" worktree add "$dir" "$branch"
else
  # --no-track: the branch must never track origin/main, or a bare `git push` could aim at main.
  git -C "$main" worktree add --no-track -b "$branch" "$dir" origin/main
fi

cd "$dir"
pnpm install --frozen-lockfile --silent
[ -f "$main/.env" ] && ln -sf "$main/.env" .env

echo "Ready: branch $branch"
echo "$dir"
