import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');

const EXPECTED_PACKAGE = 'app.arshif';
const SEMVER_RE = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

const REQUIRED_PLUGINS = [
  './plugins/withNoDataExtraction',
  './plugins/withAndroidReleaseSigning',
];

const REQUIRED_ASSETS = [
  'assets/images/icon.png',
  'assets/images/android-icon-foreground.png',
  'assets/images/android-icon-background.png',
  'assets/images/android-icon-monochrome.png',
  'assets/images/splash-icon.png',
  'assets/images/splash-icon-light.png',
];

const REQUIRED_MODULES = ['modules/doc-scanner', 'modules/smart-log'];

function printUsage() {
  console.log(
    [
      'Usage: node scripts/android-release-preflight.mjs [options]',
      '',
      'Options:',
      '  --tag <tag>             Verify git release tag matches v<version>',
      '  --allow-tag-mismatch    Allow --tag not matching v<version>',
      '  -h, --help              Show this help message',
    ].join('\n'),
  );
}

function parseCliArgs(argv) {
  let tag = null;
  let allowTagMismatch = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '-h' || arg === '--help') {
      printUsage();
      process.exit(0);
    }
    if (arg === '--allow-tag-mismatch') {
      allowTagMismatch = true;
      continue;
    }
    if (arg === '--tag') {
      const next = argv[i + 1];
      if (!next || next.startsWith('-')) {
        throw new Error('Missing value for --tag');
      }
      tag = next.trim();
      i += 1;
      continue;
    }
    if (arg.startsWith('--tag=')) {
      const val = arg.slice('--tag='.length).trim();
      if (!val) {
        throw new Error('Empty value for --tag');
      }
      tag = val;
      continue;
    }
    throw new Error(`Unknown option: ${arg}`);
  }

  return { tag, allowTagMismatch };
}

function isNonEmptyFile(relPath) {
  const absPath = path.join(REPO_ROOT, relPath);
  if (!fs.existsSync(absPath)) return false;
  const stat = fs.statSync(absPath);
  return stat.isFile() && stat.size > 0;
}

function readJson(relPath, failures) {
  const absPath = path.join(REPO_ROOT, relPath);
  if (!fs.existsSync(absPath)) {
    failures.push(`Missing required file: ${relPath}`);
    return null;
  }
  try {
    return JSON.parse(fs.readFileSync(absPath, 'utf8'));
  } catch (err) {
    failures.push(`Invalid JSON in ${relPath}: ${err instanceof Error ? err.message : String(err)}`);
    return null;
  }
}

function hasPluginEntry(plugins, expectedPlugin) {
  return plugins.some(
    (entry) =>
      entry === expectedPlugin ||
      (Array.isArray(entry) && entry[0] === expectedPlugin),
  );
}

