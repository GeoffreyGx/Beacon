#!/bin/bash
# Xcode Cloud, after each xcodebuild action: on an archive, writes the TestFlight "What to Test" notes
# (ios/TestFlight/WhatToTest.<locale>.txt) from the commit subjects since the previous `v*` tag,
# the same changelog as the GitHub release.
set -euo pipefail
[ "${CI_XCODEBUILD_ACTION:-}" = "archive" ] || exit 0
cd "$CI_PRIMARY_REPOSITORY_PATH"

# The clone can be shallow and without the other tags.
git fetch --quiet --tags --unshallow 2>/dev/null || git fetch --quiet --tags || true

prev="$(git tag --list 'v*' --sort=-creatordate | grep -vxF "${CI_TAG:-}" | head -1 || true)"
if [ -n "$prev" ]; then
  changes="$(git log --no-merges --pretty='- %s' "$prev..HEAD")"
else
  changes="$(git log --no-merges --pretty='- %s' -20)"
fi
# TestFlight accepts at most 4000 characters.
changes="$(printf '%s\n' "$changes" | cut -c1-200 | head -c 3800)"

notes="$CI_PRIMARY_REPOSITORY_PATH/ios/TestFlight"
mkdir -p "$notes"
version="${CI_TAG:-build $CI_BUILD_NUMBER}"
printf 'Beacon %s\n\nChangements depuis %s :\n%s\n' "$version" "${prev:-le début}" "$changes" > "$notes/WhatToTest.fr-FR.txt"
printf 'Beacon %s\n\nChanges since %s:\n%s\n' "$version" "${prev:-the start}" "$changes" > "$notes/WhatToTest.en-US.txt"
cat "$notes/WhatToTest.en-US.txt"
