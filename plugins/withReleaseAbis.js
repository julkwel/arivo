const { withAppBuildGradle } = require('expo/config-plugins');

/**
 * Release APK for ARM phones only (arm64-v8a, armeabi-v7a): drops the x86/x86_64 native
 * libraries, which only emulators and a few Chromebooks use, to keep /arivo.apk smaller
 * and its download less often cut. Debug builds keep every ABI for the emulator.
 * scripts/build-apk.sh also builds React Native's own libraries for these two ABIs only.
 */
const MARKER = '// arivo-release-abis';

// A block of its own at the end (Gradle merges it into the android block): other plugins
// keep matching the generated release block unchanged.
const BLOCK = `
${MARKER}
android {
    buildTypes {
        release {
            ndk { abiFilters 'arm64-v8a', 'armeabi-v7a' }
        }
    }
}
`;

function apply(gradle) {
  return gradle.includes(MARKER) ? gradle : gradle + BLOCK;
}

module.exports = function withReleaseAbis(config) {
  return withAppBuildGradle(config, (c) => {
    if (c.modResults.language !== 'groovy') throw new Error('withReleaseAbis: only Groovy build.gradle is supported');
    c.modResults.contents = apply(c.modResults.contents);
    return c;
  });
};