function resolvePluginFile(pluginSpec) {
  const stripped = pluginSpec.replace(/^\.\//, '');
  return stripped.endsWith('.js') ? stripped : `${stripped}.js`;
}

function isTrackedSecretFile(relPath) {
  if (/\.(keystore|jks|p12|pem)$/i.test(relPath)) {
    return true;
  }
  const base = path.posix.basename(relPath);
  if ((base === '.env' || base.startsWith('.env.')) && base !== '.env.example') {
    return true;
  }
  return false;
}

function checkTrackedSecrets(failures) {
  let raw = '';
  try {
    raw = execFileSync('git', ['ls-files', '-z'], {
      cwd: REPO_ROOT,
      encoding: 'utf8',
    });
  } catch (err) {
    failures.push(
      `Failed to run git ls-files for secret hygiene check: ${err instanceof Error ? err.message : String(err)}`,
    );
    return;
  }

  const trackedFiles = raw.split('\0').filter(Boolean);
  const flagged = trackedFiles.filter(isTrackedSecretFile);
  for (const file of flagged) {
    failures.push(`Secret hygiene violation: sensitive file tracked in git (${file})`);
  }
}

function main() {
  let options;
  try {
    options = parseCliArgs(process.argv.slice(2));
  } catch (err) {
    console.error(`[android-release-preflight] ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  }

  const failures = [];

  const pkg = readJson('package.json', failures);
  const appCfg = readJson('app.json', failures);
  const expo = appCfg?.expo && typeof appCfg.expo === 'object' ? appCfg.expo : null;

  if (appCfg && !expo) {
    failures.push('app.json is missing top-level "expo" object');
  }

  const pkgVersion = typeof pkg?.version === 'string' ? pkg.version : '';
  const expoVersion = typeof expo?.version === 'string' ? expo.version : '';

  if (!SEMVER_RE.test(pkgVersion)) {
    failures.push(`package.json version "${pkgVersion}" is not valid X.Y.Z semver`);
  }
  if (!SEMVER_RE.test(expoVersion)) {
    failures.push(`app.json expo.version "${expoVersion}" is not valid X.Y.Z semver`);
  }
  if (pkgVersion && expoVersion && pkgVersion !== expoVersion) {
    failures.push(
      `Version mismatch: package.json version (${pkgVersion}) !== app.json expo.version (${expoVersion})`,
    );
  }

  const androidCfg = expo?.android && typeof expo.android === 'object' ? expo.android : null;
  if (!androidCfg) {
    failures.push('app.json is missing expo.android object');
  } else {
    if (androidCfg.package !== EXPECTED_PACKAGE) {
      failures.push(
        `app.json expo.android.package must be "${EXPECTED_PACKAGE}", got "${String(androidCfg.package)}"`,
      );
    }
    if (!Number.isInteger(androidCfg.versionCode) || androidCfg.versionCode < 1) {
      failures.push(
        `app.json expo.android.versionCode must be an integer >= 1, got ${JSON.stringify(androidCfg.versionCode)}`,
      );
    }
  }

  const plugins = Array.isArray(expo?.plugins) ? expo.plugins : [];
  if (!Array.isArray(expo?.plugins)) {
    failures.push('app.json expo.plugins must be an array');
  }
  for (const pluginSpec of REQUIRED_PLUGINS) {
    if (!hasPluginEntry(plugins, pluginSpec)) {
      failures.push(`app.json expo.plugins is missing "${pluginSpec}"`);
    }
    const pluginFile = resolvePluginFile(pluginSpec);
    if (!isNonEmptyFile(pluginFile)) {
      failures.push(`Missing or empty plugin file on disk: ${pluginFile}`);
    }
  }

  for (const assetPath of REQUIRED_ASSETS) {
    if (!isNonEmptyFile(assetPath)) {
      failures.push(`Missing or empty Android asset: ${assetPath}`);
    }
  }

  for (const modDir of REQUIRED_MODULES) {
    const configRel = path.posix.join(modDir, 'expo-module.config.json');
    const gradleRel = path.posix.join(modDir, 'android', 'build.gradle');
    readJson(configRel, failures);
    if (!isNonEmptyFile(gradleRel)) {
      failures.push(`Missing or empty local module Gradle file: ${gradleRel}`);
    }
  }

  if (options.tag !== null && !options.allowTagMismatch) {
    const expectedTag = `v${expoVersion}`;
    if (!SEMVER_RE.test(expoVersion)) {
      failures.push(`Cannot validate --tag "${options.tag}" because expo.version is invalid`);
    } else if (options.tag !== expectedTag) {
      failures.push(
        `Release tag mismatch: --tag "${options.tag}" does not match expected "${expectedTag}" (pass --allow-tag-mismatch to override)`,
      );
    }
  }

  checkTrackedSecrets(failures);

  if (failures.length > 0) {
    console.error(`[android-release-preflight] FAILED (${failures.length} issue(s)):`);
    for (const item of failures) {
      console.error(`  - ${item}`);
    }
    process.exit(1);
  }

  const tagSummary =
    options.tag !== null
      ? ` tag=${options.tag}${options.allowTagMismatch && options.tag !== `v${expoVersion}` ? ' (mismatch-allowed)' : ''}`
      : '';
  console.log(
    `[android-release-preflight] OK: package=${EXPECTED_PACKAGE} version=${expoVersion} versionCode=${androidCfg.versionCode}${tagSummary} plugins=${REQUIRED_PLUGINS.length} assets=${REQUIRED_ASSETS.length} modules=${REQUIRED_MODULES.length} secrets=clean`,
  );
}

main();
