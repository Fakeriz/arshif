/**
 * Back Tap / iOS Shortcut capture endpoint.
 * Authenticates via personal token header (`X-Arshif-Token` or `Authorization: Bearer ars_...`).
 * Supports GET/JSON ping, raw image binary, multipart/form-data, JSON base64 image, JSON text,
 * and direct structured transaction payloads. Never persists raw screenshots to Storage.
 */
import type { SupabaseClient } from '@supabase/supabase-js';

import { generateJson } from '../_shared/ai.ts';
import { adminClient, toBase64 } from '../_shared/auth.ts';
import {
  CATEGORY_KEYS,
  CustomCategoryInput,
  type Lang,
  type ShortcutCaptureResponse,
} from '../_shared/contracts.ts';
import { runAiJob } from '../_shared/guard.ts';
import { corsHeaders, createHandler, error, HttpError, json, readJson, serve } from '../_shared/http.ts';
import { logEvent } from '../_shared/logger.ts';
import { detectImageMime } from '../_shared/media.ts';
import { cleanText, EXPONENTS, normalizeCurrency, positiveMinor } from '../_shared/money.ts';
import { normalizeBankHint, normalizeShortcutScreenshot, normalizeVoice } from '../_shared/normalize.ts';
import {
  SHORTCUT_SCREENSHOT_SCHEMA,
  shortcutScreenshotPrompt,
  shortcutTextPrompt,
  VOICE_SCHEMA,
} from '../_shared/prompts.ts';

const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const MAX_JSON_BYTES = 12 * 1024 * 1024;
const MAX_TEXT_CHARS = 1000;
const RATE_PER_MIN = 10;
const RATE_PER_DAY = 150;
const DEFAULT_TIMEZONE = 'Asia/Jakarta';
const TOKEN_RE = /^ars_[A-Za-z0-9_-]{16,124}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const BANK_KEY_RE = /^[a-z0-9]{1,24}$/;
const CAT_RE = /^[a-z_]{1,32}$/;

const PACKAGE_TO_BANK: Record<string, string> = {
  'com.bca.mybca.omni.android': 'bca',
  'com.bca': 'bca',
  'id.bmri.livin': 'mandiri',
  'id.co.bri.brimo': 'bri',
  'id.bni.wondr': 'bni',
  'src.com.bni': 'bni',
  'com.btpn.dc': 'jenius',
  'id.co.cimbniaga.mobile.android': 'cimbniaga',
  'net.myinfosys.PermataMobileX': 'permata',
  'com.bsm.activity2': 'bsi',
  'co.id.bankbsi.superapp': 'bsi',
  'com.jago.digitalBanking': 'jago',
  'com.bcadigital.blu': 'blu',
  'id.co.bankbkemobile.digitalbank': 'seabank',
  'com.gojek.gopay': 'gopay',
  'com.gojek.app': 'gopay',
  'ovo.id': 'ovo',
  'id.dana': 'dana',
  'com.shopeepay.id': 'shopeepay',
  'com.shopee.id': 'shopeepay',
};

const MONEY_FORMAT: Record<string, { pre: string; group: string; dec: string }> = {
  IDR: { pre: 'Rp', group: '.', dec: ',' },
  MYR: { pre: 'RM', group: ',', dec: '.' },
  TRY: { pre: '₺', group: '.', dec: ',' },
  USD: { pre: '$', group: ',', dec: '.' },
  EUR: { pre: '€', group: '.', dec: ',' },
  SGD: { pre: 'S$', group: ',', dec: '.' },
};

type AccountRow = { id: string; name: string; bank: string; currency: string };
type LinkRow = { package: string; account_id: string };
type TokenRow = {
  id: string;
  user_id: string;
  default_account_id: string | null;
  auto_apply: boolean;
  timezone: string;
  use_count: number;
};
type ProfileRow = {
  lang: string | null;
  main_currency: string | null;
  suspended_at: string | null;
  categories: unknown;
};
type ExistingItemRow = {
  id: string;
  status: string;
  transaction_id: string | null;
  type: 'expense' | 'income';
  amount: number | string;
  currency: string;
  merchant: string;
  account_id: string | null;
  reasons: string[] | null;
};
type IngestRpcResult = {
  status: 'applied' | 'review' | 'confirmed' | 'dismissed' | 'undone' | 'disabled';
  id?: string;
  transaction_id?: string | null;
  reasons?: string[];
  repeat?: boolean;
  tx_type?: 'expense' | 'income' | 'transfer';
  category_key?: string;
  account_id?: string | null;
  to_account_id?: string | null;
};

type ParsedPayload =
  | { kind: 'ping' }
  | {
      kind: 'screenshot';
      bytes: Uint8Array;
      mimeType: 'image/jpeg' | 'image/png' | 'image/webp' | 'image/heic';
      mode?: 'auto' | 'review';
      accountHint?: string;
      accountId?: string;
      timezone?: string;
    }
  | {
      kind: 'text';
      text: string;
      mode?: 'auto' | 'review';
      accountHint?: string;
      accountId?: string;
      timezone?: string;
    }
  | {
      kind: 'structured';
      type: 'expense' | 'income';
      amount: number;
      currency: string;
      merchant: string;
      categoryKey?: string;
      date?: string;
      time?: string;
      note?: string;
      mode?: 'auto' | 'review';
      accountHint?: string;
      accountId?: string;
      timezone?: string;
    };

export type ShortcutCaptureDeps = {
  db: () => SupabaseClient;
  generateJson: typeof generateJson;
  now: () => Date;
};

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const buf = new Uint8Array(bytes.byteLength);
  buf.set(bytes);
  const digest = await crypto.subtle.digest('SHA-256', buf);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

