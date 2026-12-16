/**
 * Kontrak request/response Edge Functions Arshif. Dipakai server (Deno) dan klien (Expo) supaya
 * keduanya memvalidasi bentuk yang sama (PRD Bab 9: validasi Zod di klien dan server).
 * Tanpa API Deno/Node di sini: hanya zod dan TypeScript murni.
 *
 * Nominal SELALU integer unit terkecil mata uangnya (Rp 45.000 = 45000, RM 12.50 = 1250).
 */
import { z } from 'zod';

export const LANGS = ['id', 'ms', 'tr', 'en'] as const;
export const Lang = z.enum(LANGS);
export type Lang = z.infer<typeof Lang>;

export const CATEGORY_KEYS = [
  'groceries', 'food', 'transport', 'fuel', 'housing', 'utilities', 'phone', 'health', 'education', 'hangout',
  'shopping', 'entertainment', 'travel', 'gift', 'bills', 'savings', 'debt', 'salary', 'investment_income', 'bank', 'other',
] as const;
export const CategoryKey = z.enum(CATEGORY_KEYS);
/** Kunci kategori di hasil AI: bawaan atau kategori buatan pengguna (aturan sama dengan kolom category_key). */
export const CategoryRef = z.string().regex(/^[a-z_]{1,32}$/);
/** Kategori buatan pengguna yang boleh dipilih AI. Kunci "u_" + huruf; nama pendek (masuk ke prompt). */
export const CustomCategoryInput = z.object({ key: z.string().regex(/^u_[a-z]{4,30}$/), name: z.string().trim().min(1).max(24), type: z.enum(['expense', 'income']) });
export type CustomCategoryInput = z.infer<typeof CustomCategoryInput>;
const CustomCategories = z.array(CustomCategoryInput).max(40).default([]);

const isRealYmd = (v: string): boolean => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
};

const Currency = z.string().regex(/^[A-Z]{3}$/);
const Ymd = z.string().refine(isRealYmd, 'invalid_ymd');
const Minor = z.number().int().nonnegative();
const Uuid = z.string().uuid();
/** Path storage milik pengguna: "<user_id>/<nama berkas>". Kepemilikan dicek ulang di server. */
const StoragePath = z.string().regex(/^[0-9a-f-]{36}\/[A-Za-z0-9._-]{1,80}$/);

/** Kode error yang dipahami klien. HTTP status dipilih server, klien membaca `error`. */
export const ErrorCode = z.enum([
  'unauthorized', 'bad_request', 'rate_limited', 'quota', 'unreadable', 'encrypted_pdf', 'too_large', 'ai_failed', 'not_found', 'server',
  'forbidden', 'not_configured', 'provider_error', 'conflict',
]);
export type ErrorCode = z.infer<typeof ErrorCode>;
export const ErrorBody = z.object({ error: ErrorCode, quotaKey: z.string().optional(), message: z.string().optional() });

