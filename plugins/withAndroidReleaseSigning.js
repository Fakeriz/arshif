/**
 * Konfigurasi release signing Android pada android/app/build.gradle saat `expo prebuild`.
 * Membaca properti Gradle atau environment variable untuk keystore rilis
 * (`ARSHIF_UPLOAD_STORE_FILE`, `ARSHIF_UPLOAD_STORE_PASSWORD`, `ARSHIF_UPLOAD_KEY_ALIAS`,
 * `ARSHIF_UPLOAD_KEY_PASSWORD`) dan menggagalkan build rilis bila `ARSHIF_REQUIRE_RELEASE_SIGNING=true`
 * tetapi keystore rilis tidak ada atau tidak dapat dibaca.
 */
const { withAppBuildGradle } = require('expo/config-plugins');

const RELEASE_SIGNING_MARKER = 'ARSHIF_UPLOAD_STORE_FILE';

/**
 * Mask Groovy comments and string literals with spaces while preserving indices and line endings.
 */
function maskGroovyCommentsAndStrings(src) {
  const out = src.split('');
  const len = src.length;
  let i = 0;

  const maskChar = (idx) => {
    if (out[idx] !== '\r' && out[idx] !== '\n') {
      out[idx] = ' ';
    }
  };

  function skipQuoted(quote, allowInterp) {
    const qLen = quote.length;
    for (let k = 0; k < qLen && i < len; k += 1) {
      maskChar(i);
      i += 1;
    }
    while (i < len) {
      if (src.startsWith(quote, i)) {
        for (let k = 0; k < qLen && i < len; k += 1) {
          maskChar(i);
          i += 1;
        }
        return;
      }
      if (src[i] === '\\' && i + 1 < len) {
        maskChar(i);
        maskChar(i + 1);
        i += 2;
        continue;
      }
      if (allowInterp && src[i] === '$' && src[i + 1] === '{') {
        maskChar(i);
        maskChar(i + 1);
        i += 2;
        skipInterpolation();
        continue;
      }
      if (qLen === 1 && (src[i] === '\n' || src[i] === '\r')) {
        return;
      }
      maskChar(i);
      i += 1;
    }
  }

  function skipInterpolation() {
    let depth = 1;
    while (i < len && depth > 0) {
      if (src[i] === '/' && src[i + 1] === '/') {
        while (i < len && src[i] !== '\n' && src[i] !== '\r') {
          maskChar(i);
          i += 1;
        }
        continue;
      }
      if (src[i] === '/' && src[i + 1] === '*') {
        maskChar(i);
        maskChar(i + 1);
        i += 2;
        while (i < len && !(src[i] === '*' && src[i + 1] === '/')) {
          maskChar(i);
          i += 1;
        }
        if (i + 1 < len) {
          maskChar(i);
          maskChar(i + 1);
          i += 2;
        }
        continue;
      }
      if (src.startsWith("'''", i)) {
        skipQuoted("'''", false);
        continue;
      }
      if (src.startsWith('"""', i)) {
        skipQuoted('"""', true);
        continue;
      }
      if (src[i] === "'") {
        skipQuoted("'", false);
        continue;
      }
      if (src[i] === '"') {
        skipQuoted('"', true);
        continue;
      }
      if (src[i] === '{') depth += 1;
      else if (src[i] === '}') depth -= 1;
      maskChar(i);
      i += 1;
    }
  }

  while (i < len) {
    if (src[i] === '/' && src[i + 1] === '/') {
      while (i < len && src[i] !== '\n' && src[i] !== '\r') {
        maskChar(i);
        i += 1;
      }
      continue;
    }
    if (src[i] === '/' && src[i + 1] === '*') {
      maskChar(i);
      maskChar(i + 1);
      i += 2;
      while (i < len && !(src[i] === '*' && src[i + 1] === '/')) {
        maskChar(i);
        i += 1;
      }
      if (i + 1 < len) {
        maskChar(i);
        maskChar(i + 1);
        i += 2;
      }
      continue;
    }
    if (src.startsWith("'''", i)) {
      skipQuoted("'''", false);
      continue;
    }
    if (src.startsWith('"""', i)) {
      skipQuoted('"""', true);
      continue;
    }
    if (src[i] === "'") {
      skipQuoted("'", false);
      continue;
    }
    if (src[i] === '"') {
      skipQuoted('"', true);
      continue;
    }
    i += 1;
  }

  return out.join('');
}

/**
 * Find a Groovy block `<name> { ... }` within `[rangeStart, rangeEnd)`.
 */
