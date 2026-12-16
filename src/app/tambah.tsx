import { useLocalSearchParams, useNavigation, useRouter } from 'expo-router';
import { useMemo, useRef } from 'react';

import { useT } from '@/i18n';
import { Screen } from '@/components/shell/Screen';
import { ScreenHeader } from '@/components/shell/ScreenHeader';
import { EmptyState, Skeleton, useToast } from '@/components/ui';
import { categoriesFor } from '@/constants/categories';
import type { Transaction, TxType } from '@/data/types';
import { localHm } from '@/features/capture/clock';
import { TransactionForm } from '@/features/transactions/TransactionForm';
import { todayYmd } from '@/lib/dates';
import { CURRENCIES, currencyMeta, formatMoney } from '@/lib/money';
import { newId } from '@/lib/uuid';
import { useStore, type AccountWithBalance } from '@/state/AppStore';
import { useLedger } from '@/state/derived';
import { goBack } from '@/components/shell/goBack';
import { radius } from '@/theme/tokens';

type TambahParams = {
  id?: string | string[];
  type?: string | string[];
  amount?: string | string[];
  currency?: string | string[];
  merchant?: string | string[];
  category?: string | string[];
  account?: string | string[];
  note?: string | string[];
};

const VALID_TYPES: readonly TxType[] = ['expense', 'income', 'transfer'];

const firstParam = (v: string | string[] | undefined): string | undefined => {
  const raw = Array.isArray(v) ? v[0] : v;
  const trimmed = raw?.trim();
  return trimmed ? trimmed : undefined;
};

/**
 * Parse nominal deep link:
 * - Integer positif murni ("45000") -> minor units langsung.
 * - Desimal ("12.50" / "12,50") untuk mata uang berdesimal -> minor units via currencyMeta.
 */
export function parsePrefillAmount(raw: string | undefined, currency: string): number | null {
  if (!raw) return null;
  const s = raw.trim();
  if (/^\d+$/.test(s)) {
    const n = Number(s);
    return Number.isSafeInteger(n) && n > 0 ? n : null;
  }
  const m = currencyMeta(currency);
  if (m.exponent > 0) {
    const match = /^(\d+)[.,](\d{1,4})$/.exec(s);
    if (!match) return null;
    const intPart = match[1]!;
    const fracRaw = match[2]!;
    if (fracRaw.length > m.exponent && !/^0+$/.test(fracRaw.slice(m.exponent))) return null;
    const frac = fracRaw.slice(0, m.exponent).padEnd(m.exponent, '0');
    const n = Number(`${intPart}${frac}`);
    return Number.isSafeInteger(n) && n > 0 ? n : null;
  }
  return null;
}

/** Susun draf awal dari query params deep link bila `id` kosong; kembalikan undefined jika tidak ada parameter valid. */
export function buildPrefillDraft(
  params: Omit<TambahParams, 'id'>,
  accounts: AccountWithBalance[],
  activeAccountId: string | null,
  mainCurrency: string,
): Transaction | undefined {
  const rawType = firstParam(params.type);
  const rawAmount = firstParam(params.amount);
  const rawCurrency = firstParam(params.currency);
  const rawMerchant = firstParam(params.merchant);
  const rawCategory = firstParam(params.category);
  const rawAccount = firstParam(params.account);
  const rawNote = firstParam(params.note);

  const parsedType = VALID_TYPES.includes(rawType as TxType) ? (rawType as TxType) : undefined;
  const matchedAccount = rawAccount
    ? accounts.find((a) => a.id === rawAccount) ??
      accounts.find((a) => a.name.trim().toLowerCase() === rawAccount.toLowerCase())
    : undefined;
  const defaultAccount = accounts.find((a) => a.id === activeAccountId) ?? accounts[0];
  const upperCurrency = rawCurrency?.toUpperCase();
  const parsedCurrency = upperCurrency && /^[A-Z]{3}$/.test(upperCurrency) && upperCurrency in CURRENCIES ? upperCurrency : undefined;
  const effectiveCurrency = parsedCurrency ?? matchedAccount?.currency ?? defaultAccount?.currency ?? mainCurrency ?? 'IDR';
  const parsedAmount = parsePrefillAmount(rawAmount, effectiveCurrency);
  const effectiveType: TxType = parsedType ?? 'expense';
  const parsedCategory =
    rawCategory && effectiveType !== 'transfer' && categoriesFor(effectiveType).some((c) => c.key === rawCategory)
      ? rawCategory
      : undefined;
  const merchant = rawMerchant?.slice(0, 120);
  const note = rawNote?.slice(0, 200);

  if (!parsedType && parsedAmount === null && !parsedCurrency && !merchant && !parsedCategory && !matchedAccount && !note) {
    return undefined;
  }

  return {
    id: newId(),
    type: effectiveType,
    merchant: merchant ?? '',
    categoryKey: (parsedCategory ?? undefined) as unknown as string,
    accountId: (matchedAccount?.id ?? defaultAccount?.id ?? undefined) as unknown as string,
    date: todayYmd(),
    time: localHm(),
    amount: (parsedAmount ?? undefined) as unknown as number,
    currency: effectiveCurrency,
    note,
    source: 'manual',
  };
}

export default function TambahScreen() {
  const params = useLocalSearchParams<TambahParams>();
  const id = firstParam(params.id);
  const router = useRouter();
  // Simpan menunggu 450 ms (centang "Tersimpan"); pengguna yang sudah kembali sendiri tidak dipindah lagi.
  const navigation = useNavigation();
  const t = useT();
  const { show } = useToast();
  const { state, dispatch, reload } = useStore();
  const { accounts } = useLedger();
  const editing = id ? state.transactions.find((item) => item.id === id) : undefined;
  const draftIdRef = useRef<string | null>(null);
  const prefill = useMemo(() => {
    if (id) return undefined;
    const draft = buildPrefillDraft(
      {
        type: params.type,
        amount: params.amount,
        currency: params.currency,
        merchant: params.merchant,
        category: params.category,
        account: params.account,
        note: params.note,
      },
      accounts,
      state.activeAccountId,
      state.mainCurrency,
    );
    if (!draft) return undefined;
    if (!draftIdRef.current) draftIdRef.current = draft.id;
    return { ...draft, id: draftIdRef.current };
  }, [id, params.type, params.amount, params.currency, params.merchant, params.category, params.account, params.note, accounts, state.activeAccountId, state.mainCurrency]);
  const initial = editing ?? prefill;
  const loading = !!id && !editing && (state.status === 'idle' || state.status === 'loading');
  const failed = !!id && !editing && state.status === 'error';

  return (
    <Screen>
      <ScreenHeader title={editing ? t('tx.form.titleEdit') : t('tx.form.titleNew')} />
      {loading ? (
        <Skeleton height={280} radius={radius.lg} />
      ) : failed ? (
        <EmptyState kind="error" title={t('tx.errorTitle')} message={t('tx.errorMessage')} actionLabel={t('common.retry')} onAction={reload} />
      ) : id && !editing ? (
        <EmptyState title={t('tx.form.notFound')} actionLabel={t('common.back')} onAction={() => goBack(router)} />
      ) : (
        <TransactionForm
          accounts={accounts}
          initial={initial}
          onSubmit={(tx) => {
            dispatch({ type: editing ? 'tx/update' : 'tx/add', tx });
            show({ tone: 'success', title: editing ? t('tx.form.updated') : t('tx.form.saved'), message: `${tx.merchant} · ${formatMoney(tx.amount, tx.currency)}` });
            if (navigation.isFocused()) goBack(router);
          }}
        />
      )}
    </Screen>
  );
}
