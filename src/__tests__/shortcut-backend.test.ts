/// <reference path="../../supabase/functions/deno.d.ts" />
import type { SupabaseClient } from '@supabase/supabase-js';

import {
  FUNCTIONS,
  ShortcutCaptureResponse,
  ShortcutScreenshotResult,
  ShortcutTokenAction,
  ShortcutTokenResponse,
} from '../../supabase/functions/_shared/contracts.ts';
import { corsHeaders, HttpError } from '../../supabase/functions/_shared/http.ts';
import { detectImageMime } from '../../supabase/functions/_shared/media.ts';
import { normalizeBankHint, normalizeShortcutScreenshot } from '../../supabase/functions/_shared/normalize.ts';
import { shortcutScreenshotPrompt, shortcutTextPrompt } from '../../supabase/functions/_shared/prompts.ts';
import { handleShortcutCapture, shortcutCaptureHandler } from '../../supabase/functions/shortcut-capture/index.ts';
import { handleShortcutToken, shortcutTokenHandler } from '../../supabase/functions/shortcut-token/index.ts';

const UID = '3f1c2b8e-7d4a-4c1e-9b2f-0a1b2c3d4e5f';
const ACC_BCA = '11111111-1111-4111-8111-111111111111';
const ACC_GOPAY = '22222222-2222-4222-8222-222222222222';
const ACC_JAGO = '33333333-3333-4333-8333-333333333333';
const ACC_OTHER_USER = '99999999-9999-4999-8999-999999999999';
const TOK_ID = '44444444-4444-4444-8444-444444444444';
const ITEM_ID = '55555555-5555-4555-8555-555555555555';
const TX_ID = '66666666-6666-4666-8666-666666666666';

const VALID_PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52]);
const VALID_JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);
const VALID_WEBP = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x20]);
const VALID_HEIC = new Uint8Array([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x68, 0x65, 0x69, 0x63, 0x00, 0x00, 0x00, 0x00]);
const VALID_MIF1 = new Uint8Array([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x6d, 0x69, 0x66, 0x31, 0x00, 0x00, 0x00, 0x00]);
const INVALID_FTYP_MP4 = new Uint8Array([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x6d, 0x70, 0x34, 0x32, 0x00, 0x00, 0x00, 0x00]);

const TEST_SECRET = 'ars_abcdefghijklmnopqrstuvwxyz0123456789ABC';
async function sha256Hex(input: string | Uint8Array): Promise<string> {
  const bytes = typeof input === 'string' ? new TextEncoder().encode(input) : new Uint8Array(input);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}
function bytesToBase64(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]!);
  return btoa(bin);
}

type DbRow = Record<string, unknown>;

interface FakeDbOptions {
  tokens?: DbRow[];
  profiles?: DbRow[];
  accounts?: DbRow[];
  smartlogLinks?: DbRow[];
  smartlogItems?: DbRow[];
  authUsers?: Record<string, { id: string; banned_until?: string | null }>;
  rpc?: Record<string, (args: Record<string, unknown>) => { data: unknown; error: unknown }>;
}