// ------------------------------------------------------------------ scan-receipt (FR-OCR-2/3)
export const ScanRequest = z.object({ path: StoragePath, lang: Lang, categories: CustomCategories });
/** total = harga sebelum diskon; discount = jumlah diskon promosi yang menempel ke item ini. */
export const ScanItem = z.object({
  name: z.string().min(1).max(120),
  qty: z.number().positive(),
  unitPrice: Minor,
  total: Minor,
  discount: Minor.default(0),
  /** Tarif pajak item dalam persen (KDV %10 -> 10), null bila tidak tercetak. */
  taxRate: z.number().min(0).max(100).nullable().default(null),
});
/** Baris promosi/diskon. amount positif (ditampilkan sebagai pengurang). */
export const ScanDiscount = z.object({
  label: z.string().max(120).nullable(),
  itemName: z.string().max(120).nullable(),
  taxRate: z.number().min(0).max(100).nullable(),
  amount: Minor.positive(),
});
/** Rincian pajak per tarif: tax = pajak, gross = total termasuk pajak (KDV'Li TOPLAM). */
export const ScanTaxLine = z.object({ rate: z.number().min(0).max(100), tax: Minor, gross: Minor.nullable() });
export const ScanResult = z.object({
  merchant: z.string().max(120),
  date: Ymd.nullable(),
  time: z.string().regex(/^\d{2}:\d{2}$/).nullable(),
  currency: Currency,
  subtotal: Minor.nullable(),
  tax: Minor.nullable(),
  service: Minor.nullable(),
  discount: Minor.nullable(),
  total: Minor.positive(),
  items: z.array(ScanItem).max(80),
  discounts: z.array(ScanDiscount).max(80).default([]),
  taxLines: z.array(ScanTaxLine).max(10).default([]),
  /** true = harga item sudah termasuk pajak (KDV Turki, PPN di struk ritel): pajak tidak ditambahkan ke total. */
  taxIncluded: z.boolean().default(true),
  storeAddress: z.string().max(240).nullable().default(null),
  storeTaxId: z.string().max(80).nullable().default(null),
  receiptNo: z.string().max(60).nullable().default(null),
  paymentMethod: z.string().max(60).nullable().default(null),
  categoryKey: CategoryRef,
  /** Keyakinan 0–1 per field; < 0,7 ditandai kuning di layar review. */
  confidence: z.object({ merchant: z.number().min(0).max(1), date: z.number().min(0).max(1), total: z.number().min(0).max(1), items: z.number().min(0).max(1) }),
});
export type ScanResult = z.infer<typeof ScanResult>;

// ------------------------------------------------------------------ voice-log (FR-VOICE-1..4)
export const VoiceAccount = z.object({ id: Uuid, name: z.string().max(80), bank: z.string().max(40), currency: Currency });
export const VoiceRequest = z.object({
  audio: z.string().min(16).max(2_800_000).regex(/^[A-Za-z0-9+/]+={0,2}$/), // base64, rekaman maks 60 detik
  mimeType: z.enum(['audio/mp4', 'audio/m4a', 'audio/aac', 'audio/webm', 'audio/ogg', 'audio/wav', 'audio/mpeg']),
  lang: Lang,
  today: Ymd,
  timezone: z.string().max(64),
  defaultCurrency: Currency,
  accounts: z.array(VoiceAccount).max(50),
  categories: CustomCategories,
});
export const VoiceItem = z.object({
  type: z.enum(['income', 'expense']),
  merchant: z.string().max(120),
  amount: Minor.positive(),
  currency: Currency,
  accountId: Uuid.nullable(),
  accountHint: z.string().max(60).nullable(),
  categoryKey: CategoryRef,
  date: Ymd,
  note: z.string().max(200).nullable(),
  /** Nama tempat yang diucapkan ("di Indomaret Kemang"), dicocokkan ke Google Places di layar tinjau. */
  placeHint: z.string().max(120).nullable().default(null),
  /** Jam yang diucapkan ("jam 8 pagi" = 08:00); null = tidak disebut. Default untuk server lama. */
  time: z.string().regex(/^\d{2}:\d{2}$/).nullable().default(null),
});
export const VoiceResult = z.object({ transcript: z.string().max(2000), items: z.array(VoiceItem).max(20) });
export type VoiceResult = z.infer<typeof VoiceResult>;

// ------------------------------------------------------------------ places (lokasi transaksi, Google Places)
const LatLng = z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) });
export const PlacesRequest = z.discriminatedUnion('action', [
  /** Cari teks ("Indomaret Kemang"); near = bias ke sekitar posisi pengguna bila ada. */
  z.object({ action: z.literal('search'), query: z.string().trim().min(2).max(200), lang: Lang, near: LatLng.nullable().default(null) }),
  /** Tempat terdekat dari GPS. */
  z.object({ action: z.literal('nearby'), lang: Lang, at: LatLng }),
  /** Gambar peta statis untuk pin (kunci API tetap di server). */
  z.object({ action: z.literal('map'), at: LatLng, dark: z.boolean().default(false) }),
]);
export const Place = z.object({
  name: z.string().min(1).max(120),
  address: z.string().max(240).nullable(),
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  placeId: z.string().max(300).nullable(),
});
export type Place = z.infer<typeof Place>;
export const PlacesResult = z.object({ places: z.array(Place).max(8) });
/** data URI PNG. */
export const PlaceMapResult = z.object({ image: z.string().startsWith('data:image/png;base64,').max(400_000) });

