/**
 * Ubah keluaran mentah AI (nominal = string desimal unit besar) menjadi bentuk kontrak (unit terkecil),
 * lalu validasi dengan zod. Murni: tanpa API Deno, diuji jest (src/__tests__/edge-shared.test.ts).
 * Keluaran AI tidak dipercaya: field yang tidak valid dibuang atau diganti nilai aman, bukan diteruskan.
 */
import { CATEGORY_KEYS, ImportResult, ScanResult, ShortcutScreenshotResult, VoiceResult, type CoachResult, type PriceAskRequest } from './contracts.ts';
import { cleanText, decimalToMinor, nonNegativeMinor, normalizeCurrency, positiveMinor } from './money.ts';

type Raw = Record<string, unknown>;
const str = (v: unknown): string => (typeof v === 'string' ? v : v == null ? '' : String(v));
const num01 = (v: unknown): number => {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 0;
};
const ymd = (v: unknown): string | null => {
  const s = str(v);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s ? s : null;
};
/** Jam "HH:MM" dari "9:05", "14.32", "14:32:05"; jam/menit di luar rentang = null. */
const hhmm = (v: unknown): string | null => {
  const m = /^(\d{1,2})[:.](\d{2})(?:[:.]\d{2})?$/.exec(str(v).trim());
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) return null;
  return `${m[1]!.padStart(2, '0')}:${m[2]}`;
};
/** Kunci bawaan, atau kunci kategori pengguna yang dikirim di request; selain itu "other". */
const category = (v: unknown, custom: readonly string[] = []): string =>
  (CATEGORY_KEYS as readonly string[]).includes(str(v)) || custom.includes(str(v)) ? str(v) : 'other';
const arr = (v: unknown): Raw[] => (Array.isArray(v) ? (v.filter((x) => x && typeof x === 'object') as Raw[]) : []);

const rate = (v: unknown): number | null => {
  const n = Number(str(v).replace('%', '').replace(',', '.').trim());
  return str(v).trim() !== '' && Number.isFinite(n) && n >= 0 && n <= 100 ? n : null;
};
const textOrNull = (v: unknown, max: number): string | null => cleanText(str(v)).slice(0, max) || null;
/** Kunci pencocokan nama item vs baris diskon: tanpa diakritik (Ş/S, İ/I), huruf besar, tanpa tanda baca. */
const nameKey = (s: string): string => s.normalize('NFD').replace(/\p{M}/gu, '').toUpperCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/** null = struk tidak terbaca (total kosong/<= 0): pemanggil mengembalikan kuota + 422. */
export function normalizeScan(raw: unknown, fallbackCurrency = 'IDR', custom: readonly string[] = []): ScanResult | null {
  const r = (raw ?? {}) as Raw;
  const currency = normalizeCurrency(str(r.currency), fallbackCurrency);
  const total = positiveMinor(str(r.total), currency);
  if (total === null) return null;

  type Item = ScanResult['items'][number];
  type Discount = ScanResult['discounts'][number];
  const items: Item[] = [];
  const discounts: Discount[] = [];
  for (const it of arr(r.items)) {
    const name = cleanText(str(it.name)).slice(0, 120);
    const signed = decimalToMinor(str(it.total), currency);
    if (!name || signed === null) continue;
    // Model kadang memasukkan baris promosi sebagai item bernilai negatif: pindahkan ke diskon.
    if (signed < 0) {
      discounts.push({ label: null, itemName: name, taxRate: rate(it.taxRate), amount: -signed });
      continue;
    }
    const qtyN = Number(str(it.qty) || '1');
    const qty = Number.isFinite(qtyN) && qtyN > 0 && qtyN < 10_000_000 ? Math.round(qtyN * 1000) / 1000 : 1;
    const unit = nonNegativeMinor(str(it.unitPrice), currency) ?? Math.round(signed / qty);
    items.push({ name, qty, unitPrice: unit, total: signed, discount: 0, taxRate: rate(it.taxRate) });
  }
  for (const d of arr(r.discounts)) {
    // Diskon boleh tercetak negatif ("-3,45"); yang disimpan selalu besarannya.
    const amount = decimalToMinor(str(d.amount), currency);
    if (amount === null || amount === 0) continue;
    discounts.push({ label: textOrNull(d.label, 120), itemName: textOrNull(d.itemName, 120), taxRate: rate(d.taxRate), amount: Math.abs(amount) });
  }
  // Tempelkan tiap diskon ke item yang namanya sama (nama di struk sering terpotong, jadi cek awalan juga).
  for (const d of discounts) {
    if (!d.itemName) continue;
    const key = nameKey(d.itemName);
    const target =
      items.find((i) => nameKey(i.name) === key) ?? items.find((i) => key.length >= 4 && (nameKey(i.name).startsWith(key) || key.startsWith(nameKey(i.name))));
    if (target) target.discount = Math.min(target.total, target.discount + d.amount);
  }
  const discountSum = discounts.reduce((sum, d) => sum + d.amount, 0);

  const taxLines = arr(r.taxLines)
    .map((l) => {
      const rt = rate(l.rate);
      const tax = nonNegativeMinor(str(l.tax), currency);
      return rt === null || tax === null ? null : { rate: rt, tax, gross: nonNegativeMinor(str(l.gross) || null, currency) };
    })
    .filter((x): x is NonNullable<typeof x> => x !== null)
    .slice(0, 10);
  const taxTotal = nonNegativeMinor(str(r.taxTotal ?? r.tax) || null, currency) ?? (taxLines.length ? taxLines.reduce((sum, l) => sum + l.tax, 0) : null);
  const discountTotal = nonNegativeMinor(str(r.discountTotal ?? r.discount) || null, currency) ?? (discounts.length ? discountSum : null);

  const conf = (r.confidence ?? {}) as Raw;
  const parsed = ScanResult.safeParse({
    merchant: cleanText(str(r.merchant)).slice(0, 120),
    date: ymd(r.date),
    time: hhmm(r.time),
    currency,
    subtotal: nonNegativeMinor(str(r.subtotal) || null, currency),
    tax: taxTotal,
    service: nonNegativeMinor(str(r.service) || null, currency),
    discount: discountTotal,
    total,
    items: items.slice(0, 80),
    discounts: discounts.slice(0, 80),
    taxLines,
    taxIncluded: r.taxIncluded !== false,
    storeAddress: textOrNull(r.storeAddress, 240),
    storeTaxId: textOrNull(r.storeTaxId, 80),
    receiptNo: textOrNull(r.receiptNo, 60),
    paymentMethod: textOrNull(r.paymentMethod, 60),
    categoryKey: category(r.categoryKey, custom),
    confidence: { merchant: num01(conf.merchant), date: num01(conf.date), total: num01(conf.total), items: num01(conf.items) },
  });
  return parsed.success ? parsed.data : null;
}

