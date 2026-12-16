import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

function printUsage() {
  console.log(
    [
      'Usage: node scripts/android-release-manifest.mjs [options]',
      '',
      'Required:',
      '  --tag <tag>              Release tag (e.g. v1.0.0)',
      '  --version <X.Y.Z>        App versionName',
      '  --version-code <int>     Android versionCode (>= 1)',
      '  --repo <owner/name>      GitHub repository (e.g. Fakeriz/arshif)',
      '  --apk <path>             Path to signed release APK',
      '  --out-dir <dir>          Output directory for manifest files',
      '',
      'Optional:',
      '  --aab <path>             Path to signed release AAB',
      '  --cert-sha256 <hex>      Signing certificate SHA-256 fingerprint',
      '  -h, --help               Show this help message',
    ].join('\n'),
  );
}

function parseCliArgs(argv) {
  const args = {
    tag: '',
    version: '',
    versionCodeRaw: '',
    repo: '',
    apk: '',
    aab: '',
    certSha256: '',
    outDir: '',
  };

  const valueFlags = {
    '--tag': 'tag',
    '--version': 'version',
    '--version-code': 'versionCodeRaw',
    '--repo': 'repo',
    '--apk': 'apk',
    '--aab': 'aab',
    '--cert-sha256': 'certSha256',
    '--out-dir': 'outDir',
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '-h' || arg === '--help') {
      printUsage();
      process.exit(0);
    }

    const eqIdx = arg.indexOf('=');
    const flag = eqIdx >= 0 ? arg.slice(0, eqIdx) : arg;
    const key = valueFlags[flag];
    if (!key) {
      throw new Error(`Unknown option: ${arg}`);
    }

    let val;
    if (eqIdx >= 0) {
      val = arg.slice(eqIdx + 1);
    } else {
      const next = argv[i + 1];
      if (next === undefined || next.startsWith('--')) {
        throw new Error(`Missing value for ${flag}`);
      }
      val = next;
      i += 1;
    }
    args[key] = val.trim();
  }

  const missing = [];
  if (!args.tag) missing.push('--tag');
  if (!args.version) missing.push('--version');
  if (!args.versionCodeRaw) missing.push('--version-code');
  if (!args.repo) missing.push('--repo');
  if (!args.apk) missing.push('--apk');
  if (!args.outDir) missing.push('--out-dir');
  if (missing.length > 0) {
    throw new Error(`Missing required argument(s): ${missing.join(', ')}`);
  }

  const versionCode = Number(args.versionCodeRaw);
  if (!Number.isInteger(versionCode) || versionCode < 1) {
    throw new Error(`Invalid --version-code "${args.versionCodeRaw}": must be an integer >= 1`);
  }
  if (!/^[^/\s]+\/[^/\s]+$/.test(args.repo)) {
    throw new Error(`Invalid --repo "${args.repo}": expected owner/repo`);
  }

  return {
    tag: args.tag,
    version: args.version,
    versionCode,
    repo: args.repo,
    apk: path.resolve(args.apk),
    aab: args.aab ? path.resolve(args.aab) : null,
    certSha256: args.certSha256 || null,
    outDir: path.resolve(args.outDir),
  };
}

function hashFile(filePath, label) {
  if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
    throw new Error(`${label} file not found: ${filePath}`);
  }
  const stat = fs.statSync(filePath);
  const hash = crypto.createHash('sha256');
  return new Promise((resolve, reject) => {
    const stream = fs.createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('error', reject);
    stream.on('end', () => {
      resolve({
        sizeBytes: stat.size,
        sha256: hash.digest('hex'),
      });
    });
  });
}

function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function buildDownloadUrl(repo, tag, fileName) {
  return `https://github.com/${repo}/releases/download/${encodeURIComponent(tag)}/${encodeURIComponent(fileName)}`;
}