// ------------------------------------------------------------------ import-statement (FR-PDF-1..4)
export const ImportRequest = z.object({ path: StoragePath, accountId: Uuid, lang: Lang, categories: CustomCategories });
export const StatementRow = z.object({
  date: Ymd,
  description: z.string().min(1).max(200),
  type: z.enum(['income', 'expense']),
  amount: Minor.positive(),
  currency: Currency,
  categoryKey: CategoryRef,
  /** Jam transaksi bila dicetak di rekening koran; null = tidak ada. Default untuk server lama. */
  time: z.string().regex(/^\d{2}:\d{2}$/).nullable().default(null),
});
export const ImportResult = z.object({
  rows: z.array(StatementRow).max(1000),
  pages: z.number().int().nonnegative(),
  /** Saldo akhir tercetak di rekening koran (bisa negatif untuk kartu kredit/cerukan); null bila tidak ada. */
  closingBalance: z.number().int().min(-9_000_000_000_000_000).max(9_000_000_000_000_000).nullable().optional(),
  /** Tanggal akhir periode rekening koran (YYYY-MM-DD); null bila tidak ada. */
  closingDate: Ymd.nullable().optional(),
  /** Mata uang saldo akhir dari dokumen. */
  closingCurrency: Currency.nullable().optional(),
});
export type ImportResult = z.infer<typeof ImportResult>;

// ------------------------------------------------------------------ coach (FR-COACH-2/4): hanya ringkasan angka
export const CoachRequest = z.object({
  lang: Lang,
  weekStart: Ymd,
  score: z.number().int().min(0).max(100),
  pillars: z.array(z.object({ key: z.enum(['savings', 'budget', 'debt', 'emergency', 'bills']), points: z.number(), max: z.number() })).length(5),
  /** Persen dan rasio saja, tidak ada merchant/nominal mentah. */
  facts: z.object({
    spentChangePct: z.number().int().nullable(),
    topCategoryKey: CategoryKey.nullable(),
    noSpendDays: z.number().int().min(0).max(7),
    budgetUsedPct: z.number().int().min(0).max(1000),
    periodElapsedPct: z.number().int().min(0).max(100),
  }),
});
export const CoachResult = z.object({ narration: z.string().min(1).max(800), actions: z.array(z.string().min(1).max(160)).length(3), cached: z.boolean() });
export type CoachResult = z.infer<typeof CoachResult>;

// ------------------------------------------------------------------ Tanya Coach (FR-COACH-3/4, Premium 20/hari)
/** Nominal dalam unit BESAR mata uang utama (Rp 45.000 = 45000, RM 12,50 = 12.5), dibulatkan. Tanpa merchant/catatan. */
const Major = z.number().finite().min(-1e13).max(1e13);
const Pct = z.number().int().min(-1000).max(1000);
export const AskContext = z.object({
  currency: Currency,
  monthlyIncome: Major,
  netWorth: Major,
  period: z.object({ elapsedPct: z.number().int().min(0).max(100), daysLeft: z.number().int().min(0).max(31) }),
  budget: z.object({
    total: Major,
    flexSpent: Major,
    flexLimit: Major,
    safePerDay: Major,
    pace: z.enum(['sesuai', 'agak_cepat', 'terlalu_cepat']),
    buckets: z.array(z.object({ key: z.enum(['needs', 'wants', 'savings']), spent: Major, limit: Major })).length(3),
  }),
  /** Belanja periode ini per kategori (terbesar dulu) + batasnya bila ada. */
  categories: z.array(z.object({ key: CategoryKey, spent: Major, limit: Major.nullable() })).max(21),
  week: z.object({ spent: Major, changePct: Pct.nullable(), noSpendDays: z.number().int().min(0).max(7) }),
  score: z.number().int().min(0).max(100).nullable(),
  pillars: z.array(z.object({ key: z.enum(['savings', 'budget', 'debt', 'emergency', 'bills']), points: z.number(), max: z.number() })).max(5),
});
export type AskContext = z.infer<typeof AskContext>;
export const AskTurn = z.object({ role: z.enum(['user', 'coach']), text: z.string().min(1).max(1500) });
export const AskRequest = z.object({
  lang: Lang,
  question: z.string().trim().min(2).max(300),
  /** Giliran sebelumnya di sesi ini (paling banyak 6), supaya pertanyaan lanjutan dimengerti. */
  history: z.array(AskTurn).max(6),
  context: AskContext,
});
/**
 * Jawaban terstruktur: `answer` = jawaban langsung (1-2 kalimat), `points` = 0-4 poin pendukung berangka,
 * `tip` = satu langkah berikutnya. Server lama hanya mengirim `answer`; poin dan tip opsional.
 */
