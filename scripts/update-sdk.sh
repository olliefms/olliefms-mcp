#!/usr/bin/env bash
# Rebuilds the packaged SDK in vendor/ from olliefms-sdk's source, until it is on npm.
# Usage: npm run sdk:update [-- <branch, tag or commit>]    (main when left out)
set -euo pipefail
cd "$(dirname "$0")/.."
app=$PWD
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
git clone --quiet "${SDK_REPO:-https://github.com/olliefms/olliefms-sdk.git}" "$work/sdk"
cd "$work/sdk"
git checkout --quiet --detach "${1:-origin/main}"
commit=$(git rev-parse --short=7 HEAD)
npm ci --silent --no-audit --no-fund
npm run --silent build
packed=$(npm pack --silent -w @olliefms/sdk --pack-destination "$work")
cd "$app"
rm -f vendor/olliefms-sdk-*.tgz
file="vendor/${packed%.tgz}-$commit.tgz"
mv "$work/$packed" "$file"
npm install --no-audit --no-fund "./$file"
echo "Now on $file"