/** Akun hanya boleh dari daftar milik pengguna yang dikirim klien; selain itu null + petunjuk. */
export function normalizeVoice(raw: unknown, ctx: { accountIds: string[]; defaultCurrency: string; today: string; categories?: readonly string[] }): VoiceResult {
  const r = (raw ?? {}) as Raw;
  const items = arr(r.items)
    .map((it) => {
      const currency = normalizeCurrency(str(it.currency), ctx.defaultCurrency);
      const amount = positiveMinor(str(it.amount), currency);
      if (amount === null) return null;
      const accountId = ctx.accountIds.includes(str(it.accountId)) ? str(it.accountId) : null;
      const hint = cleanText(str(it.accountHint)).slice(0, 60);
      return {
        type: str(it.type) === 'income' ? ('income' as const) : ('expense' as const),
        merchant: cleanText(str(it.merchant)).slice(0, 120),
        amount,
        currency,
        accountId,
        accountHint: accountId ? null : hint || null,
        categoryKey: category(it.categoryKey, ctx.categories),
        date: ymd(it.date) ?? ctx.today,
        note: cleanText(str(it.note)).slice(0, 200) || null,
        placeHint: cleanText(str(it.placeHint)).slice(0, 120) || null,
        time: hhmm(it.time),
      };
    })
    .filter((x): x is NonNullable<typeof x> => x !== null)
    .slice(0, 20);
  return VoiceResult.parse({ transcript: cleanText(str(r.transcript)).slice(0, 2000), items });
}