export const AskResult = z.object({
  answer: z.string().min(1).max(600),
  points: z.array(z.string().min(1).max(220)).max(4).default([]),
  tip: z.string().min(1).max(240).nullable().default(null),
});
export type AskResult = z.infer<typeof AskResult>;

// ------------------------------------------------------------------ Tanya harga wajar (Live Market v2 Fase 5)
/**
 * HANYA angka ringkasan satu aset (FR-COACH-4): kode, pasar, harga live per unit dalam mata uang kutipannya,
 * harga beli per unit (null bila satuan/mata uangnya beda), perubahan % vs harga beli. Tanpa nama, jumlah, catatan.
 */
export const PriceAskRequest = z.object({
  lang: Lang,
  asset: z.object({
    market: z.enum(['IDX', 'US', 'CRYPTO', 'GOLD']),
    symbol: z.string().regex(/^[A-Z0-9.]{1,15}$/),
    currency: Currency,
    livePrice: z.number().finite().positive().max(1e12),
    buyPrice: z.number().finite().positive().max(1e12).nullable(),
    changePct: z.number().finite().min(-100).max(100000).nullable(),
  }).strict(),
}).strict();
export type PriceAskRequest = z.infer<typeof PriceAskRequest>;
export const PriceVerdict = z.enum(['cheap', 'fair', 'expensive']);
/** `verdict` dihitung server dari kisaran target vs harga live (bukan teks AI), jadi selalu konsisten dengan angka. */
export const PriceAskResult = z.object({
  verdict: PriceVerdict,
  targetLow: z.number().finite().positive(),
  targetHigh: z.number().finite().positive(),
  livePrice: z.number().finite().positive(),
  currency: Currency,
  reasons: z.array(z.string().min(1).max(220)).min(1).max(3),
});
export type PriceAskResult = z.infer<typeof PriceAskResult>;

// ------------------------------------------------------------------ delete-account (FR-SET-3)
export const DeleteAccountRequest = z.object({ confirm: z.literal('DELETE') });

// ------------------------------------------------------------------ billing (FR-PAY-1..5)
export const PERIODS = ['monthly', 'yearly'] as const;
export const Period = z.enum(PERIODS);
/** Mata uang web checkout. IDR/MYR lewat Xendit; USD lewat Paddle (Paddle melokalkan ke TRY dan lainnya). */
export const CHECKOUT_CURRENCIES = ['IDR', 'MYR', 'USD'] as const;
export const CheckoutCurrency = z.enum(CHECKOUT_CURRENCIES);
export const PAY_METHODS = ['va', 'qris', 'ewallet', 'fpx', 'card'] as const;
export const PayMethod = z.enum(PAY_METHODS);
export const ORDER_STATUSES = ['pending', 'paid', 'expired', 'failed', 'refunded'] as const;
export const OrderStatus = z.enum(ORDER_STATUSES);

export const CheckoutRequest = z.object({ period: Period, currency: CheckoutCurrency, method: PayMethod });
export const CheckoutResponse = z.object({
  orderId: Uuid,
  provider: z.enum(['xendit', 'paddle']),
  /** Xendit: halaman invoice. Paddle: null, checkout dibuka lewat Paddle.js dengan transactionId. */
  checkoutUrl: z.string().url().nullable(),
  transactionId: z.string().nullable(),
});
export type CheckoutResponse = z.infer<typeof CheckoutResponse>;

