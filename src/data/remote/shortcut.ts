import { SUPABASE_URL } from '@/config/public';

import {
  ErrorBody,
  FUNCTIONS,
  ShortcutCaptureResponse,
  ShortcutTokenResponse,
  type ShortcutTokenInfo,
} from '../../../supabase/functions/_shared/contracts';
import { invokeFn } from './functions';

export type { ShortcutCaptureResponse, ShortcutTokenInfo, ShortcutTokenResponse };

export const SHORTCUT_CAPTURE_URL = `${SUPABASE_URL}/functions/v1/${FUNCTIONS.shortcutCapture}`;
export const SHORTCUT_CAPTURE_TEXT_URL = `${SHORTCUT_CAPTURE_URL}?format=text`;

export type ShortcutConfigPatch = {
  label?: string;
  defaultAccountId?: string | null;
  autoApply?: boolean;
  timezone?: string;
};

function definedProps(patch?: ShortcutConfigPatch): Record<string, unknown> {
  if (!patch) return {};
  const out: Record<string, unknown> = {};
  if (patch.label !== undefined) out.label = patch.label;
  if (patch.defaultAccountId !== undefined) out.defaultAccountId = patch.defaultAccountId;
  if (patch.autoApply !== undefined) out.autoApply = patch.autoApply;
  if (patch.timezone !== undefined) out.timezone = patch.timezone;
  return out;
}

export function getShortcutStatus(): Promise<ShortcutTokenResponse> {
  return invokeFn(FUNCTIONS.shortcutToken, { action: 'status' }, ShortcutTokenResponse);
}

export function createShortcutToken(opts?: ShortcutConfigPatch): Promise<ShortcutTokenResponse> {
  return invokeFn(FUNCTIONS.shortcutToken, { action: 'create', ...definedProps(opts) }, ShortcutTokenResponse);
}

export function rotateShortcutToken(label?: string): Promise<ShortcutTokenResponse> {
  return invokeFn(
    FUNCTIONS.shortcutToken,
    { action: 'rotate', ...(label !== undefined ? { label } : {}) },
    ShortcutTokenResponse,
  );
}

export function revokeShortcutToken(): Promise<ShortcutTokenResponse> {
  return invokeFn(FUNCTIONS.shortcutToken, { action: 'revoke' }, ShortcutTokenResponse);
}

export function updateShortcutConfig(patch: ShortcutConfigPatch): Promise<ShortcutTokenResponse> {
  return invokeFn(FUNCTIONS.shortcutToken, { action: 'update', ...definedProps(patch) }, ShortcutTokenResponse);
}

export type ShortcutTestBody = { ping: true } | { text: string; timezone?: string };

export type ShortcutTestResult =
  | { ok: true; data: ShortcutCaptureResponse }
  | { ok: false; error: string; message?: string; status?: number };

export async function sendShortcutTest(secret: string, body: ShortcutTestBody): Promise<ShortcutTestResult> {
  const token = secret.trim();
  if (!token) return { ok: false, error: 'bad_request' };
  let res: Response;
  try {
    res = await fetch(SHORTCUT_CAPTURE_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Arshif-Token': token,
      },
      body: JSON.stringify(body),
    });
  } catch {
    return { ok: false, error: 'network' };
  }
  const raw = await res.json().catch(() => null);
  if (res.ok) {
    const parsed = ShortcutCaptureResponse.safeParse(raw);
    if (parsed.success) return { ok: true, data: parsed.data };
    return { ok: false, error: 'invalid', status: res.status };
  }
  const err = ErrorBody.safeParse(raw);
  if (err.success) {
    return { ok: false, error: err.data.error, message: err.data.message, status: res.status };
  }
  const msg =
    raw && typeof raw === 'object' && 'message' in raw && typeof (raw as { message?: unknown }).message === 'string'
      ? (raw as { message: string }).message
      : undefined;
  return { ok: false, error: 'server', message: msg, status: res.status };
}