/** In-memory Supabase mock supporting chained filters, insert/update, auth.admin.getUserById, and RPCs. */
function makeFakeDb(opts: FakeDbOptions = {}) {
  const tables: Record<string, DbRow[]> = {
    shortcut_tokens: (opts.tokens ?? []).map((r) => ({ ...r })),
    profiles: (opts.profiles ?? []).map((r) => ({ ...r })),
    accounts: (opts.accounts ?? []).map((r) => ({ ...r })),
    smartlog_links: (opts.smartlogLinks ?? []).map((r) => ({ ...r })),
    smartlog_items: (opts.smartlogItems ?? []).map((r) => ({ ...r })),
    ai_jobs: [],
  };
  const rpcCalls: { name: string; args: Record<string, unknown> }[] = [];
  const storageCalls: string[] = [];
  let seq = 1;

  const matchesFilters = (row: DbRow, filters: ((r: DbRow) => boolean)[]) => filters.every((f) => f(row));

  const projectRow = (row: DbRow, cols?: string): DbRow => {
    if (!cols || cols === '*') return { ...row };
    const picked: DbRow = {};
    for (const c of cols.split(',').map((x) => x.trim()).filter(Boolean)) {
      picked[c] = row[c] ?? null;
    }
    return picked;
  };

  function makeQuery(tableName: string) {
    const filters: ((r: DbRow) => boolean)[] = [];
    let selectCols: string | undefined;
    let op: 'select' | 'insert' | 'update' = 'select';
    let payload: DbRow | null = null;
    let orderCol: string | null = null;
    let orderAsc = true;
    let limitCount: number | null = null;

    const execute = (mode: 'many' | 'maybeSingle' | 'single') => {
      const rows = tables[tableName] ?? [];
      if (op === 'insert' && payload) {
        const created: DbRow = {
          id: payload.id ?? `77777777-7777-4777-8777-${String(seq++).padStart(12, '0')}`,
          last_used_at: null,
          use_count: 0,
          created_at: '2026-12-07T12:00:00.000Z',
          revoked_at: null,
          ...payload,
        };
        rows.push(created);
        const projected = projectRow(created, selectCols);
        return Promise.resolve({ data: mode === 'many' ? [projected] : projected, error: null });
      }
      if (op === 'update' && payload) {
        const matched = rows.filter((r) => matchesFilters(r, filters));
        for (const r of matched) Object.assign(r, payload);
        const out = matched.map((r) => projectRow(r, selectCols));
        if (mode === 'single') {
          return Promise.resolve(out[0] ? { data: out[0], error: null } : { data: null, error: { message: 'not_found' } });
        }
        if (mode === 'maybeSingle') {
          return Promise.resolve({ data: out[0] ?? null, error: null });
        }
        return Promise.resolve({ data: out, error: null });
      }

      let matched = rows.filter((r) => matchesFilters(r, filters));
      if (orderCol) {
        const col = orderCol;
        matched = [...matched].sort((a, b) => {
          const av = String(a[col] ?? '');
          const bv = String(b[col] ?? '');
          return orderAsc ? av.localeCompare(bv) : bv.localeCompare(av);
        });
      }
      if (limitCount !== null) matched = matched.slice(0, limitCount);
      const out = matched.map((r) => projectRow(r, selectCols));
      if (mode === 'single') {
        return Promise.resolve(out[0] ? { data: out[0], error: null } : { data: null, error: { message: 'not_found' } });
      }
      if (mode === 'maybeSingle') {
        return Promise.resolve({ data: out[0] ?? null, error: null });
      }
      return Promise.resolve({ data: out, error: null });
    };

    const builder = {
      select(cols?: string) {
        selectCols = cols;
        return builder;
      },
      insert(row: DbRow) {
        op = 'insert';
        payload = { ...row };
        return builder;
      },
      update(patch: DbRow) {
        op = 'update';
        payload = { ...patch };
        return builder;
      },
      eq(col: string, val: unknown) {
        filters.push((r) => r[col] === val);
        return builder;
      },
      is(col: string, val: null | boolean) {
        filters.push((r) => (val === null ? r[col] === null || r[col] === undefined : r[col] === val));
        return builder;
      },
      order(col: string, o?: { ascending?: boolean }) {
        orderCol = col;
        orderAsc = o?.ascending !== false;
        return builder;
      },
      limit(n: number) {
        limitCount = n;
        return builder;
      },
      maybeSingle() {
        return execute('maybeSingle');
      },
      single() {
        return execute('single');
      },
      then<TResult1 = unknown, TResult2 = never>(
        onfulfilled?: ((value: unknown) => TResult1 | PromiseLike<TResult1>) | null,
        onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
      ) {
        return execute('many').then(onfulfilled, onrejected);
      },
    };
    return builder;
  }

  const db = {
    from: (table: string) => makeQuery(table),
    rpc: async (name: string, args: Record<string, unknown> = {}) => {
      rpcCalls.push({ name, args });
      if (opts.rpc?.[name]) return opts.rpc[name]!(args);
      if (name === 'rate_limit_hit') return { data: true, error: null };
      if (name === 'ai_job_start') return { data: 'job-1', error: null };
      if (name === 'quota_try_consume') return { data: true, error: null };
      if (name === 'quota_refund') return { data: null, error: null };
      if (name === 'shortcut_ingest') {
        const hasAccount = args.p_account_id !== null && args.p_account_id !== undefined;
        const autoApply = Boolean(args.p_auto_apply);
        const doubts = Array.isArray(args.p_doubts) ? (args.p_doubts as string[]) : [];
        const reasons = [...doubts];
        if (!autoApply && !reasons.includes('review_mode')) reasons.push('review_mode');
        if (!hasAccount) reasons.push('no_link');
        const status = reasons.length === 0 ? 'applied' : 'review';
        return {
          data: {
            status,
            id: ITEM_ID,
            transaction_id: status === 'applied' ? TX_ID : null,
            reasons,
            tx_type: args.p_type,
            category_key: args.p_category_key,
            account_id: args.p_account_id ?? null,
            to_account_id: null,
          },
          error: null,
        };
      }
      return { data: null, error: null };
    },
    auth: {
      admin: {
        getUserById: async (id: string) => {
          const user = opts.authUsers?.[id] ?? { id, banned_until: null };
          return { data: { user }, error: null };
        },
      },
    },
    storage: {
      from: (bucket: string) => {
        storageCalls.push(bucket);
        throw new Error('storage must never be touched by shortcut endpoints');
      },
    },
  };

  return { db: db as unknown as SupabaseClient, tables, rpcCalls, storageCalls };
}

async function defaultCaptureDb(extra: Partial<FakeDbOptions> = {}) {
  const secretHash = await sha256Hex(TEST_SECRET);
  return makeFakeDb({
    tokens: [
      {
        id: TOK_ID,
        user_id: UID,
        label: 'Back Tap',
        token_hash: secretHash,
        token_prefix: TEST_SECRET.slice(0, 12),
        default_account_id: ACC_GOPAY,
        auto_apply: true,
        timezone: 'Asia/Jakarta',
        last_used_at: null,
        use_count: 2,
        created_at: '2026-12-01T00:00:00.000Z',
        revoked_at: null,
      },
    ],
    profiles: [
      {
        id: UID,
        lang: 'id',
        main_currency: 'IDR',
        suspended_at: null,
        categories: {
          custom: [{ key: 'u_kucing', name: 'Kucing', type: 'expense' }],
          hidden: [],
        },
      },
    ],
    accounts: [
      { id: ACC_BCA, user_id: UID, name: 'BCA Utama', bank: 'bca', currency: 'IDR' },
      { id: ACC_GOPAY, user_id: UID, name: 'GoPay', bank: 'gopay', currency: 'IDR' },
      { id: ACC_JAGO, user_id: UID, name: 'Jago Kantong', bank: 'jago', currency: 'IDR' },
    ],
    smartlogLinks: [{ user_id: UID, package: 'com.bca.mybca.omni.android', account_id: ACC_BCA }],
    ...extra,
  });
}

