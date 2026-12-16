/**
 * Manage personal Back Tap / iOS Shortcut API tokens (`shortcut_tokens`).
 * Secret is returned ONCE on `create` / `rotate`; only its SHA-256 hash is stored in DB.
 */
import type { SupabaseClient } from '@supabase/supabase-js';

import { adminClient, requireUser } from '../_shared/auth.ts';
import { ShortcutTokenAction, type ShortcutTokenInfo, type ShortcutTokenResponse } from '../_shared/contracts.ts';
import { createHandler, error, HttpError, json, readJson, serve } from '../_shared/http.ts';
import { logEvent } from '../_shared/logger.ts';

const SAFE_TOKEN_COLUMNS =
  'id, label, token_prefix, default_account_id, auto_apply, timezone, last_used_at, use_count, created_at';
const DEFAULT_LABEL = 'Back Tap';
const DEFAULT_TIMEZONE = 'Asia/Jakarta';

type TokenRow = {
  id: string;
  label: string;
  token_prefix: string;
  default_account_id: string | null;
  auto_apply: boolean;
  timezone: string;
  last_used_at: string | null;
  use_count: number;
  created_at: string;
};

export type ShortcutTokenDeps = {
  requireUser: (req: Request) => Promise<{ id: string }>;
  db: () => SupabaseClient;
  randomBytes: (len: number) => Uint8Array;
  nowIso: () => string;
};

function defaultRandomBytes(len: number): Uint8Array {
  const bytes = new Uint8Array(len);
  crypto.getRandomValues(bytes);
  return bytes;
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]!);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

function assertValidTimezone(tz: string): string {
  const trimmed = tz.trim();
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: trimmed });
    return trimmed;
  } catch {
    throw new HttpError('bad_request', 400, { message: 'invalid_timezone' });
  }
}

function toTokenInfo(row: TokenRow): ShortcutTokenInfo {
  return {
    id: row.id,
    label: row.label,
    tokenPrefix: row.token_prefix,
    defaultAccountId: row.default_account_id ?? null,
    autoApply: Boolean(row.auto_apply),
    timezone: row.timezone,
    lastUsedAt: row.last_used_at ?? null,
    useCount: Number(row.use_count ?? 0),
    createdAt: row.created_at,
  };
}

function mapDbError(err: { message?: string; code?: string } | null): never {
  const msg = err?.message ?? '';
  if (msg.includes('account_suspended')) throw new HttpError('forbidden', 403, { message: 'account_suspended' });
  if (msg.includes('account_not_owned')) throw new HttpError('forbidden', 403, { message: 'account_not_owned' });
  if (msg.includes('quota_shortcut_tokens')) throw new HttpError('quota', 402, { message: 'quota_shortcut_tokens' });
  throw new HttpError('server', 500);
}

async function assertAccountOwned(db: SupabaseClient, userId: string, accountId: string | null | undefined): Promise<void> {
  if (!accountId) return;
  const { data, error: accErr } = await db
    .from('accounts')
    .select('id')
    .eq('id', accountId)
    .eq('user_id', userId)
    .maybeSingle();
  if (accErr) throw new HttpError('server', 500);
  if (!data) throw new HttpError('forbidden', 403, { message: 'account_not_owned' });
}

async function fetchActiveToken(db: SupabaseClient, userId: string): Promise<TokenRow | null> {
  const { data, error: fetchErr } = await db
    .from('shortcut_tokens')
    .select(SAFE_TOKEN_COLUMNS)
    .eq('user_id', userId)
    .is('revoked_at', null)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (fetchErr) throw new HttpError('server', 500);
  return (data as TokenRow | null) ?? null;
}