/** Cocokkan paket dengan RevenueCat (setelah beli/pulihkan di aplikasi, atau saat membuka halaman status). */
export const SyncResponse = z.object({ plan: z.enum(['free', 'premium']), premiumUntil: z.string().nullable() });
export type SyncResponse = z.infer<typeof SyncResponse>;

/** Aksi admin pada satu pengguna (FR-ADM-2). Grant = pesanan provider 'manual'; cabut = semua grant manual aktif. */
export const AdminUserRequest = z.discriminatedUnion('action', [
  z.object({ action: z.literal('grant'), userId: Uuid, days: z.number().int().min(1).max(3660) }),
  z.object({ action: z.literal('revoke'), userId: Uuid }),
  z.object({ action: z.literal('suspend'), userId: Uuid }),
  z.object({ action: z.literal('unsuspend'), userId: Uuid }),
]);
export const AdminUserResponse = z.object({
  plan: z.enum(['free', 'premium']),
  premiumUntil: z.string().nullable(),
  suspendedAt: z.string().nullable(),
  /** false = kunci RevenueCat belum diisi; grant hanya tercatat di Arshif. */
  revenueCat: z.boolean(),
  /** true = pesanan grant tersimpan tapi aktivasi gagal sesaat; cron mencoba ulang tiap jam. Jangan grant lagi. */
  grantQueued: z.boolean().optional(),
});

/** Sinkron kurs manual dari panel admin (fx-sync dengan token admin, bukan secret cron). */
export const FxSyncResponse = z.object({ date: z.string(), codes: z.number(), backfilledDays: z.number() });

// ------------------------------------------------------------------ symbol-search (pemilih kode aset)
/** Pasar yang dicari lewat server. Kripto memakai daftar statis di aplikasi, emas selalu XAU. */
export const SymbolMarket = z.enum(['IDX', 'US']);
export const SymbolSearchRequest = z.object({ market: SymbolMarket, q: z.string().trim().min(1).max(40) });
/** `code` = kode netral seperti kolom assets.symbol (BBCA, AAPL, BRK.B), bukan simbol Yahoo. */
export const SymbolHit = z.object({ code: z.string().regex(/^[A-Z0-9.]{1,15}$/), name: z.string().min(1).max(80), market: SymbolMarket });
export const SymbolSearchResponse = z.object({ results: z.array(SymbolHit).max(10) });
export type SymbolHit = z.infer<typeof SymbolHit>;

// ------------------------------------------------------------------ asset-chart (deret historis cadangan grafik aset)
export const AssetChartRange = z.enum(['1M', '3M', '12M', '60M', 'ALL']);
export type AssetChartRange = z.infer<typeof AssetChartRange>;
export const AssetChartMarket = z.enum(['IDX', 'US', 'CRYPTO', 'GOLD']);
export type AssetChartMarket = z.infer<typeof AssetChartMarket>;
export const AssetChartRequest = z.object({
  market: AssetChartMarket,
  code: z.string().regex(/^(?=.{1,15}$)[A-Z0-9]+(\.[A-Z0-9]+)*$/),
  range: AssetChartRange,
});
export const AssetChartPoint = z.object({
  dayMs: z.number().finite().positive(),
  value: z.number().finite().positive().max(1e15),
});
export const AssetChartResponse = z.object({
  currency: Currency,
  points: z.array(AssetChartPoint).min(2).max(400),
});
export type AssetChartResponse = z.infer<typeof AssetChartResponse>;

// ------------------------------------------------------------------ health (/health?check=live|ready)
export const HealthResponse = z.object({
  ok: z.boolean(),
  status: z.enum(['live', 'ready', 'degraded']),
  service: z.string(),
  db: z.enum(['ok', 'error', 'timeout']).optional(),
  env: z.enum(['ok', 'missing']).optional(),
  minClientVersion: z.string().optional(),
  ts: z.string(),
});
export type HealthResponse = z.infer<typeof HealthResponse>;