describe('contracts & CORS headers', () => {
  it('registers shortcutToken and shortcutCapture in FUNCTIONS and allows x-arshif-token in CORS', () => {
    expect(FUNCTIONS.shortcutToken).toBe('shortcut-token');
    expect(FUNCTIONS.shortcutCapture).toBe('shortcut-capture');
    expect(corsHeaders['Access-Control-Allow-Headers'].toLowerCase()).toContain('x-arshif-token');
  });

  it('validates ShortcutTokenAction union shapes', () => {
    expect(ShortcutTokenAction.safeParse({ action: 'status' }).success).toBe(true);
    expect(ShortcutTokenAction.safeParse({ action: 'create', label: 'iPhone 16', defaultAccountId: ACC_BCA, autoApply: false }).success).toBe(true);
    expect(ShortcutTokenAction.safeParse({ action: 'rotate', label: 'Rotated' }).success).toBe(true);
    expect(ShortcutTokenAction.safeParse({ action: 'revoke' }).success).toBe(true);
    expect(ShortcutTokenAction.safeParse({ action: 'update', defaultAccountId: null, timezone: 'Asia/Kuala_Lumpur' }).success).toBe(true);
    expect(ShortcutTokenAction.safeParse({ action: 'create', defaultAccountId: 'not-a-uuid' }).success).toBe(false);
    expect(ShortcutTokenAction.safeParse({ action: 'delete' }).success).toBe(false);
  });

  it('handles OPTIONS preflight cleanly on shortcutCaptureHandler and shortcutTokenHandler', async () => {
    const res1 = await shortcutCaptureHandler(new Request('https://edge.local/shortcut-capture', { method: 'OPTIONS' }));
    expect(res1.status).toBe(200);
    expect(res1.headers.get('Access-Control-Allow-Headers')?.toLowerCase()).toContain('x-arshif-token');

    const res2 = await shortcutTokenHandler(new Request('https://edge.local/shortcut-token', { method: 'OPTIONS' }));
    expect(res2.status).toBe(200);
  });
});

describe('detectImageMime', () => {
  it('detects JPEG, PNG, WebP, and HEIC/HEIF magic bytes', () => {
    expect(detectImageMime(VALID_JPEG)).toBe('image/jpeg');
    expect(detectImageMime(VALID_PNG)).toBe('image/png');
    expect(detectImageMime(VALID_WEBP)).toBe('image/webp');
    expect(detectImageMime(VALID_HEIC)).toBe('image/heic');
    expect(detectImageMime(VALID_MIF1)).toBe('image/heic');
  });

  it('rejects non-image payloads and unsupported ftyp brands with 422 unreadable', () => {
    const samples = [
      new Uint8Array([]),
      new TextEncoder().encode('%PDF-1.7\n'),
      new TextEncoder().encode('<html>not an image</html>'),
      INVALID_FTYP_MP4,
      new Uint8Array([0xff, 0xd8]), // truncated JPEG
    ];
    for (const sample of samples) {
      let caught: unknown;
      try {
        detectImageMime(sample);
      } catch (e) {
        caught = e;
      }
      expect(caught).toBeInstanceOf(HttpError);
      expect(caught).toMatchObject({ code: 'unreadable', status: 422, extra: { message: 'invalid_image' } });
    }
  });
});

describe('normalizeShortcutScreenshot & prompts', () => {
  const ctx = { accountIds: [ACC_BCA, ACC_GOPAY], defaultCurrency: 'IDR', today: '2026-12-07', categories: ['u_kucing'] };

  it('normalizes valid mobile banking expense screenshot and cleans em dashes & bank aliases', () => {
    const out = normalizeShortcutScreenshot(
      {
        isTransaction: true,
        type: 'expense',
        merchant: 'Kopi Tuku — Cipete',
        amount: '45000',
        currency: 'Rp',
        bankHint: 'myBCA',
        accountId: ACC_BCA,
        categoryKey: 'hangout',
        date: '2026-12-07',
        time: '14:32:05',
        paymentMethod: 'QRIS',
        summary: 'QRIS Kopi Tuku — berhasil',
        confidence: { merchant: 0.92, amount: 0.98, type: 1.5 },
      },
      ctx,
    );
    expect(out).not.toBeNull();
    expect(ShortcutScreenshotResult.safeParse(out).success).toBe(true);
    expect(out).toEqual({
      isTransaction: true,
      type: 'expense',
      merchant: 'Kopi Tuku, Cipete',
      amount: 45000,
      currency: 'IDR',
      bankHint: 'bca',
      accountId: ACC_BCA,
      categoryKey: 'hangout',
      date: '2026-12-07',
      time: '14:32',
      paymentMethod: 'QRIS',
      summary: 'QRIS Kopi Tuku, berhasil',
      confidence: { merchant: 0.92, amount: 0.98, type: 1 },
    });
  });

  it('normalizes income, custom categories, and strips unowned accountId', () => {
    const out = normalizeShortcutScreenshot(
      {
        isTransaction: true,
        type: 'income',
        merchant: 'Reimbursement',
        amount: '125.50',
        currency: 'RM',
        bankHint: "Touch 'n Go",
        accountId: ACC_OTHER_USER,
        categoryKey: 'u_kucing',
        date: 'invalid',
        time: '99:00',
        confidence: { merchant: 0.8, amount: 0.9, type: 0.85 },
      },
      ctx,
    );
    expect(out).toMatchObject({
      type: 'income',
      amount: 12550,
      currency: 'MYR',
      bankHint: 'tng',
      accountId: null,
      categoryKey: 'u_kucing',
      date: null,
      time: null,
    });
  });

  it('returns null for non-transaction screenshots or invalid/zero amounts', () => {
    expect(normalizeShortcutScreenshot({ isTransaction: false, amount: '50000', merchant: 'Chat' }, ctx)).toBeNull();
    expect(normalizeShortcutScreenshot({ isTransaction: true, amount: '0', merchant: 'Test' }, ctx)).toBeNull();
    expect(normalizeShortcutScreenshot({ isTransaction: true, amount: '-1000', merchant: 'Test' }, ctx)).toBeNull();
    expect(normalizeShortcutScreenshot({ isTransaction: true, amount: null, merchant: 'Test' }, ctx)).toBeNull();
    expect(normalizeShortcutScreenshot(null, ctx)).toBeNull();
    expect(normalizeBankHint('Livin by Mandiri')).toBe('mandiri');
  });

  it('prompts include accounts, custom categories, today/timezone and contain zero em dashes', () => {
    const promptCtx = {
      today: '2026-12-07',
      timezone: 'Asia/Jakarta',
      defaultCurrency: 'IDR',
      accounts: [{ id: ACC_BCA, name: 'BCA Utama', bank: 'bca', currency: 'IDR' }],
      categories: [{ key: 'u_kucing', name: 'Kucing', type: 'expense' as const }],
    };
    const imgPrompt = shortcutScreenshotPrompt(promptCtx);
    const txtPrompt = shortcutTextPrompt({ ...promptCtx, text: 'kopi 25rb pakai bca' });
    expect(imgPrompt).toContain(ACC_BCA);
    expect(imgPrompt).toContain('u_kucing');
    expect(imgPrompt).toContain('isTransaction');
    expect(imgPrompt).not.toContain('—');
    expect(txtPrompt).toContain('kopi 25rb pakai bca');
    expect(txtPrompt).toContain(ACC_BCA);
    expect(txtPrompt).not.toContain('—');
  });
});