function renderReleaseNotes(manifest) {
  const apk = manifest.artifacts.find((a) => a.kind === 'apk');
  const rows = manifest.artifacts
    .map((a) => {
      const kindLabel = a.kind === 'apk' ? 'APK (Sideload Android)' : 'AAB (Play App Bundle)';
      const sizeLabel =
        a.sizeBytes < 1024 ? `${a.sizeBytes} B` : `${formatBytes(a.sizeBytes)} (${a.sizeBytes} B)`;
      return `| \`${a.name}\` | ${kindLabel} | ${sizeLabel} | \`${a.sha256}\` |`;
    })
    .join('\n');

  const certSection = manifest.certSha256
    ? `\`${manifest.certSha256}\``
    : '_Tidak tersedia pada build ini._';

  return [
    `# Arshif ${manifest.tag} (Android)`,
    '',
    `- **Aplikasi:** ${manifest.app} (\`${manifest.package}\`)`,
    `- **Versi:** ${manifest.version} (\`versionCode\` ${manifest.versionCode})`,
    `- **Tanggal Build:** ${manifest.builtAt}`,
    '',
    '## Unduh & Pemasangan di Android (Sideload)',
    '',
    `1. Unduh berkas APK \`${apk ? apk.name : 'Arshif-android.apk'}\` dari daftar aset rilis ini.`,
    '2. *(Opsional, disarankan)* Verifikasi integritas berkas memakai `SHA256SUMS.txt` (`sha256sum -c SHA256SUMS.txt`).',
    '3. Buka berkas `.apk` di perangkat Android. Bila diminta, aktifkan izin **Pasang aplikasi dari sumber ini** (*Install unknown apps*) untuk browser atau pengelola berkas.',
    '4. Jika sudah memasang rilis Arshif resmi sebelumnya, pembaruan bisa dipasang langsung tanpa menghapus data selama tanda tangan sertifikat sama.',
    '',
    '## Catatan Fitur Android',
    '',
    '- **Smart Log (Notification Listener):** Menangkap notifikasi transaksi bank dan dompet digital secara lokal di perangkat agar siap ditinjau ke buku catatan. Mengaktifkan fitur ini memerlukan izin opsional **Akses Notifikasi** (*Notification Access*) di Pengaturan Android.',
    '- **ML Kit Document Scanner:** Pemindai struk dan dokumen berbasis Google Play Services ML Kit dengan pemotongan otomatis sebelum ekstraksi transaksi.',
    '',
    '## Berkas & Checksum SHA-256',
    '',
    '| Berkas | Jenis | Ukuran | SHA-256 |',
    '| :--- | :--- | :--- | :--- |',
    rows,
    '',
    '## Sidik Jari Sertifikat Penandatangan (SHA-256)',
    '',
    certSection,
    '',
  ].join('\n');
}

async function main() {
  let opts;
  try {
    opts = parseCliArgs(process.argv.slice(2));
  } catch (err) {
    console.error(`[android-release-manifest] ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  }

  const artifacts = [];

  const apkInfo = await hashFile(opts.apk, 'APK');
  const apkName = path.basename(opts.apk);
  artifacts.push({
    name: apkName,
    kind: 'apk',
    sizeBytes: apkInfo.sizeBytes,
    sha256: apkInfo.sha256,
    downloadUrl: buildDownloadUrl(opts.repo, opts.tag, apkName),
  });

  if (opts.aab) {
    const aabInfo = await hashFile(opts.aab, 'AAB');
    const aabName = path.basename(opts.aab);
    artifacts.push({
      name: aabName,
      kind: 'aab',
      sizeBytes: aabInfo.sizeBytes,
      sha256: aabInfo.sha256,
      downloadUrl: buildDownloadUrl(opts.repo, opts.tag, aabName),
    });
  }

  const manifest = {
    app: 'Arshif',
    package: 'app.arshif',
    tag: opts.tag,
    version: opts.version,
    versionCode: opts.versionCode,
    repo: opts.repo,
    builtAt: new Date().toISOString(),
    certSha256: opts.certSha256,
    artifacts,
  };

  fs.mkdirSync(opts.outDir, { recursive: true });

  const sha256Sums = `${artifacts.map((a) => `${a.sha256}  ${a.name}`).join('\n')}\n`;
  const manifestJson = `${JSON.stringify(manifest, null, 2)}\n`;
  const releaseNotes = renderReleaseNotes(manifest);

  fs.writeFileSync(path.join(opts.outDir, 'SHA256SUMS.txt'), sha256Sums, 'utf8');
  fs.writeFileSync(path.join(opts.outDir, 'release-manifest.json'), manifestJson, 'utf8');
  fs.writeFileSync(path.join(opts.outDir, 'release-notes.md'), releaseNotes, 'utf8');

  console.log(
    `[android-release-manifest] Wrote SHA256SUMS.txt, release-manifest.json, release-notes.md to ${opts.outDir} (${artifacts.length} artifact(s))`,
  );
}

main().catch((err) => {
  console.error(`[android-release-manifest] ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
