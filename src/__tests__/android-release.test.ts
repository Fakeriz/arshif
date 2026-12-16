import appJson from '../../app.json';
import packageJson from '../../package.json';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const withAndroidReleaseSigning = require('../../plugins/withAndroidReleaseSigning') as ((
  config: Record<string, unknown>,
) => Record<string, unknown>) & {
  applyAndroidReleaseSigning: (contents: string) => string;
};

const EXPO_SDK_58_BUILD_GRADLE = `apply plugin: "com.android.application"
apply plugin: "org.jetbrains.kotlin.android"
apply plugin: "com.facebook.react"

def projectRoot = rootDir.getAbsoluteFile().getParentFile().getAbsolutePath()

react {
    entryFile = file(["node", "-e", "require('expo/scripts/resolveAppEntry')", projectRoot, "android", "absolute"].execute(null, rootDir).text.trim())
    autolinkLibrariesWithApp()
}

def enableMinifyInReleaseBuilds = (findProperty('android.enableMinifyInReleaseBuilds') ?: false).toBoolean()

android {
    ndkVersion rootProject.ext.ndkVersion
    buildToolsVersion rootProject.ext.buildToolsVersion
    compileSdk rootProject.ext.compileSdkVersion

    namespace "app.arshif"
    defaultConfig {
        applicationId "app.arshif"
        minSdkVersion rootProject.ext.minSdkVersion
        targetSdkVersion rootProject.ext.targetSdkVersion
        versionCode 1
        versionName "1.0.0"

        buildConfigField "String", "REACT_NATIVE_RELEASE_LEVEL", "\\"\\\${findProperty('reactNativeReleaseLevel') ?: 'stable'}\\""
    }
    signingConfigs {
        debug {
            storeFile file('debug.keystore')
            storePassword 'android'
            keyAlias 'androiddebugkey'
            keyPassword 'android'
        }
    }
    buildTypes {
        debug {
            signingConfig signingConfigs.debug
        }
        release {
            // Caution! In production, you need to generate your own keystore file.
            // see https://reactnative.dev/docs/signed-apk-android.
            signingConfig signingConfigs.debug
            def enableShrinkResources = findProperty('android.enableShrinkResourcesInReleaseBuilds') ?: 'false'
            shrinkResources enableShrinkResources.toBoolean()
            minifyEnabled enableMinifyInReleaseBuilds
            proguardFiles getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro"
            def enablePngCrunchInRelease = findProperty('android.enablePngCrunchInReleaseBuilds') ?: 'true'
            crunchPngs enablePngCrunchInRelease.toBoolean()
        }
    }
}
`;

function extractNamedBlock(source: string, parentName: string, childName?: string): string {
  const parentMatch = new RegExp(`\\b${parentName}\\s*\\{`).exec(source);
  if (!parentMatch) return '';
  const openIdx = parentMatch.index + parentMatch[0].length - 1;
  let depth = 0;
  let closeIdx = -1;
  for (let i = openIdx; i < source.length; i += 1) {
    if (source[i] === '{') depth += 1;
    else if (source[i] === '}') {
      depth -= 1;
      if (depth === 0) {
        closeIdx = i;
        break;
      }
    }
  }
  if (closeIdx < 0) return '';
  const block = source.slice(parentMatch.index, closeIdx + 1);
  if (!childName) return block;
  return extractNamedBlock(block.slice(block.indexOf('{') + 1, -1), childName);
}

describe('Android release configuration (app.json)', () => {
  it('matches package.json version, package id, positive integer versionCode, and required plugins', () => {
    expect(appJson.expo.version).toBe(packageJson.version);
    expect(appJson.expo.version).toMatch(/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/);
    expect(appJson.expo.android.package).toBe('app.arshif');
    expect(appJson.expo.android.allowBackup).toBe(false);
    expect(Number.isInteger(appJson.expo.android.versionCode)).toBe(true);
    expect(appJson.expo.android.versionCode).toBeGreaterThanOrEqual(1);
    expect(appJson.expo.plugins).toContain('./plugins/withNoDataExtraction');
    expect(appJson.expo.plugins).toContain('./plugins/withAndroidReleaseSigning');
  });
});