describe('handleShortcutToken', () => {
  const fixedRandom = (len: number) => Uint8Array.from({ length: len }, (_, i) => (i + 7) % 256);
  const authed = async () => ({ id: UID });

  it('supports full lifecycle: status (empty) -> create -> status -> update -> rotate -> revoke', async () => {
    const fake = makeFakeDb({
      accounts: [
        { id: ACC_BCA, user_id: UID, name: 'BCA Utama', bank: 'bca', currency: 'IDR' },
        { id: ACC_GOPAY, user_id: UID, name: 'GoPay', bank: 'gopay', currency: 'IDR' },
      ],
    });
    const deps = { requireUser: authed, db: () => fake.db, randomBytes: fixedRandom, nowIso: () => '2026-12-07T12:00:00.000Z' };

    // 1. status when empty
    const st0 = await handleShortcutToken(
      new Request('https://edge.local/shortcut-token', { method: 'POST', body: JSON.stringify({ action: 'status' }) }),
      deps,
    );
    expect(st0.status).toBe(200);
    await expect(st0.json()).resolves.toEqual({ active: false, token: null });

    // 2. create
    const cr = await handleShortcutToken(
      new Request('https://edge.local/shortcut-token', {
        method: 'POST',
        body: JSON.stringify({
          action: 'create',
          label: 'iPhone 16 Pro',
          defaultAccountId: ACC_BCA,
          autoApply: false,
          timezone: 'Asia/Kuala_Lumpur',
        }),
      }),
      deps,
    );
    expect(cr.status).toBe(200);
    const crBody = ShortcutTokenResponse.parse(await cr.json());
    expect(crBody.active).toBe(true);
    expect(crBody.secret).toMatch(/^ars_[A-Za-z0-9_-]{43}$/);
    expect(crBody.token?.tokenPrefix).toBe(crBody.secret!.slice(0, 12));
    expect(crBody.token?.defaultAccountId).toBe(ACC_BCA);
    expect(crBody.token?.autoApply).toBe(false);
    expect(crBody.token?.timezone).toBe('Asia/Kuala_Lumpur');
    expect(crBody.token).not.toHaveProperty('token_hash');

    // Stored in DB as SHA-256 hash, NEVER plaintext secret
    expect(fake.tables.shortcut_tokens).toHaveLength(1);
    expect(fake.tables.shortcut_tokens[0]!.token_hash).toBe(await sha256Hex(crBody.secret!));
    expect(JSON.stringify(fake.tables.shortcut_tokens[0])).not.toContain(crBody.secret!);

    // 3. status returns metadata without secret
    const st1 = await handleShortcutToken(
      new Request('https://edge.local/shortcut-token', { method: 'POST', body: JSON.stringify({ action: 'status' }) }),
      deps,
    );
    const st1Body = ShortcutTokenResponse.parse(await st1.json());
    expect(st1Body.active).toBe(true);
    expect(st1Body.secret).toBeUndefined();
    expect(st1Body.token?.label).toBe('iPhone 16 Pro');

    // 4. update config
    const up = await handleShortcutToken(
      new Request('https://edge.local/shortcut-token', {
        method: 'POST',
        body: JSON.stringify({ action: 'update', defaultAccountId: ACC_GOPAY, autoApply: true }),
      }),
      deps,
    );
    expect(up.status).toBe(200);
    const upBody = ShortcutTokenResponse.parse(await up.json());
    expect(upBody.token?.defaultAccountId).toBe(ACC_GOPAY);
    expect(upBody.token?.autoApply).toBe(true);

    // 5. rotate revokes old token and carries over config
    const rot = await handleShortcutToken(
      new Request('https://edge.local/shortcut-token', {
        method: 'POST',
        body: JSON.stringify({ action: 'rotate' }),
      }),
      { ...deps, randomBytes: (len) => Uint8Array.from({ length: len }, (_, i) => (i + 99) % 256) },
    );
    expect(rot.status).toBe(200);
    const rotBody = ShortcutTokenResponse.parse(await rot.json());
    expect(rotBody.secret).not.toBe(crBody.secret);
    expect(rotBody.token?.defaultAccountId).toBe(ACC_GOPAY);
    expect(rotBody.token?.autoApply).toBe(true);
    expect(rotBody.token?.timezone).toBe('Asia/Kuala_Lumpur');
    expect(fake.tables.shortcut_tokens[0]!.revoked_at).toBe('2026-12-07T12:00:00.000Z');
    expect(fake.tables.shortcut_tokens[1]!.revoked_at).toBeNull();

    // 6. revoke
    const rev = await handleShortcutToken(
      new Request('https://edge.local/shortcut-token', { method: 'POST', body: JSON.stringify({ action: 'revoke' }) }),
      deps,
    );
    expect(rev.status).toBe(200);
    await expect(rev.json()).resolves.toEqual({ active: false, token: null });
    expect(fake.tables.shortcut_tokens[1]!.revoked_at).toBe('2026-12-07T12:00:00.000Z');
  });

  it('rejects unowned defaultAccountId (403), update without active token (404), and invalid timezone (400)', async () => {
    const fake = makeFakeDb({ accounts: [{ id: ACC_BCA, user_id: UID, name: 'BCA', bank: 'bca', currency: 'IDR' }] });
    const deps = { requireUser: authed, db: () => fake.db, randomBytes: fixedRandom };

    const notOwned = await handleShortcutToken(
      new Request('https://edge.local/shortcut-token', {
        method: 'POST',
        body: JSON.stringify({ action: 'create', defaultAccountId: ACC_OTHER_USER }),
      }),
      deps,
    );
    expect(notOwned.status).toBe(403);
    await expect(notOwned.json()).resolves.toMatchObject({ error: 'forbidden', message: 'account_not_owned' });

    const missing = await handleShortcutToken(
      new Request('https://edge.local/shortcut-token', {
        method: 'POST',
        body: JSON.stringify({ action: 'update', label: 'New' }),
      }),
      deps,
    );
    expect(missing.status).toBe(404);

    const badTz = await handleShortcutToken(
      new Request('https://edge.local/shortcut-token', {
        method: 'POST',
        body: JSON.stringify({ action: 'create', timezone: 'Mars/Olympus' }),
      }),
      deps,
    );
    expect(badTz.status).toBe(400);
  });
});