export function normalizeStatement(raw: unknown, fallbackCurrency: string, custom: readonly string[] = []): ImportResult {
  const r = (raw ?? {}) as Raw;
  // Mata uang dokumen dulu; akun tujuan hanya cadangan terakhir (PDF bank Indonesia ke akun RM tetap IDR).
  const statementCurrency = normalizeCurrency(str(r.currency), fallbackCurrency);
  const rows = arr(r.rows)
    .map((row) => {
      const currency = normalizeCurrency(str(row.currency), statementCurrency);
      const amount = positiveMinor(str(row.amount).replace(/^-/, ''), currency);
      const date = ymd(row.date);
      const description = cleanText(str(row.description)).slice(0, 200);
      if (amount === null || !date || !description) return null;
      return {
        date,
        description,
        type: str(row.type) === 'income' ? ('income' as const) : ('expense' as const),
        amount,
        currency,
        categoryKey: category(row.categoryKey, custom),
        time: hhmm(row.time),
      };
    })
    .filter((x): x is NonNullable<typeof x> => x !== null)
    .slice(0, 1000);
  const pages = Number.isInteger(r.pages) && (r.pages as number) >= 0 ? (r.pages as number) : 0;
  const rawClosing =
    r.closingBalance === null || r.closingBalance === undefined || str(r.closingBalance).trim() === ''
      ? null
      : decimalToMinor(str(r.closingBalance), statementCurrency);
  const maxRowDate = rows.reduce<string | null>((max, x) => (max === null || x.date > max ? x.date : max), null);
  const rawClosingDate = ymd(r.closingDate) ?? (rawClosing !== null ? maxRowDate : null);
  return ImportResult.parse({
    rows,
    pages,
    ...(rawClosing !== null ? { closingBalance: rawClosing, closingDate: rawClosingDate, closingCurrency: statementCurrency } : {}),
  });
}

/** Narasi Coach: tepat 3 aksi, tanpa em dash, panjang dibatasi. null = keluaran tidak layak. */
export function normalizeCoach(raw: unknown): Omit<CoachResult, 'cached'> | null {
  const r = (raw ?? {}) as Raw;
  const narration = cleanText(str(r.narration)).slice(0, 800);
  const actions = (Array.isArray(r.actions) ? r.actions : []).map((a) => cleanText(str(a)).slice(0, 160)).filter(Boolean).slice(0, 3);
  if (!narration || actions.length !== 3) return null;
  return { narration, actions };
}

/** Jawaban Tanya Coach: teks dibersihkan (tanpa em dash, tanpa penanda daftar/markdown), dibatasi panjangnya. */
export function normalizeAsk(raw: unknown): { answer: string; points: string[]; tip: string | null } | null {
  const r = (raw ?? {}) as Raw;
  const answer = cleanAnswer(str(r.answer)).slice(0, 600);
  if (!answer) return null;
  const points = (Array.isArray(r.points) ? r.points : [])
    .map((p) => cleanText(str(p)).replace(/^([-*\u2022]|\d+[.)])\s*/, '').replace(/\*\*/g, '').slice(0, 220))
    .filter(Boolean)
    .slice(0, 4);
  const tip = cleanText(str(r.tip)).replace(/\*\*/g, '').slice(0, 240) || null;
  return { answer: answer.replace(/\*\*/g, ''), points, tip };
}

/** Seperti cleanText, tapi baris baru dipertahankan (daftar singkat). */
function cleanAnswer(s: string): string {
  return s
    .replace(/\s*[—–]\s*/g, ', ')
    .split('\n')
    .map((l) => l.replace(/[ \t]+/g, ' ').trim())
    .filter((l, i, a) => l || (i > 0 && a[i - 1]))
    .join('\n')
    .trim();
}

/** Desimal target mengikuti besaran harga: Rp 5.200 -> bulat, $342,37 -> 2 desimal, koin murah -> 6..10 desimal. */
const priceDecimals = (live: number) => (live >= 1000 ? 0 : live >= 1 ? 2 : live >= 1e-4 ? 6 : 10);

/**
 * Jawaban harga wajar yang aman ditampilkan. Kisaran wajib masuk akal terhadap harga live (0,5x sampai 2x); di luar itu
 * dianggap AI salah baca angka dan ditolak (kuota dikembalikan oleh runAiJob). Vonis dihitung dari angka, bukan teks AI.
 */
export function normalizePrice(raw: unknown, live: number, currency: string):
  | { verdict: 'cheap' | 'fair' | 'expensive'; targetLow: number; targetHigh: number; livePrice: number; currency: string; reasons: string[] }
  | null {
  const r = (raw ?? {}) as Raw;
  let low = Number(r.targetLow);
  let high = Number(r.targetHigh);
  if (!Number.isFinite(low) || !Number.isFinite(high) || low <= 0 || high <= 0) return null;
  if (low > high) [low, high] = [high, low];
  if (low < live * 0.5 || high > live * 2) return null;
  const d = priceDecimals(live);
  low = Number(low.toFixed(d));
  high = Number(high.toFixed(d));
  const reasons = (Array.isArray(r.reasons) ? r.reasons : [])
    .map((x) => cleanText(str(x)).replace(/\*\*/g, '').slice(0, 220))
    .filter(Boolean)
    .slice(0, 3);
  if (reasons.length === 0) return null;
  const verdict = live < low ? 'cheap' : live > high ? 'expensive' : 'fair';
  return { verdict, targetLow: low, targetHigh: high, livePrice: live, currency, reasons };
}

