#!/bin/sh
# Builds a signed release APK into dist/arivo.apk (local build, no EAS account).
# Signing: ~/.arivo/signing.properties (see plugins/withReleaseSigning.js); the build fails
# without it. ARM phones only (plugins/withReleaseAbis.js).
set -eu
cd "$(dirname "$0")/.."

export ANDROID_HOME="${ANDROID_HOME:-$HOME/Library/Android/sdk}"
if [ -z "${JAVA_HOME:-}" ] && [ -x /usr/libexec/java_home ]; then
  JAVA_HOME="$(/usr/libexec/java_home -v 17+ 2>/dev/null || true)"
  export JAVA_HOME
fi

# prebuild rewrites the "android"/"ios" scripts to expo run:*; keep the Expo Go ones.
cp package.json package.json.prebuild-backup
CI=1 npx expo prebuild --platform android --clean --no-install
mv package.json.prebuild-backup package.json
(cd android && ./gradlew assembleRelease -PreactNativeArchitectures=arm64-v8a,armeabi-v7a)

mkdir -p dist
cp android/app/build/outputs/apk/release/app-release.apk dist/arivo.apk
ls -lh dist/arivo.apk
