const { withAppBuildGradle } = require('expo/config-plugins');

/**
 * Signs release builds with a keystore kept outside the repository.
 *
 * The keystore and its passwords are read from ~/.arivo/signing.properties
 * (or the file named by ARIVO_SIGNING_PROPERTIES):
 *   storeFile=/absolute/path/to/arivo-upload.jks
 *   storePassword=...
 *   keyAlias=arivo
 *   keyPassword=...
 * Without that file (or with a key missing), a release build fails: an APK signed with the
 * debug key cannot update the installed app, so it must never be published.
 * Debug builds keep the debug keystore.
 */
const MARKER = '// arivo-release-signing';

const LOADER = `${MARKER}
def arivoSigning = new Properties()
def arivoSigningFile = new File(System.getenv('ARIVO_SIGNING_PROPERTIES') ?: "\${System.getProperty('user.home')}/.arivo/signing.properties")
if (arivoSigningFile.exists()) {
    arivoSigningFile.withInputStream { arivoSigning.load(it) }
}
def arivoHasSigning = ['storeFile', 'storePassword', 'keyAlias', 'keyPassword'].every { arivoSigning.getProperty(it) } &&
    new File(arivoSigning.getProperty('storeFile')).exists()
gradle.taskGraph.whenReady { graph ->
    if (!arivoHasSigning && graph.allTasks.any { it.project == project && it.name.contains('Release') }) {
        throw new GradleException("Release signing missing or incomplete in \${arivoSigningFile}: refusing to sign the release with the debug key.")
    }
}

`;

const RELEASE_CONFIG = `
        release {
            if (arivoHasSigning) {
                storeFile file(arivoSigning.getProperty('storeFile'))
                storePassword arivoSigning.getProperty('storePassword')
                keyAlias arivoSigning.getProperty('keyAlias')
                keyPassword arivoSigning.getProperty('keyPassword')
            }
        }`;

function apply(gradle) {
  if (gradle.includes(MARKER)) return gradle;
  const debugConfig = /(signingConfigs \{\s*debug \{[^}]*\})/;
  const releaseSigning = /(release \{[^}]*?)signingConfig signingConfigs\.debug/;
  if (!/^android \{/m.test(gradle) || !debugConfig.test(gradle) || !releaseSigning.test(gradle)) {
    throw new Error('withReleaseSigning: unexpected android/app/build.gradle layout');
  }
  return gradle
    .replace(/^android \{/m, `${LOADER}android {`)
    .replace(debugConfig, `$1${RELEASE_CONFIG}`)
    .replace(releaseSigning, '$1signingConfig signingConfigs.release');
}

module.exports = function withReleaseSigning(config) {
  return withAppBuildGradle(config, (c) => {
    if (c.modResults.language !== 'groovy') throw new Error('withReleaseSigning: only Groovy build.gradle is supported');
    c.modResults.contents = apply(c.modResults.contents);
    return c;
  });
};