// ------------------------------------------------------------------ shortcut-token & shortcut-capture (Back Tap)
export const ShortcutTokenAction = z.discriminatedUnion('action', [
  z.object({ action: z.literal('status') }),
  z.object({
    action: z.literal('create'),
    label: z.string().trim().min(1).max(40).optional(),
    defaultAccountId: Uuid.nullable().optional(),
    autoApply: z.boolean().optional(),
    timezone: z.string().trim().min(1).max(64).optional(),
  }),
  z.object({
    action: z.literal('rotate'),
    label: z.string().trim().min(1).max(40).optional(),
  }),
  z.object({ action: z.literal('revoke') }),
  z.object({
    action: z.literal('update'),
    label: z.string().trim().min(1).max(40).optional(),
    defaultAccountId: Uuid.nullable().optional(),
    autoApply: z.boolean().optional(),
    timezone: z.string().trim().min(1).max(64).optional(),
  }),
]);
export type ShortcutTokenAction = z.infer<typeof ShortcutTokenAction>;

export const ShortcutTokenInfo = z.object({
  id: Uuid,
  label: z.string(),
  tokenPrefix: z.string(),
  defaultAccountId: Uuid.nullable(),
  autoApply: z.boolean(),
  timezone: z.string(),
  lastUsedAt: z.string().nullable(),
  useCount: z.number().int().nonnegative(),
  createdAt: z.string(),
});
export type ShortcutTokenInfo = z.infer<typeof ShortcutTokenInfo>;

export const ShortcutTokenResponse = z.object({
  active: z.boolean(),
  token: ShortcutTokenInfo.nullable(),
  secret: z.string().optional(),
});
export type ShortcutTokenResponse = z.infer<typeof ShortcutTokenResponse>;

export const ShortcutScreenshotResult = z.object({
  isTransaction: z.boolean(),
  type: z.enum(['expense', 'income']),
  merchant: z.string().max(120),
  amount: Minor.positive(),
  currency: Currency,
  bankHint: z.string().max(24).nullable(),
  accountId: Uuid.nullable(),
  categoryKey: CategoryRef,
  date: Ymd.nullable(),
  time: z.string().regex(/^\d{2}:\d{2}$/).nullable(),
  paymentMethod: z.string().max(60).nullable(),
  summary: z.string().max(200).nullable(),
  confidence: z.object({
    merchant: z.number().min(0).max(1),
    amount: z.number().min(0).max(1),
    type: z.number().min(0).max(1),
  }),
});
export type ShortcutScreenshotResult = z.infer<typeof ShortcutScreenshotResult>;

export const ShortcutCaptureResponse = z.object({
  ok: z.literal(true),
  ping: z.boolean().optional(),
  status: z.enum(['applied', 'review', 'connected']),
  id: Uuid.optional(),
  transactionId: Uuid.nullable().optional(),
  repeat: z.boolean().optional(),
  type: z.enum(['expense', 'income', 'transfer']).optional(),
  amount: Minor.positive().optional(),
  currency: Currency.optional(),
  merchant: z.string().max(120).optional(),
  categoryKey: CategoryRef.optional(),
  accountName: z.string().max(80).nullable().optional(),
  reasons: z.array(z.string()).optional(),
  message: z.string(),
  deepLink: z.string().optional(),
});
export type ShortcutCaptureResponse = z.infer<typeof ShortcutCaptureResponse>;

/** Nama function = path di /functions/v1/<nama>. */
export const FUNCTIONS = {
  scan: 'scan-receipt',
  voice: 'voice-log',
  import: 'import-statement',
  coach: 'coach',
  coachAsk: 'coach-ask',
  fxSync: 'fx-sync',
  deleteAccount: 'delete-account',
  checkout: 'checkout-create',
  entitlementSync: 'entitlement-sync',
  adminUser: 'admin-user',
  places: 'places',
  symbolSearch: 'symbol-search',
  assetChart: 'asset-chart',
  coachPrice: 'coach-price',
  health: 'health',
  shortcutToken: 'shortcut-token',
  shortcutCapture: 'shortcut-capture',
} as const;
