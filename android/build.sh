#!/bin/sh
# Salin aplikasi web Lembar ke assets lalu bangun APK rilis.
# Butuh: ANDROID_HOME, Gradle 8.10+, JDK 17+, dan keystore.properties (tidak disimpan di repo).
set -e
HERE=$(cd "$(dirname "$0")" && pwd)
WEB=$(cd "$HERE/.." && pwd)
rm -rf "$HERE/app/src/main/assets" && mkdir -p "$HERE/app/src/main/assets"
(cd "$WEB" && tar --exclude=.git --exclude=android --exclude=README.md --exclude=.nojekyll -cf - .) | tar -xf - -C "$HERE/app/src/main/assets"
cd "$HERE" && gradle assembleRelease
echo "APK: $HERE/app/build/outputs/apk/release/app-release.apk"