async function sha256Text(text: string): Promise<string> {
  return sha256Hex(new TextEncoder().encode(text));
}

function normalizeLang(raw: string | null | undefined): Lang {
  if (raw === 'id' || raw === 'ms' || raw === 'tr' || raw === 'en') return raw;
  return 'id';
}

function guessLangFromHeader(req: Request): Lang {
  const raw = (req.headers.get('accept-language') ?? '').toLowerCase();
  if (raw.startsWith('en')) return 'en';
  if (raw.startsWith('ms')) return 'ms';
  if (raw.startsWith('tr')) return 'tr';
  return 'id';
}

function wantsText(req: Request): boolean {
  try {
    const url = new URL(req.url);
    if (url.searchParams.get('format')?.toLowerCase() === 'text') return true;
  } catch {
    // ignore invalid URL
  }
  const accept = (req.headers.get('accept') ?? '').toLowerCase();
  return accept.includes('text/plain') && !accept.includes('application/json');
}

function textResponse(body: string, status = 200, extraHeaders: Record<string, string> = {}): Response {
  return new Response(body, {
    status,
    headers: {
      ...corsHeaders,
      'Cache-Control': 'private, no-store',
      Vary: 'Authorization, X-Arshif-Token, Accept',
      'X-Content-Type-Options': 'nosniff',
      'Content-Type': 'text/plain; charset=utf-8',
      ...extraHeaders,
    },
  });
}

function safeTimezone(tz: string | null | undefined, fallback = DEFAULT_TIMEZONE): string {
  const candidate = (tz ?? '').trim();
  if (candidate && candidate.length <= 64) {
    try {
      new Intl.DateTimeFormat('en-US', { timeZone: candidate });
      return candidate;
    } catch {
      // fall through
    }
  }
  return fallback;
}

function localDateTime(now: Date, timeZone: string): { today: string; time: string } {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(now);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  const hour = get('hour') === '24' ? '00' : get('hour').padStart(2, '0');
  const minute = get('minute').padStart(2, '0');
  return {
    today: `${get('year')}-${get('month').padStart(2, '0')}-${get('day').padStart(2, '0')}`,
    time: `${hour}:${minute}`,
  };
}

function isRealYmd(v: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}

function parseHhmm(v: unknown): string | undefined {
  if (typeof v !== 'string') return undefined;
  const m = /^(\d{1,2})[:.](\d{2})(?:[:.]\d{2})?$/.exec(v.trim());
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) return undefined;
  return `${m[1]!.padStart(2, '0')}:${m[2]}`;
}

function parseMode(v: unknown): 'auto' | 'review' | undefined {
  if (v === 'auto' || v === 'review') return v;
  return undefined;
}

function formatMinorMoney(amount: number, currency: string): string {
  const exp = EXPONENTS[currency] ?? 2;
  const style = MONEY_FORMAT[currency] ?? { pre: `${currency} `, group: ',', dec: '.' };
  const abs = Math.abs(Math.trunc(amount));
  const factor = 10 ** exp;
  const whole = Math.floor(abs / factor)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, style.group);
  if (exp === 0) return `${style.pre}${whole}`;
  const frac = String(abs % factor).padStart(exp, '0');
  return `${style.pre}${whole}${style.dec}${frac}`;
}

function formatConnectedMessage(lang: Lang): string {
  if (lang === 'en') return 'Arshif connected. Back Tap is ready.';
  if (lang === 'ms') return 'Arshif disambungkan. Back Tap sedia digunakan.';
  if (lang === 'tr') return 'Arshif bağlandı. Back Tap kullanıma hazır.';
  return 'Arshif terhubung. Back Tap siap dipakai.';
}

function formatCaptureMessage(
  lang: Lang,
  opts: {
    status: 'applied' | 'review';
    repeat: boolean;
    type: 'expense' | 'income' | 'transfer';
    amount: number;
    currency: string;
    merchant: string;
    accountName: string | null;
  },
): string {
  const label = cleanText(opts.merchant) || (lang === 'en' ? 'Transaction' : lang === 'tr' ? 'İşlem' : 'Transaksi');
  const sign = opts.type === 'income' ? '+' : opts.type === 'expense' ? '-' : '';
  const money = `${sign}${formatMinorMoney(opts.amount, opts.currency)}`;
  const accSuffix = opts.accountName ? ` (${cleanText(opts.accountName)})` : '';

  if (opts.repeat) {
    if (lang === 'en') return `Already logged: ${label} ${money}.`;
    if (lang === 'ms') return `Sudah direkodkan sebelum ini: ${label} ${money}.`;
    if (lang === 'tr') return `Daha önce kaydedildi: ${label} ${money}.`;
    return `Sudah tercatat sebelumnya: ${label} ${money}.`;
  }

  if (opts.status === 'applied') {
    if (lang === 'en') return `Logged: ${label} ${money}${accSuffix}`;
    if (lang === 'ms') return `Direkodkan: ${label} ${money}${accSuffix}`;
    if (lang === 'tr') return `Kaydedildi: ${label} ${money}${accSuffix}`;
    return `Tercatat: ${label} ${money}${accSuffix}`;
  }

  if (lang === 'en') return `Needs review: ${label} ${money}. Open Arshif to confirm.`;
  if (lang === 'ms') return `Perlu disemak: ${label} ${money}. Buka Arshif untuk sahkan.`;
  if (lang === 'tr') return `İnceleme gerekli: ${label} ${money}. Onaylamak için Arshif uygulamasını aç.`;
  return `Perlu ditinjau: ${label} ${money}. Buka Arshif untuk konfirmasi.`;
}

