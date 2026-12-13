#!/bin/sh
# Upload screenshots or GIFs for a PR and print Markdown to paste into its body.
#
#   pnpm pr-media shots/grid-dark.png shots/drag.gif
#
# Files go to a separate branch, media/<feature-name>, never to your feature branch, so they
# don't end up in main when the PR is squash-merged. Each feature has its own media branch,
# so parallel agents never collide. Re-running adds files (same name overwrites).
# The links use GitHub's ?raw=true form, which renders inline in a private repo's PR for
# anyone who can see the repo.
set -e

if [ $# -eq 0 ]; then
  echo "usage: pnpm pr-media <file>..." >&2
  exit 1
fi
for f; do
  [ -f "$f" ] || { echo "no such file: $f" >&2; exit 1; }
done

branch=$(git rev-parse --abbrev-ref HEAD)
media="media/${branch#feat/}"
repo=$(gh repo view --json nameWithOwner -q .nameWithOwner)

# Build the commit with a throwaway index so the worktree and its index are untouched.
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
export GIT_INDEX_FILE="$tmp/index"

parent=
if git fetch --quiet origin "refs/heads/$media" 2>/dev/null; then
  parent=$(git rev-parse FETCH_HEAD)
  git read-tree "$parent"
fi
for f; do
  blob=$(git hash-object -w "$f")
  git update-index --add --cacheinfo "100644,$blob,$(basename "$f")"
done
tree=$(git write-tree)
commit=$(git commit-tree "$tree" ${parent:+-p "$parent"} -m "PR media for $branch")
# Hide GitHub's "create a pull request for media/..." hint; show output only on failure.
git push --quiet origin "$commit:refs/heads/$media" 2>"$tmp/push.log" || {
  cat "$tmp/push.log" >&2
  exit 1
}

for f; do
  name=$(basename "$f")
  case "$name" in
    *.png | *.jpg | *.jpeg | *.gif | *.webp) echo "![$name](https://github.com/$repo/blob/$media/$name?raw=true)" ;;
    *) echo "[$name](https://github.com/$repo/blob/$media/$name?raw=true)" ;;
  esac
done