function findNamedBlock(masked, name, rangeStart = 0, rangeEnd = masked.length, directChildOnly = false) {
  const headerRegex = new RegExp(`^${name}\\s*\\{`);
  let depth = 0;

  for (let i = rangeStart; i < rangeEnd; i += 1) {
    const ch = masked[i];
    if (ch === '{') {
      depth += 1;
      continue;
    }
    if (ch === '}') {
      depth -= 1;
      if (depth < 0) return null;
      continue;
    }
    if (directChildOnly && depth !== 0) continue;

    const prev = i > rangeStart ? masked[i - 1] : '';
    if (prev && /[\w.]/.test(prev)) continue;
    if (!masked.startsWith(name, i)) continue;

    const match = headerRegex.exec(masked.slice(i, rangeEnd));
    if (!match) continue;

    const openBrace = i + match[0].length - 1;
    let blockDepth = 1;
    for (let j = openBrace + 1; j < rangeEnd; j += 1) {
      if (masked[j] === '{') blockDepth += 1;
      else if (masked[j] === '}') {
        blockDepth -= 1;
        if (blockDepth === 0) {
          return { headerStart: i, openBrace, closeBrace: j };
        }
      }
    }
    return null;
  }

  return null;
}

function getLineIndent(src, index) {
  const lineStart = src.lastIndexOf('\n', index - 1) + 1;
  const match = /^[ \t]*/.exec(src.slice(lineStart, index));
  return match ? match[0] : '';
}

function detectIndentStep(contents, masked, parentBlock, baseIndent) {
  const debugBlock = findNamedBlock(
    masked,
    'debug',
    parentBlock.openBrace + 1,
    parentBlock.closeBrace,
    true,
  );
  if (!debugBlock) return '    ';
  const childIndent = getLineIndent(contents, debugBlock.headerStart);
  if (childIndent.length > baseIndent.length && childIndent.startsWith(baseIndent)) {
    return childIndent.slice(baseIndent.length);
  }
  return '    ';
}

/**
 * Transform android/app/build.gradle contents to support Android release keystore signing.
 * Idempotent: returns `contents` unchanged if `ARSHIF_UPLOAD_STORE_FILE` is already present.
 */