describe('withAndroidReleaseSigning config plugin', () => {
  it('exports default plugin and applyAndroidReleaseSigning helper', () => {
    expect(typeof withAndroidReleaseSigning).toBe('function');
    expect(typeof withAndroidReleaseSigning.applyAndroidReleaseSigning).toBe('function');
  });

  it('transforms Expo SDK 58 app/build.gradle, preserves debug signing, and wires release signing guard', () => {
    const transformed = withAndroidReleaseSigning.applyAndroidReleaseSigning(
      EXPO_SDK_58_BUILD_GRADLE,
    );

    const signingDebugBlock = extractNamedBlock(transformed, 'signingConfigs', 'debug');
    expect(signingDebugBlock).toContain("storeFile file('debug.keystore')");
    expect(signingDebugBlock).toContain("keyAlias 'androiddebugkey'");

    const signingReleaseBlock = extractNamedBlock(transformed, 'signingConfigs', 'release');
    expect(signingReleaseBlock).toContain(
      "project.findProperty('ARSHIF_UPLOAD_STORE_FILE') ?: System.getenv('ARSHIF_UPLOAD_STORE_FILE')",
    );
    expect(signingReleaseBlock).toContain(
      "project.findProperty('ARSHIF_UPLOAD_STORE_PASSWORD') ?: System.getenv('ARSHIF_UPLOAD_STORE_PASSWORD')",
    );
    expect(signingReleaseBlock).toContain(
      "project.findProperty('ARSHIF_UPLOAD_KEY_ALIAS') ?: System.getenv('ARSHIF_UPLOAD_KEY_ALIAS')",
    );
    expect(signingReleaseBlock).toContain(
      "project.findProperty('ARSHIF_UPLOAD_KEY_PASSWORD') ?: System.getenv('ARSHIF_UPLOAD_KEY_PASSWORD')",
    );
    expect(signingReleaseBlock).toContain('storeFile file(arshifStoreFile)');
    expect(signingReleaseBlock).toContain('storePassword arshifStorePassword');
    expect(signingReleaseBlock).toContain('keyAlias arshifKeyAlias');
    expect(signingReleaseBlock).toContain('keyPassword arshifKeyPassword');

    const buildTypesDebugBlock = extractNamedBlock(transformed, 'buildTypes', 'debug');
    expect(buildTypesDebugBlock).toContain('signingConfig signingConfigs.debug');
    expect(buildTypesDebugBlock).not.toContain('ARSHIF_REQUIRE_RELEASE_SIGNING');

    const buildTypesReleaseBlock = extractNamedBlock(transformed, 'buildTypes', 'release');
    expect(buildTypesReleaseBlock).toContain(
      'signingConfigs.release.storeFile != null && signingConfigs.release.storeFile.exists()',
    );
    expect(buildTypesReleaseBlock).toContain('signingConfig signingConfigs.release');
    expect(buildTypesReleaseBlock).toContain(
      "(project.findProperty('ARSHIF_REQUIRE_RELEASE_SIGNING') ?: System.getenv('ARSHIF_REQUIRE_RELEASE_SIGNING')) == 'true'",
    );
    expect(buildTypesReleaseBlock).toContain(
      'throw new GradleException("ARSHIF_REQUIRE_RELEASE_SIGNING=true but Android release keystore is missing or unreadable")',
    );
    expect(buildTypesReleaseBlock).toContain('signingConfig signingConfigs.debug');
    expect(buildTypesReleaseBlock).toContain('minifyEnabled enableMinifyInReleaseBuilds');
    expect(buildTypesReleaseBlock).toContain('crunchPngs enablePngCrunchInRelease.toBoolean()');
  });

  it('is idempotent when called multiple times', () => {
    const firstPass = withAndroidReleaseSigning.applyAndroidReleaseSigning(
      EXPO_SDK_58_BUILD_GRADLE,
    );
    const secondPass = withAndroidReleaseSigning.applyAndroidReleaseSigning(firstPass);
    expect(secondPass).toBe(firstPass);
  });

  it('wires withAppBuildGradle mod on Expo config and rejects non-groovy build files', async () => {
    const configWithMod = withAndroidReleaseSigning({ name: 'Arshif', slug: 'arshif' }) as {
      mods?: {
        android?: {
          appBuildGradle?: (c: {
            modRequest: Record<string, unknown>;
            modResults: { path: string; language: string; contents: string };
          }) => Promise<{ modResults: { contents: string } }>;
        };
      };
    };

    const mod = configWithMod.mods?.android?.appBuildGradle;
    expect(typeof mod).toBe('function');

    const result = await mod!({
      modRequest: {},
      modResults: {
        path: 'android/app/build.gradle',
        language: 'groovy',
        contents: EXPO_SDK_58_BUILD_GRADLE,
      },
    });
    expect(result.modResults.contents).toContain('ARSHIF_UPLOAD_STORE_FILE');
    expect(result.modResults.contents).toContain('ARSHIF_REQUIRE_RELEASE_SIGNING');

    await expect(
      mod!({
        modRequest: {},
        modResults: {
          path: 'android/app/build.gradle.kts',
          language: 'kt',
          contents: 'android {}',
        },
      }),
    ).rejects.toThrow(/Groovy/i);
  });

  it('throws loudly on malformed build.gradle missing expected anchors', () => {
    expect(() =>
      withAndroidReleaseSigning.applyAndroidReleaseSigning(
        `android { buildTypes { release { signingConfig signingConfigs.debug } } }`,
      ),
    ).toThrow(/signingConfigs/);

    expect(() =>
      withAndroidReleaseSigning.applyAndroidReleaseSigning(
        `android { signingConfigs { debug {} } }`,
      ),
    ).toThrow(/buildTypes/);

    expect(() =>
      withAndroidReleaseSigning.applyAndroidReleaseSigning(
        `android { signingConfigs { debug {} } buildTypes { debug { signingConfig signingConfigs.debug } } }`,
      ),
    ).toThrow(/buildTypes\.release/);

    expect(() =>
      withAndroidReleaseSigning.applyAndroidReleaseSigning(
        `android {
          signingConfigs { debug {} }
          buildTypes {
            debug { signingConfig signingConfigs.debug }
            release { minifyEnabled true }
          }
        }`,
      ),
    ).toThrow(/signingConfig signingConfigs\.debug/);

    expect(() =>
      withAndroidReleaseSigning.applyAndroidReleaseSigning(
        `android {
          signingConfigs {
            debug {
              storeFile file('debug.keystore')
        }`,
      ),
    ).toThrow(/signingConfigs/);
  });
});
