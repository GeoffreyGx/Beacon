#!/bin/bash
# Xcode Cloud, right after the clone (workflow: archive → TestFlight on tags `v*`, created by the GitHub
# release job once the checks pass). ios/ is generated (Continuous Native Generation, gitignored except
# this folder), so it is rebuilt here from app.json, like the Android release does with prebuild.
set -euo pipefail
cd "$CI_PRIMARY_REPOSITORY_PATH"

# Node (same major as the GitHub workflows) and CocoaPods.
export HOMEBREW_NO_AUTO_UPDATE=1 HOMEBREW_NO_INSTALL_CLEANUP=1 HOMEBREW_NO_ENV_HINTS=1
brew install node@24 cocoapods
export PATH="$(brew --prefix node@24)/bin:$PATH"
echo "node $(node --version), npm $(npm --version), pod $(pod --version)"

# Beacon server URL, inlined into the JS bundle (src/lib/beaconApi.ts). Without it the build has no
# statistics and no privacy policy screen (which App Review requires), so refuse to build. Set in the
# workflow's environment variables, under the app's name or the GitHub variable's name.
url="${EXPO_PUBLIC_BEACON_API_URL:-${BEACON_API_URL:-}}"
if [ -z "$url" ]; then
  echo "error: set EXPO_PUBLIC_BEACON_API_URL (or BEACON_API_URL) in the Xcode Cloud workflow's environment" >&2
  exit 1
fi
# Release bundles read .env.production.local (gitignored, so not in the clone).
printf 'EXPO_PUBLIC_BEACON_API_URL=%s\n' "$url" > .env.production.local

npm ci

# The release bundle ID, never the personal ".dev" one (app.config.ts).
unset BEACON_PERSONAL_BUILD
# `expo prebuild` only creates ios/ when the folder doesn't exist: keep these scripts aside meanwhile
# (Xcode Cloud runs the later ones from ios/ci_scripts).
scripts="$(mktemp -d)"
cp -R ios/ci_scripts "$scripts/"
rm -rf ios
npx expo prebuild --platform ios --no-install
cp -R "$scripts/ci_scripts" ios/

# Also writes ios/.xcode.env.local with this Node, for the bundling build phase.
(cd ios && pod install)