export async function handleShortcutToken(req: Request, overrides: Partial<ShortcutTokenDeps> = {}): Promise<Response> {
  const deps: ShortcutTokenDeps = {
    requireUser: overrides.requireUser ?? requireUser,
    db: overrides.db ?? adminClient,
    randomBytes: overrides.randomBytes ?? defaultRandomBytes,
    nowIso: overrides.nowIso ?? (() => new Date().toISOString()),
  };

  try {
    const user = await deps.requireUser(req);
    const parsed = ShortcutTokenAction.safeParse(await readJson(req));
    if (!parsed.success) throw new HttpError('bad_request', 400);
    const input = parsed.data;
    const db = deps.db();

    if (input.action === 'status') {
      const row = await fetchActiveToken(db, user.id);
      const body: ShortcutTokenResponse = { active: !!row, token: row ? toTokenInfo(row) : null };
      return json(body);
    }

    if (input.action === 'revoke') {
      const { error: revErr } = await db
        .from('shortcut_tokens')
        .update({ revoked_at: deps.nowIso() })
        .eq('user_id', user.id)
        .is('revoked_at', null);
      if (revErr) mapDbError(revErr);
      const body: ShortcutTokenResponse = { active: false, token: null };
      return json(body);
    }

    if (input.action === 'update') {
      const existing = await fetchActiveToken(db, user.id);
      if (!existing) throw new HttpError('not_found', 404, { message: 'no_active_token' });

      if (input.defaultAccountId !== undefined) {
        await assertAccountOwned(db, user.id, input.defaultAccountId);
      }

      const patch: Record<string, unknown> = {};
      if (input.label !== undefined) patch.label = input.label;
      if (input.defaultAccountId !== undefined) patch.default_account_id = input.defaultAccountId;
      if (input.autoApply !== undefined) patch.auto_apply = input.autoApply;
      if (input.timezone !== undefined) patch.timezone = assertValidTimezone(input.timezone);

      if (Object.keys(patch).length === 0) {
        const body: ShortcutTokenResponse = { active: true, token: toTokenInfo(existing) };
        return json(body);
      }

      const { data: updated, error: updErr } = await db
        .from('shortcut_tokens')
        .update(patch)
        .eq('id', existing.id)
        .eq('user_id', user.id)
        .is('revoked_at', null)
        .select(SAFE_TOKEN_COLUMNS)
        .single();
      if (updErr || !updated) mapDbError(updErr);

      const body: ShortcutTokenResponse = { active: true, token: toTokenInfo(updated as TokenRow) };
      return json(body);
    }

    // create | rotate
    let label = DEFAULT_LABEL;
    let defaultAccountId: string | null = null;
    let autoApply = true;
    let timezone = DEFAULT_TIMEZONE;

    if (input.action === 'create') {
      if (input.defaultAccountId !== undefined) {
        await assertAccountOwned(db, user.id, input.defaultAccountId);
        defaultAccountId = input.defaultAccountId;
      }
      label = input.label ?? DEFAULT_LABEL;
      autoApply = input.autoApply ?? true;
      timezone = input.timezone ? assertValidTimezone(input.timezone) : DEFAULT_TIMEZONE;
    } else {
      const existing = await fetchActiveToken(db, user.id);
      if (existing) {
        label = input.label ?? existing.label;
        defaultAccountId = existing.default_account_id ?? null;
        autoApply = Boolean(existing.auto_apply);
        timezone = existing.timezone || DEFAULT_TIMEZONE;
      } else {
        label = input.label ?? DEFAULT_LABEL;
      }
      if (defaultAccountId) {
        await assertAccountOwned(db, user.id, defaultAccountId);
      }
    }

    const { error: revErr } = await db
      .from('shortcut_tokens')
      .update({ revoked_at: deps.nowIso() })
      .eq('user_id', user.id)
      .is('revoked_at', null);
    if (revErr) mapDbError(revErr);

    const secret = `ars_${toBase64Url(deps.randomBytes(32))}`;
    const tokenHash = await sha256Hex(secret);
    const tokenPrefix = secret.slice(0, 12);

    const { data: inserted, error: insErr } = await db
      .from('shortcut_tokens')
      .insert({
        user_id: user.id,
        label,
        token_hash: tokenHash,
        token_prefix: tokenPrefix,
        default_account_id: defaultAccountId,
        auto_apply: autoApply,
        timezone,
      })
      .select(SAFE_TOKEN_COLUMNS)
      .single();
    if (insErr || !inserted) mapDbError(insErr);

    const body: ShortcutTokenResponse = {
      active: true,
      token: toTokenInfo(inserted as TokenRow),
      secret,
    };
    return json(body);
  } catch (e) {
    if (e instanceof HttpError) return error(e.code, e.status, e.extra);
    logEvent('error', 'shortcut_token_unhandled', { error: e instanceof Error ? e.message : String(e) });
    return error('server', 500);
  }
}

export const shortcutTokenHandler = createHandler((req) => handleShortcutToken(req), {
  service: 'shortcut-token',
  methods: ['POST'],
});

if (typeof (globalThis as { Deno?: { serve?: unknown } }).Deno?.serve === 'function') {
  serve((req) => handleShortcutToken(req), { service: 'shortcut-token', methods: ['POST'] });
}