function formatErrorMessage(lang: Lang, err: HttpError): string {
  switch (err.code) {
    case 'unauthorized':
      if (lang === 'en') return 'Back Tap token is invalid or revoked. Create a new token in Arshif.';
      if (lang === 'ms') return 'Token Back Tap tidak sah atau telah dibatalkan. Cipta token baharu di Arshif.';
      if (lang === 'tr') return 'Back Tap anahtarı geçersiz veya iptal edildi. Arshif içinde yeni anahtar oluştur.';
      return 'Token Back Tap tidak valid atau sudah dicabut. Buat token baru di Arshif.';
    case 'forbidden':
      if (lang === 'en') return 'Your Arshif account is suspended.';
      if (lang === 'ms') return 'Akaun Arshif anda sedang digantung.';
      if (lang === 'tr') return 'Arshif hesabın askıya alındı.';
      return 'Akun Arshif sedang ditangguhkan.';
    case 'rate_limited':
      if (lang === 'en') return 'Too many requests. Try again in a minute.';
      if (lang === 'ms') return 'Terlalu banyak permintaan. Cuba lagi sebentar lagi.';
      if (lang === 'tr') return 'Çok fazla istek. Bir dakika sonra tekrar dene.';
      return 'Terlalu banyak permintaan. Coba lagi sebentar lagi.';
    case 'quota':
      if (lang === 'en') return 'Monthly automation quota reached. Open Arshif to upgrade.';
      if (lang === 'ms') return 'Kuota automasi bulan ini habis. Buka Arshif untuk naik taraf.';
      if (lang === 'tr') return 'Bu ayın otomasyon kotası doldu. Yükseltmek için Arshif uygulamasını aç.';
      return 'Kuota otomasi bulan ini habis. Buka Arshif untuk upgrade.';
    case 'unreadable':
      if (lang === 'en') return 'No transaction found in this capture. Quota was not used.';
      if (lang === 'ms') return 'Tiada transaksi ditemui pada tangkapan ini. Kuota tidak ditolak.';
      if (lang === 'tr') return 'Bu yakalamada işlem bulunamadı. Kota düşülmedi.';
      return 'Tidak ditemukan transaksi pada tangkapan ini. Kuota tidak terpotong.';
    case 'too_large':
      if (lang === 'en') return 'Image is too large (max 8 MB).';
      if (lang === 'ms') return 'Saiz gambar terlalu besar (maks 8 MB).';
      if (lang === 'tr') return 'Görsel boyutu çok büyük (en fazla 8 MB).';
      return 'Ukuran gambar terlalu besar (maks 8 MB).';
    case 'bad_request':
      if (lang === 'en') return 'Invalid request. Check your Arshif Shortcut setup.';
      if (lang === 'ms') return 'Permintaan tidak sah. Semak tetapan Pintasan Arshif anda.';
      if (lang === 'tr') return 'Geçersiz istek. Arshif Kestirme ayarlarını kontrol et.';
      return 'Permintaan tidak valid. Periksa pengaturan Shortcut Arshif.';
    default:
      if (lang === 'en') return 'Could not process transaction right now. Please try again.';
      if (lang === 'ms') return 'Gagal memproses transaksi buat masa ini. Cuba lagi nanti.';
      if (lang === 'tr') return 'İşlem şu anda işlenemedi. Lütfen tekrar dene.';
      return 'Gagal memproses transaksi saat ini. Coba lagi nanti.';
  }
}

function extractCustomCategories(raw: unknown): CustomCategoryInput[] {
  if (!raw || typeof raw !== 'object') return [];
  const custom = (raw as { custom?: unknown }).custom;
  if (!Array.isArray(custom)) return [];
  const out: CustomCategoryInput[] = [];
  for (const item of custom) {
    if (!item || typeof item !== 'object') continue;
    if ((item as { deleted?: unknown }).deleted === true) continue;
    const parsed = CustomCategoryInput.safeParse(item);
    if (parsed.success) out.push(parsed.data);
    if (out.length >= 40) break;
  }
  return out;
}