function applyAndroidReleaseSigning(contents) {
  if (typeof contents !== 'string') {
    throw new Error('applyAndroidReleaseSigning expected a string build.gradle contents');
  }
  if (contents.includes(RELEASE_SIGNING_MARKER)) {
    return contents;
  }

  const masked = maskGroovyCommentsAndStrings(contents);
  const eol = contents.includes('\r\n') ? '\r\n' : '\n';

  const signingConfigsBlock = findNamedBlock(masked, 'signingConfigs');
  if (!signingConfigsBlock) {
    throw new Error(
      'withAndroidReleaseSigning: could not find "signingConfigs {" block in android/app/build.gradle',
    );
  }

  const existingReleaseSigning = findNamedBlock(
    masked,
    'release',
    signingConfigsBlock.openBrace + 1,
    signingConfigsBlock.closeBrace,
    true,
  );
  if (existingReleaseSigning) {
    throw new Error(
      'withAndroidReleaseSigning: "signingConfigs.release" already exists without ARSHIF_UPLOAD_STORE_FILE',
    );
  }

  const buildTypesBlock = findNamedBlock(masked, 'buildTypes');
  if (!buildTypesBlock) {
    throw new Error(
      'withAndroidReleaseSigning: could not find "buildTypes {" block in android/app/build.gradle',
    );
  }

  const releaseBuildTypeBlock = findNamedBlock(
    masked,
    'release',
    buildTypesBlock.openBrace + 1,
    buildTypesBlock.closeBrace,
    true,
  );
  if (!releaseBuildTypeBlock) {
    throw new Error(
      'withAndroidReleaseSigning: could not find "buildTypes.release {" block in android/app/build.gradle',
    );
  }

  const releaseBodyStart = releaseBuildTypeBlock.openBrace + 1;
  const releaseBodyEnd = releaseBuildTypeBlock.closeBrace;
  const releaseBodyMasked = masked.slice(releaseBodyStart, releaseBodyEnd);
  const debugSigningMatch = /^([ \t]*)signingConfig\s+signingConfigs\.debug\b[ \t]*(?=\r?$)/m.exec(
    releaseBodyMasked,
  );
  if (!debugSigningMatch) {
    throw new Error(
      'withAndroidReleaseSigning: could not find "signingConfig signingConfigs.debug" inside buildTypes.release in android/app/build.gradle',
    );
  }

  const signingBaseIndent = getLineIndent(contents, signingConfigsBlock.headerStart);
  const signingStep = detectIndentStep(contents, masked, signingConfigsBlock, signingBaseIndent);
  const signingChildIndent = `${signingBaseIndent}${signingStep}`;
  const signingBodyIndent = `${signingChildIndent}${signingStep}`;
  const signingInnerIndent = `${signingBodyIndent}${signingStep}`;

  const releaseSigningBlock = [
    `${signingChildIndent}release {`,
    `${signingBodyIndent}def arshifStoreFile = project.findProperty('ARSHIF_UPLOAD_STORE_FILE') ?: System.getenv('ARSHIF_UPLOAD_STORE_FILE')`,
    `${signingBodyIndent}def arshifStorePassword = project.findProperty('ARSHIF_UPLOAD_STORE_PASSWORD') ?: System.getenv('ARSHIF_UPLOAD_STORE_PASSWORD')`,
    `${signingBodyIndent}def arshifKeyAlias = project.findProperty('ARSHIF_UPLOAD_KEY_ALIAS') ?: System.getenv('ARSHIF_UPLOAD_KEY_ALIAS')`,
    `${signingBodyIndent}def arshifKeyPassword = project.findProperty('ARSHIF_UPLOAD_KEY_PASSWORD') ?: System.getenv('ARSHIF_UPLOAD_KEY_PASSWORD')`,
    `${signingBodyIndent}if (arshifStoreFile && arshifStorePassword && arshifKeyAlias && arshifKeyPassword) {`,
    `${signingInnerIndent}storeFile file(arshifStoreFile)`,
    `${signingInnerIndent}storePassword arshifStorePassword`,
    `${signingInnerIndent}keyAlias arshifKeyAlias`,
    `${signingInnerIndent}keyPassword arshifKeyPassword`,
    `${signingBodyIndent}}`,
    `${signingChildIndent}}`,
  ].join(eol);

  const closeLineStart = contents.lastIndexOf('\n', signingConfigsBlock.closeBrace - 1) + 1;
  const isCloseOnOwnLine = /^[ \t]*$/.test(
    contents.slice(closeLineStart, signingConfigsBlock.closeBrace),
  );
  const signingEdit = isCloseOnOwnLine
    ? {
        start: closeLineStart,
        end: closeLineStart,
        text: `${releaseSigningBlock}${eol}`,
      }
    : {
        start: signingConfigsBlock.closeBrace,
        end: signingConfigsBlock.closeBrace,
        text: `${eol}${releaseSigningBlock}${eol}${signingBaseIndent}`,
      };

  const buildTypesBaseIndent = getLineIndent(contents, buildTypesBlock.headerStart);
  const buildTypesStep = detectIndentStep(contents, masked, buildTypesBlock, buildTypesBaseIndent);
  const releaseLineIndent = debugSigningMatch[1];
  const releaseInnerIndent = `${releaseLineIndent}${buildTypesStep}`;

  const releaseSigningGuard = [
    `${releaseLineIndent}if (signingConfigs.release.storeFile != null && signingConfigs.release.storeFile.exists()) {`,
    `${releaseInnerIndent}signingConfig signingConfigs.release`,
    `${releaseLineIndent}} else if ((project.findProperty('ARSHIF_REQUIRE_RELEASE_SIGNING') ?: System.getenv('ARSHIF_REQUIRE_RELEASE_SIGNING')) == 'true') {`,
    `${releaseInnerIndent}throw new GradleException("ARSHIF_REQUIRE_RELEASE_SIGNING=true but Android release keystore is missing or unreadable")`,
    `${releaseLineIndent}} else {`,
    `${releaseInnerIndent}signingConfig signingConfigs.debug`,
    `${releaseLineIndent}}`,
  ].join(eol);

  const buildTypesEdit = {
    start: releaseBodyStart + debugSigningMatch.index,
    end: releaseBodyStart + debugSigningMatch.index + debugSigningMatch[0].length,
    text: releaseSigningGuard,
  };

  // Apply bottom-to-top so earlier offsets remain exact.
  const edits = [signingEdit, buildTypesEdit].sort((a, b) => b.start - a.start);
  let next = contents;
  for (const edit of edits) {
    next = next.slice(0, edit.start) + edit.text + next.slice(edit.end);
  }
  return next;
}

const withAndroidReleaseSigning = (config) => {
  return withAppBuildGradle(config, (c) => {
    if (c.modResults.language && c.modResults.language !== 'groovy') {
      throw new Error(
        `withAndroidReleaseSigning only supports Groovy build.gradle (received: ${c.modResults.language})`,
      );
    }
    c.modResults.contents = applyAndroidReleaseSigning(c.modResults.contents);
    return c;
  });
};

module.exports = withAndroidReleaseSigning;
module.exports.applyAndroidReleaseSigning = applyAndroidReleaseSigning;