describe('handleShortcutCapture', () => {
  const fixedNow = () => new Date('2026-12-07T07:30:00.000Z'); // 14:30 Asia/Jakarta

  it('rejects query-string tokens (400), missing/revoked tokens (401), and suspended/banned users (403)', async () => {
    const fake = await defaultCaptureDb();
    const deps = { db: () => fake.db, now: fixedNow };

    const queryTok = await handleShortcutCapture(
      new Request(`https://edge.local/shortcut-capture?token=${TEST_SECRET}`, { method: 'GET' }),
      deps,
    );
    expect(queryTok.status).toBe(400);

    const noTok = await handleShortcutCapture(new Request('https://edge.local/shortcut-capture', { method: 'GET' }), deps);
    expect(noTok.status).toBe(401);

    // Revoked token -> 401
    fake.tables.shortcut_tokens[0]!.revoked_at = '2026-12-06T00:00:00.000Z';
    const revokedRes = await handleShortcutCapture(
      new Request('https://edge.local/shortcut-capture', { method: 'GET', headers: { 'X-Arshif-Token': TEST_SECRET } }),
      deps,
    );
    expect(revokedRes.status).toBe(401);

    // Suspended profile -> 403
    const suspendedFake = await defaultCaptureDb({
      profiles: [{ id: UID, lang: 'en', main_currency: 'IDR', suspended_at: '2026-12-01T00:00:00.000Z', categories: {} }],
    });
    const suspRes = await handleShortcutCapture(
      new Request('https://edge.local/shortcut-capture?format=text', {
        method: 'GET',
        headers: { Authorization: `Bearer ${TEST_SECRET}` },
      }),
      { db: () => suspendedFake.db, now: fixedNow },
    );
    expect(suspRes.status).toBe(403);
    expect(suspRes.headers.get('content-type')).toContain('text/plain');
    await expect(suspRes.text()).resolves.toBe('Your Arshif account is suspended.');

    // Banned auth user -> 403
    const bannedFake = await defaultCaptureDb({
      authUsers: { [UID]: { id: UID, banned_until: '2099-01-01T00:00:00.000Z' } },
    });
    const banRes = await handleShortcutCapture(
      new Request('https://edge.local/shortcut-capture', {
        method: 'GET',
        headers: { 'X-Arshif-Token': TEST_SECRET },
      }),
      { db: () => bannedFake.db, now: fixedNow },
    );
    expect(banRes.status).toBe(403);
  });

  it('supports GET ping and JSON { ping: true } without consuming quota or rate limit', async () => {
    const fake = await defaultCaptureDb();
    const genMock = jest.fn();
    const deps = { db: () => fake.db, generateJson: genMock, now: fixedNow };

    const getRes = await handleShortcutCapture(
      new Request('https://edge.local/shortcut-capture', {
        method: 'GET',
        headers: { 'X-Arshif-Token': TEST_SECRET },
      }),
      deps,
    );
    expect(getRes.status).toBe(200);
    const getBody = ShortcutCaptureResponse.parse(await getRes.json());
    expect(getBody).toMatchObject({ ok: true, ping: true, status: 'connected' });
    expect(getBody.message).not.toContain('—');

    const postPing = await handleShortcutCapture(
      new Request('https://edge.local/shortcut-capture?format=text', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${TEST_SECRET}` },
        body: JSON.stringify({ ping: true }),
      }),
      deps,
    );
    expect(postPing.status).toBe(200);
    expect(postPing.headers.get('content-type')).toContain('text/plain');
    await expect(postPing.text()).resolves.toBe('Arshif terhubung. Back Tap siap dipakai.');
    expect(fake.rpcCalls).toHaveLength(0);
    expect(genMock).not.toHaveBeenCalled();
  });

  it('captures raw PNG binary via Gemini Vision, resolves account via smartlog_links, calls shortcut_ingest with 17 params, and never uses storage', async () => {
    const fake = await defaultCaptureDb();
    const genMock = jest.fn(async () => ({
      isTransaction: true,
      type: 'expense',
      merchant: 'Kopi Kenangan',
      amount: '38000',
      currency: 'IDR',
      bankHint: 'myBCA',
      accountId: null,
      categoryKey: 'hangout',
      date: '2026-12-07',
      time: '14:25',
      paymentMethod: 'QRIS',
      summary: 'QRIS Kopi Kenangan',
      confidence: { merchant: 0.95, amount: 0.98, type: 0.99 },
    }));

    const res = await handleShortcutCapture(
      new Request('https://edge.local/shortcut-capture', {
        method: 'POST',
        headers: { 'Content-Type': 'image/png', 'X-Arshif-Token': TEST_SECRET },
        body: VALID_PNG,
      }),
      { db: () => fake.db, generateJson: genMock, now: fixedNow },
    );

    expect(res.status).toBe(200);
    const body = ShortcutCaptureResponse.parse(await res.json());
    expect(body).toMatchObject({
      ok: true,
      status: 'applied',
      id: ITEM_ID,
      transactionId: TX_ID,
      type: 'expense',
      amount: 38000,
      currency: 'IDR',
      merchant: 'Kopi Kenangan',
      categoryKey: 'hangout',
      accountName: 'BCA Utama',
      deepLink: `arshif://trx/${TX_ID}`,
    });
    expect(body.message).toContain('Kopi Kenangan');
    expect(body.message).toContain('BCA Utama');
    expect(body.message).not.toContain('—');

    expect(genMock).toHaveBeenCalledTimes(1);
    expect(fake.storageCalls).toHaveLength(0);
    expect(fake.tables.shortcut_tokens[0]!.use_count).toBe(3);
    expect(fake.tables.shortcut_tokens[0]!.last_used_at).toBe('2026-12-07T07:30:00.000Z');

    const ingestCall = fake.rpcCalls.find((c) => c.name === 'shortcut_ingest');
    expect(ingestCall).toBeDefined();
    expect(Object.keys(ingestCall!.args).sort()).toEqual([
      'p_account_id',
      'p_amount',
      'p_auto_apply',
      'p_bank',
      'p_capture_key',
      'p_category_key',
      'p_currency',
      'p_date',
      'p_doubts',
      'p_excerpt',
      'p_fingerprint',
      'p_merchant',
      'p_package',
      'p_posted_at',
      'p_time',
      'p_type',
      'p_user',
    ]);
    expect(ingestCall!.args).toMatchObject({
      p_user: UID,
      p_package: 'shortcut.screenshot',
      p_bank: 'bca',
      p_account_id: ACC_BCA,
      p_amount: 38000,
      p_currency: 'IDR',
      p_auto_apply: true,
      p_doubts: [],
    });
  });

  it('accepts raw JPEG as application/octet-stream and marks low_confidence when AI confidence is low', async () => {
    const fake = await defaultCaptureDb();
    const genMock = jest.fn(async () => ({
      isTransaction: true,
      type: 'expense',
      merchant: 'Warung Buram',
      amount: '25000',
      currency: 'IDR',
      bankHint: 'jago',
      accountId: null,
      categoryKey: 'food',
      date: null,
      time: null,
      paymentMethod: null,
      summary: null,
      confidence: { merchant: 0.55, amount: 0.7, type: 0.9 },
    }));

    const res = await handleShortcutCapture(
      new Request('https://edge.local/shortcut-capture', {
        method: 'POST',
        headers: { 'Content-Type': 'application/octet-stream', 'X-Arshif-Token': TEST_SECRET },
        body: VALID_JPEG,
      }),
      { db: () => fake.db, generateJson: genMock, now: fixedNow },
    );
    expect(res.status).toBe(200);
    const body = ShortcutCaptureResponse.parse(await res.json());
    expect(body.status).toBe('review');
    expect(body.reasons).toContain('low_confidence');
    expect(body.accountName).toBe('Jago Kantong');
    expect(body.deepLink).toBe('arshif://otomasi/tinjau');

    const ingestCall = fake.rpcCalls.find((c) => c.name === 'shortcut_ingest')!;
    expect(ingestCall.args.p_doubts).toEqual(['low_confidence']);
    expect(ingestCall.args.p_date).toBe('2026-12-07');
    expect(ingestCall.args.p_time).toBe('14:30');
  });

  it('supports multipart/form-data (file and text fields) with mode=review override', async () => {
    const fake = await defaultCaptureDb();
    const genMock = jest.fn(async () => ({
      isTransaction: true,
      type: 'expense',
      merchant: 'Alfamart',
      amount: '54000',
      currency: 'IDR',
      bankHint: null,
      accountId: null,
      categoryKey: 'groceries',
      date: '2026-12-07',
      time: '14:10',
      paymentMethod: 'QRIS',
      summary: 'Alfamart',
      confidence: { merchant: 0.9, amount: 0.95, type: 0.95 },
    }));

    const form = new FormData();
    (form as unknown as { append: (k: string, v: unknown, name?: string) => void }).append(
      'file',
      new Blob([VALID_PNG], { type: 'image/png' }),
      'screen.png',
    );
    form.append('mode', 'review');

    const res = await handleShortcutCapture(
      new Request('https://edge.local/shortcut-capture', {
        method: 'POST',
        headers: { 'X-Arshif-Token': TEST_SECRET },
        body: form,
      }),
      { db: () => fake.db, generateJson: genMock, now: fixedNow },
    );
    expect(res.status).toBe(200);
    const body = ShortcutCaptureResponse.parse(await res.json());
    expect(body.status).toBe('review');
    expect(body.reasons).toContain('review_mode');
    // Fallback to token default_account_id (GoPay) when AI gave no bankHint/accountId
    expect(body.accountName).toBe('GoPay');
  });

  it('supports JSON text capture and JSON base64 image capture', async () => {
    const fake = await defaultCaptureDb();
    const genMock = jest.fn(async () => ({
      transcript: 'makan siang 40rb pakai bca',
      items: [
        {
          type: 'expense',
          merchant: 'Makan siang',
          amount: '40000',
          currency: 'IDR',
          accountId: ACC_BCA,
          accountHint: null,
          categoryKey: 'food',
          date: '2026-12-07',
          note: null,
          placeHint: null,
          time: '12:30',
        },
      ],
    }));

    const resText = await handleShortcutCapture(
      new Request('https://edge.local/shortcut-capture', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Arshif-Token': TEST_SECRET },
        body: JSON.stringify({ text: 'makan siang 40rb pakai bca' }),
      }),
      { db: () => fake.db, generateJson: genMock, now: fixedNow },
    );
    expect(resText.status).toBe(200);
    const bodyText = ShortcutCaptureResponse.parse(await resText.json());
    expect(bodyText).toMatchObject({ status: 'applied', merchant: 'Makan siang', amount: 40000, accountName: 'BCA Utama' });
    expect(fake.rpcCalls.find((c) => c.name === 'shortcut_ingest')!.args.p_package).toBe('shortcut.text');

    // JSON base64 image with data URI prefix + explicit fuzzy account override
    const pngBase64 = `data:image/png;base64,${bytesToBase64(VALID_PNG)}`;
    const genImg = jest.fn(async () => ({
      isTransaction: true,
      type: 'expense',
      merchant: 'Tokopedia',
      amount: '120000',
      currency: 'IDR',
      bankHint: 'bca',
      accountId: null,
      categoryKey: 'shopping',
      date: '2026-12-07',
      time: '15:00',
      paymentMethod: 'VA',
      summary: 'Tokopedia VA',
      confidence: { merchant: 0.9, amount: 0.95, type: 0.95 },
    }));
    const resImg = await handleShortcutCapture(
      new Request('https://edge.local/shortcut-capture', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Arshif-Token': TEST_SECRET },
        body: JSON.stringify({ image: pngBase64, account: 'Jago Kantong' }),
      }),
      { db: () => fake.db, generateJson: genImg, now: fixedNow },
    );
    expect(resImg.status).toBe(200);
    const bodyImg = ShortcutCaptureResponse.parse(await resImg.json());
    expect(bodyImg).toMatchObject({ status: 'applied', merchant: 'Tokopedia', amount: 120000, accountName: 'Jago Kantong' });
  });

  it('supports multipart text field, resolves null account to review (no_link), and formats 402 quota error in ?format=text', async () => {
    const fakeNoDefault = await defaultCaptureDb({
      tokens: [
        {
          id: TOK_ID,
          user_id: UID,
          label: 'Back Tap',
          token_hash: await sha256Hex(TEST_SECRET),
          token_prefix: TEST_SECRET.slice(0, 12),
          default_account_id: null,
          auto_apply: true,
          timezone: 'Asia/Jakarta',
          last_used_at: null,
          use_count: 0,
          created_at: '2026-12-01T00:00:00.000Z',
          revoked_at: null,
        },
      ],
    });
    const genText = jest.fn(async () => ({
      transcript: 'parkir 5rb',
      items: [
        {
          type: 'expense',
          merchant: 'Parkir',
          amount: '5000',
          currency: 'IDR',
          accountId: null,
          accountHint: null,
          categoryKey: 'fuel',
          date: '2026-12-07',
          note: null,
          placeHint: null,
          time: null,
        },
      ],
    }));

    const form = new FormData();
    form.append('text', 'parkir 5rb');
    const res = await handleShortcutCapture(
      new Request('https://edge.local/shortcut-capture', {
        method: 'POST',
        headers: { 'X-Arshif-Token': TEST_SECRET },
        body: form,
      }),
      { db: () => fakeNoDefault.db, generateJson: genText, now: fixedNow },
    );
    expect(res.status).toBe(200);
    const body = ShortcutCaptureResponse.parse(await res.json());
    expect(body.status).toBe('review');
    expect(body.accountName).toBeNull();
    expect(body.reasons).toContain('no_link');

    // Quota exhausted -> 402 plain text
    const fakeQuota = await defaultCaptureDb({
      profiles: [{ id: UID, lang: 'en', main_currency: 'USD', suspended_at: null, categories: {} }],
      rpc: {
        quota_try_consume: () => ({ data: false, error: null }),
      },
    });
    const resQuota = await handleShortcutCapture(
      new Request('https://edge.local/shortcut-capture?format=text', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Arshif-Token': TEST_SECRET },
        body: JSON.stringify({ amount: 1500, currency: 'USD', merchant: 'Coffee' }),
      }),
      { db: () => fakeQuota.db, generateJson: jest.fn(), now: fixedNow },
    );
    expect(resQuota.status).toBe(402);
    expect(resQuota.headers.get('content-type')).toContain('text/plain');
    await expect(resQuota.text()).resolves.toBe('Monthly automation quota reached. Open Arshif to upgrade.');
  });

  it('supports direct structured JSON without calling Gemini, consuming automation quota', async () => {
    const fake = await defaultCaptureDb();
    const genMock = jest.fn();

    const res = await handleShortcutCapture(
      new Request('https://edge.local/shortcut-capture', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Arshif-Token': TEST_SECRET },
        body: JSON.stringify({
          amount: 75000,
          currency: 'IDR',
          merchant: 'Indomaret',
          type: 'expense',
          categoryKey: 'groceries',
          accountId: ACC_JAGO,
          date: '2026-12-07',
          time: '09:15',
          note: 'Belanja mingguan',
        }),
      }),
      { db: () => fake.db, generateJson: genMock, now: fixedNow },
    );

    expect(res.status).toBe(200);
    const body = ShortcutCaptureResponse.parse(await res.json());
    expect(body).toMatchObject({
      ok: true,
      status: 'applied',
      amount: 75000,
      currency: 'IDR',
      merchant: 'Indomaret',
      categoryKey: 'groceries',
      accountName: 'Jago Kantong',
    });
    expect(genMock).not.toHaveBeenCalled();
    expect(fake.rpcCalls.map((c) => c.name)).toEqual(['rate_limit_hit', 'quota_try_consume', 'shortcut_ingest']);
    expect(fake.rpcCalls[2]!.args.p_package).toBe('shortcut.direct');
  });

  it('deduplicates BEFORE calling Gemini or consuming quota when capture_key already exists', async () => {
    const captureKey = `bt:${(await sha256Hex(VALID_PNG)).slice(0, 32)}`;
    const fake = await defaultCaptureDb({
      smartlogItems: [
        {
          id: ITEM_ID,
          user_id: UID,
          capture_key: captureKey,
          status: 'applied',
          transaction_id: TX_ID,
          type: 'expense',
          amount: 38000,
          currency: 'IDR',
          merchant: 'Kopi Kenangan',
          account_id: ACC_BCA,
          reasons: [],
        },
      ],
    });
    const genMock = jest.fn();

    const res = await handleShortcutCapture(
      new Request('https://edge.local/shortcut-capture', {
        method: 'POST',
        headers: { 'Content-Type': 'image/png', 'X-Arshif-Token': TEST_SECRET },
        body: VALID_PNG,
      }),
      { db: () => fake.db, generateJson: genMock, now: fixedNow },
    );

    expect(res.status).toBe(200);
    const body = ShortcutCaptureResponse.parse(await res.json());
    expect(body).toMatchObject({ ok: true, status: 'applied', repeat: true, id: ITEM_ID, transactionId: TX_ID, accountName: 'BCA Utama' });
    expect(genMock).not.toHaveBeenCalled();
    expect(fake.rpcCalls.map((c) => c.name)).toEqual(['rate_limit_hit']);
  });

  it('refunds automation quota when screenshot is not a transaction and returns localized plain text on Accept: text/plain', async () => {
    const fake = await defaultCaptureDb({
      profiles: [{ id: UID, lang: 'ms', main_currency: 'MYR', suspended_at: null, categories: {} }],
    });
    const genMock = jest.fn(async () => ({
      isTransaction: false,
      type: 'expense',
      merchant: '',
      amount: null,
      currency: 'MYR',
      categoryKey: 'other',
      confidence: { merchant: 0, amount: 0, type: 0 },
    }));

    const res = await handleShortcutCapture(
      new Request('https://edge.local/shortcut-capture', {
        method: 'POST',
        headers: {
          'Content-Type': 'image/png',
          'X-Arshif-Token': TEST_SECRET,
          Accept: 'text/plain',
        },
        body: VALID_PNG,
      }),
      { db: () => fake.db, generateJson: genMock, now: fixedNow },
    );

    expect(res.status).toBe(422);
    expect(res.headers.get('content-type')).toContain('text/plain');
    await expect(res.text()).resolves.toBe('Tiada transaksi ditemui pada tangkapan ini. Kuota tidak ditolak.');
    expect(fake.rpcCalls.map((c) => c.name)).toEqual(['rate_limit_hit', 'ai_job_start', 'quota_try_consume', 'quota_refund']);
  });

  it('enforces rate_limit_hit (429 with Retry-After) BEFORE calling Gemini, in both JSON and ?format=text (tr)', async () => {
    const fake = await defaultCaptureDb({
      profiles: [{ id: UID, lang: 'tr', main_currency: 'TRY', suspended_at: null, categories: {} }],
      rpc: {
        rate_limit_hit: () => ({ data: false, error: null }),
      },
    });
    const genMock = jest.fn();

    const res = await handleShortcutCapture(
      new Request('https://edge.local/shortcut-capture?format=text', {
        method: 'POST',
        headers: { 'Content-Type': 'image/png', 'X-Arshif-Token': TEST_SECRET },
        body: VALID_PNG,
      }),
      { db: () => fake.db, generateJson: genMock, now: fixedNow },
    );

    expect(res.status).toBe(429);
    expect(res.headers.get('retry-after')).toBe('60');
    expect(res.headers.get('content-type')).toContain('text/plain');
    await expect(res.text()).resolves.toBe('Çok fazla istek. Bir dakika sonra tekrar dene.');
    expect(genMock).not.toHaveBeenCalled();
    expect(fake.rpcCalls).toEqual([
      {
        name: 'rate_limit_hit',
        args: { p_user: UID, p_bucket: 'shortcut_capture', p_per_min: 10, p_per_day: 150 },
      },
    ]);
  });
});