function decodeBase64(input: string): Uint8Array {
  const cleaned = input.replace(/^data:[^;]+;base64,/i, '').replace(/\s+/g, '');
  if (!cleaned || cleaned.length % 4 === 1 || !/^[A-Za-z0-9+/]+={0,2}$/.test(cleaned)) {
    throw new HttpError('bad_request', 400, { message: 'invalid_base64' });
  }
  const approxBytes = Math.floor((cleaned.length * 3) / 4);
  if (approxBytes > MAX_IMAGE_BYTES + 3) {
    throw new HttpError('too_large', 413, { message: 'image_too_large' });
  }
  try {
    const bin = atob(cleaned);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch {
    throw new HttpError('bad_request', 400, { message: 'invalid_base64' });
  }
}

function extractTokenFromHeaders(req: Request): string {
  const url = new URL(req.url);
  if (url.searchParams.has('token') || url.searchParams.has('secret') || url.searchParams.has('access_token')) {
    throw new HttpError('bad_request', 400, { message: 'token_in_query_forbidden' });
  }

  const xToken = req.headers.get('x-arshif-token')?.trim() ?? '';
  if (xToken) {
    if (!TOKEN_RE.test(xToken)) throw new HttpError('unauthorized', 401, { message: 'invalid_token' });
    return xToken;
  }

  const auth = req.headers.get('authorization')?.trim() ?? '';
  if (auth.startsWith('Bearer ')) {
    const bearer = auth.slice(7).trim();
    if (TOKEN_RE.test(bearer)) return bearer;
  }

  throw new HttpError('unauthorized', 401, { message: 'invalid_token' });
}

async function parsePostPayload(req: Request, defaultCurrency: string): Promise<ParsedPayload> {
  const url = new URL(req.url);
  const queryMode = parseMode(url.searchParams.get('mode'));
  const queryAccount = url.searchParams.get('account')?.trim() || undefined;
  const queryTimezone = url.searchParams.get('timezone')?.trim() || undefined;
  const contentType = (req.headers.get('content-type') ?? '').toLowerCase();

  // 1. Raw image binary
  if (contentType.startsWith('image/') || contentType.startsWith('application/octet-stream')) {
    const len = Number(req.headers.get('content-length'));
    if (Number.isFinite(len) && len > MAX_IMAGE_BYTES) {
      throw new HttpError('too_large', 413, { message: 'image_too_large' });
    }
    const bytes = new Uint8Array(await req.arrayBuffer());
    if (bytes.byteLength === 0) throw new HttpError('bad_request', 400, { message: 'empty_body' });
    if (bytes.byteLength > MAX_IMAGE_BYTES) throw new HttpError('too_large', 413, { message: 'image_too_large' });
    const mimeType = detectImageMime(bytes);
    return {
      kind: 'screenshot',
      bytes,
      mimeType,
      mode: queryMode,
      accountId: queryAccount && UUID_RE.test(queryAccount) ? queryAccount : undefined,
      accountHint: queryAccount && !UUID_RE.test(queryAccount) ? queryAccount : undefined,
      timezone: queryTimezone,
    };
  }

  // 2. multipart/form-data
  if (contentType.includes('multipart/form-data')) {
    type WebFormData = { get(name: string): unknown };
    let form: WebFormData;
    try {
      form = (await req.formData()) as unknown as WebFormData;
    } catch {
      throw new HttpError('bad_request', 400, { message: 'invalid_multipart' });
    }
    const formMode = parseMode(form.get('mode')) ?? queryMode;
    const rawAcc = (typeof form.get('accountId') === 'string' ? (form.get('accountId') as string) : '') ||
      (typeof form.get('account') === 'string' ? (form.get('account') as string) : '') ||
      queryAccount || '';
    const trimmedAcc = rawAcc.trim() || undefined;
    const formTz = (typeof form.get('timezone') === 'string' ? (form.get('timezone') as string).trim() : '') || queryTimezone;

    const fileEntry = form.get('file') ?? form.get('image');
    if (fileEntry && typeof fileEntry === 'object' && typeof (fileEntry as { arrayBuffer?: unknown }).arrayBuffer === 'function') {
      const blob = fileEntry as { size?: number; arrayBuffer: () => Promise<ArrayBuffer> };
      if (typeof blob.size === 'number' && blob.size > MAX_IMAGE_BYTES) throw new HttpError('too_large', 413, { message: 'image_too_large' });
      const bytes = new Uint8Array(await blob.arrayBuffer());
      if (bytes.byteLength === 0) throw new HttpError('bad_request', 400, { message: 'empty_body' });
      if (bytes.byteLength > MAX_IMAGE_BYTES) throw new HttpError('too_large', 413, { message: 'image_too_large' });
      const mimeType = detectImageMime(bytes);
      return {
        kind: 'screenshot',
        bytes,
        mimeType,
        mode: formMode,
        accountId: trimmedAcc && UUID_RE.test(trimmedAcc) ? trimmedAcc : undefined,
        accountHint: trimmedAcc && !UUID_RE.test(trimmedAcc) ? trimmedAcc : undefined,
        timezone: formTz,
      };
    }

    const textEntry = form.get('text');
    if (typeof textEntry === 'string' && textEntry.trim().length > 0) {
      return {
        kind: 'text',
        text: textEntry.trim().slice(0, MAX_TEXT_CHARS),
        mode: formMode,
        accountId: trimmedAcc && UUID_RE.test(trimmedAcc) ? trimmedAcc : undefined,
        accountHint: trimmedAcc && !UUID_RE.test(trimmedAcc) ? trimmedAcc : undefined,
        timezone: formTz,
      };
    }

    throw new HttpError('bad_request', 400, { message: 'missing_payload' });
  }

  // 3. application/json
  if (contentType.includes('application/json') || contentType === '') {
    const raw = await readJson(req, MAX_JSON_BYTES);
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      throw new HttpError('bad_request', 400, { message: 'invalid_json' });
    }
    const body = raw as Record<string, unknown>;
    if (body.ping === true) return { kind: 'ping' };

    const mode = parseMode(body.mode) ?? queryMode;
    const rawAccId = typeof body.accountId === 'string' && UUID_RE.test(body.accountId.trim()) ? body.accountId.trim() : undefined;
    const rawAccName = typeof body.account === 'string' && body.account.trim() ? body.account.trim() : undefined;
    const accountId = rawAccId ?? (rawAccName && UUID_RE.test(rawAccName) ? rawAccName : undefined) ?? (queryAccount && UUID_RE.test(queryAccount) ? queryAccount : undefined);
    const accountHint = (rawAccName && !UUID_RE.test(rawAccName) ? rawAccName : undefined) ?? (queryAccount && !UUID_RE.test(queryAccount) ? queryAccount : undefined);
    const timezone = (typeof body.timezone === 'string' && body.timezone.trim() ? body.timezone.trim() : undefined) ?? queryTimezone;

    if (typeof body.image === 'string') {
      const bytes = decodeBase64(body.image);
      if (bytes.byteLength === 0) throw new HttpError('bad_request', 400, { message: 'empty_body' });
      if (bytes.byteLength > MAX_IMAGE_BYTES) throw new HttpError('too_large', 413, { message: 'image_too_large' });
      const mimeType = detectImageMime(bytes);
      return { kind: 'screenshot', bytes, mimeType, mode, accountId, accountHint, timezone };
    }

    if (typeof body.text === 'string') {
      const text = body.text.trim();
      if (!text) throw new HttpError('bad_request', 400, { message: 'empty_text' });
      return { kind: 'text', text: text.slice(0, MAX_TEXT_CHARS), mode, accountId, accountHint, timezone };
    }

    if (body.amount !== undefined) {
      const currency = normalizeCurrency(typeof body.currency === 'string' ? body.currency : null, defaultCurrency);
      if (!/^[A-Z]{3}$/.test(currency)) throw new HttpError('bad_request', 400, { message: 'invalid_currency' });

      let amount: number | null = null;
      if (typeof body.amount === 'number') {
        if (Number.isInteger(body.amount) && body.amount > 0 && body.amount <= Number.MAX_SAFE_INTEGER) {
          amount = body.amount;
        }
      } else if (typeof body.amount === 'string') {
        amount = positiveMinor(body.amount, currency);
      }
      if (amount === null) throw new HttpError('bad_request', 400, { message: 'invalid_amount' });

      const merchant = typeof body.merchant === 'string' ? cleanText(body.merchant).slice(0, 120) : '';
      if (!merchant) throw new HttpError('bad_request', 400, { message: 'invalid_merchant' });

      const txType: 'expense' | 'income' = body.type === 'income' ? 'income' : body.type === undefined || body.type === 'expense' ? 'expense' : (() => {
        throw new HttpError('bad_request', 400, { message: 'invalid_type' });
      })();

      let date: string | undefined;
      if (body.date !== undefined && body.date !== null && body.date !== '') {
        if (typeof body.date !== 'string' || !isRealYmd(body.date)) {
          throw new HttpError('bad_request', 400, { message: 'invalid_date' });
        }
        date = body.date;
      }

      const time = parseHhmm(body.time);
      const categoryKey = typeof body.categoryKey === 'string' && CAT_RE.test(body.categoryKey) ? body.categoryKey : undefined;
      const note = typeof body.note === 'string' ? cleanText(body.note).slice(0, 200) || undefined : undefined;

      return {
        kind: 'structured',
        type: txType,
        amount,
        currency,
        merchant,
        categoryKey,
        date,
        time,
        note,
        mode,
        accountId,
        accountHint,
        timezone,
      };
    }

    throw new HttpError('bad_request', 400, { message: 'unsupported_payload' });
  }

  throw new HttpError('bad_request', 400, { message: 'unsupported_content_type' });
}