/**
 * Rekonsiliasi harga live dari server (`asset_prices`) terhadap input klien, serta hitung ulang `changePct`
 * ketika harga server berbeda dan harga beli tersedia.
 */
export function reconcileLiveAsset(
  asset: PriceAskRequest['asset'],
  priceRow: { price: unknown; currency: unknown } | null,
): PriceAskRequest['asset'] {
  const serverLive = priceRow && priceRow.currency === asset.currency && Number(priceRow.price) > 0 ? Number(priceRow.price) : asset.livePrice;
  let changePct = asset.changePct;
  if (serverLive !== asset.livePrice && asset.buyPrice !== null && asset.buyPrice > 0) {
    const rawPct = Math.round(((serverLive - asset.buyPrice) / asset.buyPrice) * 1000) / 10;
    changePct = Number.isFinite(rawPct) ? Math.max(-100, Math.min(100000, rawPct)) : asset.changePct;
  }
  return { ...asset, livePrice: serverLive, changePct };
}

const BANK_HINT_ALIASES: Record<string, string> = {
  mybca: 'bca',
  mbca: 'bca',
  bcamobile: 'bca',
  bankbca: 'bca',
  livin: 'mandiri',
  livinbymandiri: 'mandiri',
  bankmandiri: 'mandiri',
  brimo: 'bri',
  bankbri: 'bri',
  wondr: 'bni',
  wondrbybni: 'bni',
  bnimobile: 'bni',
  bankbni: 'bni',
  byond: 'bsi',
  byondbybsi: 'bsi',
  bsimobile: 'bsi',
  banksyariahindonesia: 'bsi',
  octo: 'cimbniaga',
  octomobile: 'cimbniaga',
  octobycimbniaga: 'cimbniaga',
  permatame: 'permata',
  permatamobilex: 'permata',
  bankpermata: 'permata',
  bankjago: 'jago',
  blubybcadigital: 'blu',
  bcadigital: 'blu',
  bankseabank: 'seabank',
  gojek: 'gopay',
  shopee: 'shopeepay',
  touchngo: 'tng',
  tngdigital: 'tng',
  tngewallet: 'tng',
  maybank2u: 'maybank',
  mae: 'maybank',
  cimbclicks: 'cimb',
  pbe: 'publicbank',
  garantibbva: 'garanti',
  isbankasi: 'isbank',
  iscep: 'isbank',
  ziraatbankasi: 'ziraat',
  ziraatmobil: 'ziraat',
  tunai: 'cash',
};

/** Normalizes bank/wallet hint into a safe lowercase alphanumeric key (^[a-z0-9]{1,24}$), or null. */
export function normalizeBankHint(raw: unknown): string | null {
  const cleaned = str(raw).toLowerCase().replace(/[^a-z0-9]/g, '');
  if (!cleaned) return null;
  const mapped = BANK_HINT_ALIASES[cleaned] ?? cleaned;
  return /^[a-z0-9]{1,24}$/.test(mapped) ? mapped : mapped.slice(0, 24) || null;
}

/**
 * Normalizes Gemini Vision output for Back Tap screenshot captures.
 * Returns null when isTransaction is false or amount is missing / <= 0 (caller refunds quota + 422).
 */
export function normalizeShortcutScreenshot(
  raw: unknown,
  ctx: { accountIds: string[]; defaultCurrency: string; today?: string; categories?: readonly string[] },
): ShortcutScreenshotResult | null {
  const r = (raw ?? {}) as Raw;
  if (r.isTransaction !== true) return null;

  const currency = normalizeCurrency(str(r.currency), ctx.defaultCurrency);
  const amount = positiveMinor(str(r.amount), currency);
  if (amount === null) return null;

  const accountId = ctx.accountIds.includes(str(r.accountId)) ? str(r.accountId) : null;
  const conf = (r.confidence ?? {}) as Raw;

  const parsed = ShortcutScreenshotResult.safeParse({
    isTransaction: true,
    type: str(r.type) === 'income' ? 'income' : 'expense',
    merchant: cleanText(str(r.merchant)).slice(0, 120),
    amount,
    currency,
    bankHint: normalizeBankHint(r.bankHint),
    accountId,
    categoryKey: category(r.categoryKey, ctx.categories),
    date: ymd(r.date),
    time: hhmm(r.time),
    paymentMethod: textOrNull(r.paymentMethod, 60),
    summary: textOrNull(r.summary, 200),
    confidence: {
      merchant: num01(conf.merchant),
      amount: num01(conf.amount),
      type: num01(conf.type),
    },
  });
  return parsed.success ? parsed.data : null;
}