function matchAccountByName(accounts: AccountRow[], hint: string | null | undefined, currency?: string): AccountRow | null {
  const q = (hint ?? '').trim().toLowerCase();
  if (!q) return null;

  const exact = accounts.filter((a) => a.name.trim().toLowerCase() === q);
  if (exact.length === 1) return exact[0]!;

  const bankKey = normalizeBankHint(q);
  if (bankKey) {
    const byBank = accounts.filter((a) => a.bank === bankKey);
    if (byBank.length === 1) return byBank[0]!;
    if (currency && byBank.length > 1) {
      const sameCur = byBank.filter((a) => a.currency === currency);
      if (sameCur.length === 1) return sameCur[0]!;
    }
  }

  const substr = accounts.filter((a) => a.name.toLowerCase().includes(q) || q.includes(a.name.toLowerCase()));
  if (substr.length === 1) return substr[0]!;
  if (currency && substr.length > 1) {
    const sameCur = substr.filter((a) => a.currency === currency);
    if (sameCur.length === 1) return sameCur[0]!;
  }
  return null;
}

/**
 * Smart account resolution priority:
 * 1. Explicit accountId or fuzzy account name in request (owned by user)
 * 2. AI accountId (if owned) OR bankHint matched against smartlog_links -> unique accounts.bank match
 * 3. Token's default_account_id (if still owned)
 * 4. null (SQL RPC marks no_link -> To Review)
 */
function resolveAccount(opts: {
  accounts: AccountRow[];
  links: LinkRow[];
  explicitAccountId?: string;
  explicitAccountHint?: string;
  aiAccountId?: string | null;
  aiAccountHint?: string | null;
  bankHint?: string | null;
  tokenDefaultAccountId: string | null;
  currency: string;
}): AccountRow | null {
  const byId = new Map(opts.accounts.map((a) => [a.id, a]));

  // Tier 1: explicit request accountId or fuzzy account name
  if (opts.explicitAccountId && byId.has(opts.explicitAccountId)) {
    return byId.get(opts.explicitAccountId)!;
  }
  const explicitFuzzy = matchAccountByName(opts.accounts, opts.explicitAccountHint, opts.currency);
  if (explicitFuzzy) return explicitFuzzy;

  // Tier 2: AI accountId -> bankHint via smartlog_links -> unique accounts.bank -> AI accountHint
  if (opts.aiAccountId && byId.has(opts.aiAccountId)) {
    return byId.get(opts.aiAccountId)!;
  }

  if (opts.bankHint) {
    const linked = opts.links
      .filter((l) => PACKAGE_TO_BANK[l.package] === opts.bankHint && byId.has(l.account_id))
      .map((l) => byId.get(l.account_id)!);
    const uniqueLinked = Array.from(new Map(linked.map((a) => [a.id, a])).values());
    if (uniqueLinked.length === 1) return uniqueLinked[0]!;
    if (uniqueLinked.length > 1) {
      const sameCur = uniqueLinked.filter((a) => a.currency === opts.currency);
      if (sameCur.length === 1) return sameCur[0]!;
    }

    const byBank = opts.accounts.filter((a) => a.bank === opts.bankHint);
    if (byBank.length === 1) return byBank[0]!;
    if (byBank.length > 1) {
      const sameCur = byBank.filter((a) => a.currency === opts.currency);
      if (sameCur.length === 1) return sameCur[0]!;
    }
  }

  const aiFuzzy = matchAccountByName(opts.accounts, opts.aiAccountHint, opts.currency);
  if (aiFuzzy) return aiFuzzy;

  // Tier 3: token default account
  if (opts.tokenDefaultAccountId && byId.has(opts.tokenDefaultAccountId)) {
    return byId.get(opts.tokenDefaultAccountId)!;
  }

  // Tier 4: unresolved
  return null;
}

function mapSmartlogStatus(status: string): 'applied' | 'review' {
  return status === 'applied' || status === 'confirmed' ? 'applied' : 'review';
}

function buildDeepLink(status: 'applied' | 'review', transactionId: string | null): string {
  if (status === 'review') return 'arshif://otomasi/tinjau';
  return transactionId ? `arshif://trx/${transactionId}` : 'arshif://transaksi';
}

export async function handleShortcutCapture(req: Request, overrides: Partial<ShortcutCaptureDeps> = {}): Promise<Response> {
  const deps: ShortcutCaptureDeps = {
    db: overrides.db ?? adminClient,
    generateJson: overrides.generateJson ?? generateJson,
    now: overrides.now ?? (() => new Date()),
  };

  const asText = wantsText(req);
  let lang: Lang = guessLangFromHeader(req);

  const respondOk = (body: ShortcutCaptureResponse): Response => (asText ? textResponse(body.message, 200) : json(body, 200));

  try {
    const rawToken = extractTokenFromHeaders(req);
    const tokenHash = await sha256Text(rawToken);
    const db = deps.db();
    const now = deps.now();
    const nowIso = now.toISOString();

    const { data: tokenData, error: tokErr } = await db
      .from('shortcut_tokens')
      .select('id, user_id, default_account_id, auto_apply, timezone, use_count')
      .eq('token_hash', tokenHash)
      .is('revoked_at', null)
      .maybeSingle();
    if (tokErr) throw new HttpError('server', 500);
    if (!tokenData) throw new HttpError('unauthorized', 401, { message: 'invalid_token' });
    const tokenRow = tokenData as TokenRow;
    const userId = tokenRow.user_id;

    const { data: profileData, error: profErr } = await db
      .from('profiles')
      .select('lang, main_currency, suspended_at, categories')
      .eq('id', userId)
      .maybeSingle();
    if (profErr) throw new HttpError('server', 500);
    const profile = profileData as ProfileRow | null;
    lang = normalizeLang(profile?.lang);
    if (!profile || profile.suspended_at) {
      throw new HttpError('forbidden', 403, { message: 'account_suspended' });
    }

    const { data: authData, error: authErr } = await db.auth.admin.getUserById(userId);
    if (authErr) throw new HttpError('server', 500);
    if (!authData?.user) throw new HttpError('unauthorized', 401, { message: 'invalid_token' });
    const bannedUntil = (authData.user as { banned_until?: string | null }).banned_until;
    if (bannedUntil && Date.parse(bannedUntil) > now.getTime()) {
      throw new HttpError('forbidden', 403, { message: 'account_suspended' });
    }

    // GET ping: return connected status without consuming quota or rate limit.
    if (req.method === 'GET') {
      return respondOk({
        ok: true,
        ping: true,
        status: 'connected',
        message: formatConnectedMessage(lang),
        deepLink: 'arshif://otomasi/backtap',
      });
    }

    const defaultCurrency = normalizeCurrency(profile.main_currency, 'IDR');
    const payload = await parsePostPayload(req, defaultCurrency);

    // JSON { ping: true }: same lightweight check without consuming quota.
    if (payload.kind === 'ping') {
      return respondOk({
        ok: true,
        ping: true,
        status: 'connected',
        message: formatConnectedMessage(lang),
        deepLink: 'arshif://otomasi/backtap',
      });
    }

    const timezone = safeTimezone(payload.timezone, safeTimezone(tokenRow.timezone, DEFAULT_TIMEZONE));
    const clock = localDateTime(now, timezone);

    // Rate limit check BEFORE AI or quota consumption.
    const { data: allowed, error: rateErr } = await db.rpc('rate_limit_hit', {
      p_user: userId,
      p_bucket: 'shortcut_capture',
      p_per_min: RATE_PER_MIN,
      p_per_day: RATE_PER_DAY,
    });
    if (rateErr) throw new HttpError('server', 500);
    if (!allowed) throw new HttpError('rate_limited', 429, { retryAfterSec: 60 });

    // Deterministic capture_key for idempotent deduplication BEFORE Gemini or quota consumption.
    let captureHash: string;
    if (payload.kind === 'screenshot') {
      captureHash = await sha256Hex(payload.bytes);
    } else if (payload.kind === 'text') {
      captureHash = await sha256Text(`text:${cleanText(payload.text).toLowerCase()}|${clock.today}`);
    } else {
      captureHash = await sha256Text(
        `direct:${JSON.stringify({
          type: payload.type,
          amount: payload.amount,
          currency: payload.currency,
          merchant: payload.merchant.toLowerCase(),
          date: payload.date ?? clock.today,
          time: payload.time ?? '',
          accountId: payload.accountId ?? '',
        })}`,
      );
    }
    const captureKey = `bt:${captureHash.slice(0, 32)}`;

    const { data: existingRaw, error: dedupeErr } = await db
      .from('smartlog_items')
      .select('id, status, transaction_id, type, amount, currency, merchant, account_id, reasons')
      .eq('user_id', userId)
      .eq('capture_key', captureKey)
      .maybeSingle();
    if (dedupeErr) throw new HttpError('server', 500);

    if (existingRaw) {
      const existing = existingRaw as ExistingItemRow;
      let accountName: string | null = null;
      if (existing.account_id) {
        const { data: accData } = await db
          .from('accounts')
          .select('name')
          .eq('id', existing.account_id)
          .eq('user_id', userId)
          .maybeSingle();
        accountName = (accData as { name?: string } | null)?.name ?? null;
      }
      const status = mapSmartlogStatus(existing.status);
      const amount = Number(existing.amount);
      return respondOk({
        ok: true,
        status,
        id: existing.id,
        transactionId: existing.transaction_id ?? null,
        repeat: true,
        type: existing.type,
        amount,
        currency: existing.currency,
        merchant: existing.merchant,
        accountName,
        reasons: existing.reasons ?? [],
        message: formatCaptureMessage(lang, {
          status,
          repeat: true,
          type: existing.type,
          amount,
          currency: existing.currency,
          merchant: existing.merchant,
          accountName,
        }),
        deepLink: buildDeepLink(status, existing.transaction_id ?? null),
      });
    }

    // Load user accounts, smartlog_links, and custom categories.
    const [{ data: accRows, error: accErr }, { data: linkRows, error: linkErr }] = await Promise.all([
      db
        .from('accounts')
        .select('id, name, bank, currency')
        .eq('user_id', userId)
        .order('created_at', { ascending: true })
        .limit(50),
      db.from('smartlog_links').select('package, account_id').eq('user_id', userId),
    ]);
    if (accErr || linkErr) throw new HttpError('server', 500);

    const accounts = (accRows ?? []) as AccountRow[];
    const links = (linkRows ?? []) as LinkRow[];
    const accountIds = accounts.map((a) => a.id);
    const customCategories = extractCustomCategories(profile.categories);
    const customKeys = customCategories.map((c) => c.key);

    let txType: 'expense' | 'income';
    let txAmount: number;
    let txCurrency: string;
    let txMerchant: string;
    let txCategoryKey: string;
    let txDate: string;
    let txTime: string;
    let aiAccountId: string | null = null;
    let aiAccountHint: string | null = null;
    let bankHint: string | null = null;
    let excerpt: string | null = null;
    let pkg: string;
    const doubts: string[] = [];
    let structuredQuotaAt: string | null = null;

    if (payload.kind === 'screenshot') {
      pkg = 'shortcut.screenshot';
      const extracted = await runAiJob(db, userId, 'shortcut', 'automation', async () => {
        const raw = await deps.generateJson(
          shortcutScreenshotPrompt({
            today: clock.today,
            timezone,
            defaultCurrency,
            accounts,
            categories: customCategories,
          }),
          SHORTCUT_SCREENSHOT_SCHEMA,
          { mimeType: payload.mimeType, base64: toBase64(payload.bytes) },
        );
        const normalized = normalizeShortcutScreenshot(raw, {
          accountIds,
          defaultCurrency,
          today: clock.today,
          categories: customKeys,
        });
        if (!normalized) throw new HttpError('unreadable', 422, { message: 'not_a_transaction' });
        return normalized;
      });

      txType = extracted.type;
      txAmount = extracted.amount;
      txCurrency = extracted.currency;
      txMerchant = extracted.merchant;
      txCategoryKey = extracted.categoryKey;
      txDate = extracted.date ?? clock.today;
      txTime = extracted.time ?? clock.time;
      aiAccountId = extracted.accountId;
      bankHint = extracted.bankHint;
      excerpt =
        extracted.summary ??
        ([extracted.merchant, extracted.paymentMethod].filter(Boolean).join(' - ').slice(0, 300) || null);

      if (
        extracted.confidence.amount < 0.75 ||
        extracted.confidence.merchant < 0.6 ||
        extracted.confidence.type < 0.6
      ) {
        doubts.push('low_confidence');
      }
    } else if (payload.kind === 'text') {
      pkg = 'shortcut.text';
      const extracted = await runAiJob(db, userId, 'shortcut', 'automation', async () => {
        const raw = await deps.generateJson(
          shortcutTextPrompt({
            today: clock.today,
            timezone,
            defaultCurrency,
            accounts,
            categories: customCategories,
            text: payload.text,
          }),
          VOICE_SCHEMA,
        );
        const voice = normalizeVoice(raw, {
          accountIds,
          defaultCurrency,
          today: clock.today,
          categories: customKeys,
        });
        if (voice.items.length === 0) throw new HttpError('unreadable', 422, { message: 'not_a_transaction' });
        return voice.items[0]!;
      });

      txType = extracted.type;
      txAmount = extracted.amount;
      txCurrency = extracted.currency;
      txMerchant = extracted.merchant;
      txCategoryKey = extracted.categoryKey;
      txDate = extracted.date;
      txTime = extracted.time ?? clock.time;
      aiAccountId = extracted.accountId;
      aiAccountHint = extracted.accountHint;
      bankHint = normalizeBankHint(extracted.accountHint);
      excerpt = cleanText(payload.text).slice(0, 300);
    } else {
      pkg = 'shortcut.direct';
      structuredQuotaAt = nowIso;
      const { data: okQuota, error: qErr } = await db.rpc('quota_try_consume', {
        p_user: userId,
        p_key: 'automation',
      });
      if (qErr) throw new HttpError('server', 500);
      if (!okQuota) throw new HttpError('quota', 402, { quotaKey: 'automation' });

      txType = payload.type;
      txAmount = payload.amount;
      txCurrency = payload.currency;
      txMerchant = payload.merchant;
      txCategoryKey =
        payload.categoryKey &&
        ((CATEGORY_KEYS as readonly string[]).includes(payload.categoryKey) || customKeys.includes(payload.categoryKey))
          ? payload.categoryKey
          : 'other';
      txDate = payload.date ?? clock.today;
      txTime = payload.time ?? clock.time;
      excerpt = payload.note ? cleanText(payload.note).slice(0, 300) : null;
    }

    const resolvedAccount = resolveAccount({
      accounts,
      links,
      explicitAccountId: payload.accountId,
      explicitAccountHint: payload.accountHint,
      aiAccountId,
      aiAccountHint,
      bankHint,
      tokenDefaultAccountId: tokenRow.default_account_id,
      currency: txCurrency,
    });

    const bank =
      resolvedAccount && BANK_KEY_RE.test(resolvedAccount.bank)
        ? resolvedAccount.bank
        : bankHint && BANK_KEY_RE.test(bankHint)
          ? bankHint
          : 'cash';

    const autoApply =
      payload.mode === 'review' ? false : payload.mode === 'auto' ? true : Boolean(tokenRow.auto_apply);

    const fpHash = await sha256Text(
      `fp:${bank}|${txType}|${txAmount}|${txCurrency}|${txMerchant.toLowerCase()}|${txDate}`,
    );
    const fingerprint = fpHash.slice(0, 32);

    const { data: ingestRaw, error: ingestErr } = await db.rpc('shortcut_ingest', {
      p_user: userId,
      p_capture_key: captureKey,
      p_package: pkg,
      p_bank: bank,
      p_posted_at: nowIso,
      p_date: txDate,
      p_time: txTime,
      p_type: txType,
      p_amount: txAmount,
      p_currency: txCurrency,
      p_merchant: txMerchant,
      p_category_key: txCategoryKey,
      p_account_id: resolvedAccount?.id ?? null,
      p_auto_apply: autoApply,
      p_excerpt: excerpt,
      p_fingerprint: fingerprint,
      p_doubts: doubts,
    });

    if (ingestErr || !ingestRaw || typeof ingestRaw !== 'object') {
      if (structuredQuotaAt) {
        await db.rpc('quota_refund', { p_user: userId, p_key: 'automation', p_at: structuredQuotaAt });
      }
      throw new HttpError('server', 500);
    }

    const ingest = ingestRaw as IngestRpcResult;
    if (ingest.status === 'disabled') {
      if (structuredQuotaAt) {
        await db.rpc('quota_refund', { p_user: userId, p_key: 'automation', p_at: structuredQuotaAt });
      }
      throw new HttpError('forbidden', 403, { message: 'account_suspended' });
    }

    if (!ingest.repeat) {
      try {
        await db
          .from('shortcut_tokens')
          .update({ last_used_at: nowIso, use_count: Number(tokenRow.use_count ?? 0) + 1 })
          .eq('id', tokenRow.id)
          .eq('user_id', userId);
      } catch {
        // Best-effort usage telemetry; never fail a saved capture.
      }
    }

    const status = mapSmartlogStatus(ingest.status);
    const finalType = ingest.tx_type ?? txType;
    const finalCategory = ingest.category_key ?? txCategoryKey;
    const finalAccountId = ingest.account_id ?? resolvedAccount?.id ?? null;
    const accountName = finalAccountId ? (accounts.find((a) => a.id === finalAccountId)?.name ?? null) : null;
    const transactionId = ingest.transaction_id ?? null;
    const reasons = Array.isArray(ingest.reasons) ? ingest.reasons : [];
    const repeat = Boolean(ingest.repeat);

    return respondOk({
      ok: true,
      status,
      id: ingest.id,
      transactionId,
      ...(repeat ? { repeat: true } : {}),
      type: finalType,
      amount: txAmount,
      currency: txCurrency,
      merchant: txMerchant,
      categoryKey: finalCategory,
      accountName,
      reasons,
      message: formatCaptureMessage(lang, {
        status,
        repeat,
        type: finalType,
        amount: txAmount,
        currency: txCurrency,
        merchant: txMerchant,
        accountName,
      }),
      deepLink: buildDeepLink(status, transactionId),
    });
  } catch (e) {
    if (e instanceof HttpError) {
      if (asText) {
        const retry = e.extra.retryAfterSec ?? (e.status === 429 ? 60 : undefined);
        return textResponse(
          formatErrorMessage(lang, e),
          e.status,
          retry ? { 'Retry-After': String(Math.ceil(retry)) } : {},
        );
      }
      return error(e.code, e.status, e.extra);
    }
    logEvent('error', 'shortcut_capture_unhandled', { error: e instanceof Error ? e.message : String(e) });
    const serverErr = new HttpError('server', 500);
    return asText ? textResponse(formatErrorMessage(lang, serverErr), 500) : error('server', 500);
  }
}

export const shortcutCaptureHandler = createHandler((req) => handleShortcutCapture(req), {
  service: 'shortcut-capture',
  methods: ['GET', 'POST'],
});

if (typeof (globalThis as { Deno?: { serve?: unknown } }).Deno?.serve === 'function') {
  serve((req) => handleShortcutCapture(req), { service: 'shortcut-capture', methods: ['GET', 'POST'] });
}
