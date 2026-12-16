import { CreditCard, Ellipsis, HandCoins, Info, Pencil, ScanText, Split, Trash2 } from 'lucide-react-native';
import { useRouter } from 'expo-router';
import { useState, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { categoryLabel, useI18n } from '@/i18n';
import { usePaywall } from '@/components/shell/Paywall';
import { afterSheetClose, HeaderActions, HeaderMenu, MenuRow, type HeaderAction } from '@/components/shell/HeaderActions';
import { ScreenHeader } from '@/components/shell/ScreenHeader';
import { AppText, Button, Card, CategoryIcon, CurrencyText, Dialog, EmptyState, Group, Icon, PressableScale, Skeleton, Tooltip, useToast } from '@/components/ui';
import type { TextTone } from '@/components/ui/AppText';
import type { Account } from '@/data/types';
import { PlaceMap } from '@/features/places/PlaceField';
import { invokeFn } from '@/data/remote/functions';
import { failureOf } from '@/features/capture/CaptureError';
import { putHandoff } from '@/features/capture/handoff';
import { ReceiptPhoto } from '@/features/capture/ReceiptPhoto';
import { InfoRow } from './InfoRow';
import { ReimbursementCard } from './ReimbursementCard';
import { ReceiptCard, ReceiptDetailsCard } from './ReceiptSections';
import { dayLabel, dayLong, diffDays, todayYmd } from '@/lib/dates';
import { txFxBasis } from '@/lib/fxBasis';
import { formatMoney } from '@/lib/money';
import { useStore } from '@/state/AppStore';
import { useTheme } from '@/theme/ThemeProvider';
import { elevation, fonts, layout, radius, space } from '@/theme/tokens';
import { aiCategories } from '@/constants/categories';

import { FUNCTIONS, ScanResult } from '../../../supabase/functions/_shared/contracts';

/**
 * Isi detail transaksi. Layar /trx/[id] membungkusnya sebagai `sheet` mengambang;
 * di desktop tab Transaksi menampilkannya `embedded` di panel samping.
 */
export function TransactionDetail({
  id,
  embedded,
  sheet,
  onDeleted,
  onOpenTx,
}: {
  id: string;
  embedded?: boolean;
  sheet?: boolean;
  onDeleted: () => void;
  onOpenTx?: (id: string) => void;
}) {
  const router = useRouter();
  const { t, lang } = useI18n();
  const { colors, scheme } = useTheme();
  const { show } = useToast();
  const { state, dispatch, refreshUsage, reload } = useStore();
  const paywall = usePaywall();
  const [confirm, setConfirm] = useState(false);
  const [rereading, setRereading] = useState(false);
  const tx = state.transactions.find((item) => item.id === id);

  // Baca ulang foto struk yang tersimpan (memakai kuota scan), lalu periksa hasilnya di layar review.
  const reread = async (path: string, txId: string) => {
    setRereading(true);
    try {
      const result = await invokeFn(FUNCTIONS.scan, { path, lang, categories: aiCategories(state.categories) }, ScanResult);
      putHandoff('scan', { result, receiptPath: path, txId });
      router.push('/scan-review');
    } catch (e) {
      const failure = failureOf(e);
      if (failure === 'quota') paywall(t('capture.scan.limitReason'));
      else show({ tone: 'error', title: t(failure === 'unreadable' ? 'capture.scan.failedTitle' : 'tx.receipt.rereadFailed') });
    } finally {
      refreshUsage();
      setRereading(false);
    }
  };

  if (!tx && (state.status === 'idle' || state.status === 'loading')) {
    if (sheet) {
      return (
        <View style={styles.sheetSkeleton} accessibilityLabel={t('common.loading')} aria-busy>
          <View style={styles.heroSheet}>
            <Skeleton width={56} height={56} radius={radius.full} />
            <Skeleton width={140} height={18} radius={radius.sm} />
            <Skeleton width={180} height={36} radius={radius.md} />
            <Skeleton width={110} height={14} radius={radius.sm} />
          </View>
          <View style={styles.skelRows}>
            <Skeleton height={20} radius={radius.sm} />
            <Skeleton height={20} radius={radius.sm} />
            <Skeleton height={20} radius={radius.sm} />
          </View>
        </View>
      );
    }
    const skel = (
      <>
        <Skeleton height={120} radius={radius.lg} />
        <Skeleton height={180} radius={radius.lg} />
      </>
    );
    if (embedded) return skel;
    return (
      <>
        <ScreenHeader title={t('tx.detail.title')} />
        {skel}
      </>
    );
  }

  if (!tx && state.status === 'error') {
    const err = <EmptyState kind="error" title={t('tx.errorTitle')} message={t('tx.errorMessage')} actionLabel={t('common.retry')} onAction={reload} />;
    if (embedded || sheet) return err;
    return (
      <>
        <ScreenHeader title={t('tx.detail.title')} />
        {err}
      </>
    );
  }

  if (!tx) {
    const empty = <EmptyState title={t('tx.detail.notFoundTitle')} message={t('tx.detail.notFoundMessage')} actionLabel={t('tx.detail.toList')} onAction={() => router.replace('/transaksi')} />;
    if (embedded || sheet) return empty;
    return (
      <>
        <ScreenHeader title={t('tx.detail.title')} />
        {empty}
      </>
    );
  }

  const account = state.accounts.find((a) => a.id === tx.accountId);
  const toAccount = state.accounts.find((a) => a.id === tx.toAccountId);
  const fxBasis = txFxBasis(tx, account, toAccount);
  const kind = tx.type === 'income' ? 'income' : tx.type === 'transfer' ? 'balance' : 'expense';

  const diff = diffDays(todayYmd(), tx.date);
  const dateText = diff === 0 || diff === 1 ? dayLabel(tx.date, lang) : dayLong(tx.date, lang);
  const timestamp = tx.time ? `${dateText}, ${tx.time.replace(':', '.')}` : dateText;

  const openEdit = () => router.push({ pathname: '/tambah', params: { id: tx.id } });
  const openSplit = () => router.push({ pathname: '/rencana/split/[id]', params: { id: 'baru', tx: tx.id } });

  const headerActions: HeaderAction[] = [
    ...(tx.type === 'expense'
      ? [{ key: 'split', label: t('plan.split.fromReceipt'), icon: Split, onPress: openSplit }]
      : []),
    { key: 'edit', label: t('tx.detail.edit'), icon: Pencil, pinned: true, onPress: openEdit },
    { key: 'delete', label: t('tx.detail.delete'), icon: Trash2, danger: true, onPress: () => setConfirm(true) },
  ];

  const sheetMenuActions: HeaderAction[] = [
    { key: 'edit', label: t('tx.detail.edit'), icon: Pencil, onPress: openEdit },
    ...(tx.type === 'expense'
      ? [{ key: 'split', label: t('plan.split.fromReceipt'), icon: Split, onPress: openSplit }]
      : []),
    ...(tx.type === 'expense' && !tx.reimburseStatus
      ? [
          {
            key: 'reimburse',
            label: t('tx.reimb.toggle'),
            icon: HandCoins,
            onPress: () => dispatch({ type: 'tx/reimburse', id: tx.id, status: 'pending', reimbursedBy: null }),
          },
        ]
      : []),
    { key: 'delete', label: t('tx.detail.delete'), icon: Trash2, danger: true, onPress: () => setConfirm(true) },
  ];

  const showReimb =
    tx.type === 'expense'
      ? !sheet || !!tx.reimburseStatus
      : tx.type === 'income'
        ? state.transactions.some((e) => e.reimbursedBy === tx.id)
        : false;
  const hasExtras = Boolean(tx.place || fxBasis || (tx.items && tx.items.length > 0) || tx.receipt || tx.receiptPath || showReimb);

  const extraSections = (
    <>
      {tx.place && (
        <Group label={t('tx.place.label')}>
          <Card padding={0}>
            <PlaceMap place={tx.place} />
            <View style={styles.place}>
              <AppText variant="bodyStrong">{tx.place.name}</AppText>
              {tx.place.address ? (
                <AppText variant="caption" tone="muted">
                  {tx.place.address}
                </AppText>
              ) : null}
            </View>
          </Card>
        </Group>
      )}
      {fxBasis && (
        <Card>
          <View style={styles.convHead}>
            <AppText variant="h3">{t('tx.detail.conversion')}</AppText>
            <Tooltip text={t('tx.detail.rateInfo')} accessibilityLabel={t('tx.detail.rateInfoLabel')}>
              <Icon icon={Info} color={colors.textMuted} size={18} />
            </Tooltip>
          </View>
          <InfoRow
            label={fxBasis.kind === 'remittance' ? t('tx.detail.remitSent', { account: account?.name ?? '-' }) : t('tx.detail.receiptAmount')}
            value={formatMoney(fxBasis.fromAmount, fxBasis.fromCurrency)}
            divider
          />
          <InfoRow
            label={fxBasis.kind === 'remittance' ? t('tx.detail.remitReceived', { account: toAccount?.name ?? '-' }) : t('tx.detail.deductedFrom', { account: account?.name ?? '-' })}
            value={formatMoney(fxBasis.toAmount, fxBasis.toCurrency)}
            divider
          />
          <InfoRow
            label={t('tx.detail.rate')}
            value={`1 ${fxBasis.fromCurrency} = ${fxBasis.effectiveRate} ${fxBasis.toCurrency}`}
            divider={fxBasis.fxDeltaTo !== null && fxBasis.fxDeltaTo !== 0}
          />
          {fxBasis.fxDeltaTo !== null && fxBasis.fxDeltaTo !== 0 && (
            <InfoRow label={t('tx.detail.fxDelta')} value={formatMoney(fxBasis.fxDeltaTo, fxBasis.toCurrency, 'always')} />
          )}
        </Card>
      )}
      {((tx.items && tx.items.length > 0) || tx.receipt) && (
        <ReceiptCard title={t('tx.detail.receiptItems')} items={tx.items ?? []} currency={tx.currency} receipt={tx.receipt} total={tx.amount} />
      )}
      {tx.receipt && <ReceiptDetailsCard receipt={tx.receipt} />}
      {tx.receiptPath && <ReceiptPhoto path={tx.receiptPath} merchant={tx.merchant} />}
      {showReimb && <ReimbursementCard tx={tx} onOpenTx={onOpenTx} />}
      {tx.receiptPath && tx.type === 'expense' && (
        <Button label={t('tx.receipt.reread')} icon={ScanText} variant="secondary" fullWidth loading={rereading} disabled={rereading} onPress={() => void reread(tx.receiptPath!, tx.id)} />
      )}
    </>
  );

  const deleteDialog = (
    <Dialog
      visible={confirm}
      tone="danger"
      title={t('tx.detail.deleteTitle')}
      message={t('tx.detail.deleteMessage', { merchant: tx.merchant, amount: formatMoney(tx.amount, tx.currency), account: account?.name ?? t('tx.detail.deleteAccountFallback') })}
      confirmLabel={t('tx.detail.deleteConfirm')}
      onCancel={() => setConfirm(false)}
      onConfirm={() => {
        setConfirm(false);
        dispatch({ type: 'tx/delete', id: tx.id });
        show({ tone: 'success', title: t('tx.detail.deleted') });
        onDeleted();
      }}
    />
  );

  if (sheet) {
    return (
      <>
        <View style={styles.heroSheetWrap}>
          <View style={styles.menuAnchor}>
            <HeaderMenu
              trigger={(showMenu, open) => (
                <PressableScale
                  accessibilityLabel={t('common.moreActions')}
                  accessibilityState={{ expanded: open }}
                  focusRadius={radius.full}
                  onPress={showMenu}
                  style={[
                    styles.moreBtn,
                    { backgroundColor: colors.surfaceRaised, borderColor: open ? colors.accent : colors.border },
                    elevation[scheme].card,
                  ]}
                >
                  <Icon icon={Ellipsis} color={colors.text} size={layout.iconSize.md} />
                </PressableScale>
              )}
            >
              {(close) =>
                sheetMenuActions.map((a, i) => (
                  <MenuRow
                    key={a.key}
                    action={a}
                    divider={i < sheetMenuActions.length - 1}
                    onPress={() => {
                      close();
                      afterSheetClose(a.onPress);
                    }}
                  />
                ))
              }
            </HeaderMenu>
          </View>
          <View style={styles.heroSheet}>
            <CategoryIcon category={tx.categoryKey} size={56} />
            <AppText align="center" numberOfLines={2} style={styles.merchant}>
              {tx.merchant}
            </AppText>
            <CurrencyText amount={tx.amount} currency={tx.currency} kind={kind} variant="balanceHero" />
            <AppText variant="caption" tone="muted" align="center">
              {timestamp}
            </AppText>
          </View>
        </View>

        <View style={styles.metaGroup}>
          {tx.reimburseStatus ? (
            <SheetRow
              label={t('tx.detail.status')}
              value={t(tx.reimburseStatus === 'pending' ? 'tx.reimb.pending' : 'tx.reimb.done')}
              tone={tx.reimburseStatus === 'pending' ? 'warning' : 'positive'}
            />
          ) : null}
          <SheetRow label={tx.type === 'transfer' ? t('tx.detail.fromAccount') : t('tx.detail.account')} value={<AccountValue account={account} />} />
          {tx.type === 'transfer' && <SheetRow label={t('tx.detail.toAccount')} value={<AccountValue account={toAccount} />} />}
          <SheetRow label={t('tx.detail.source')} value={t(`tx.source.${tx.source}`)} />
          {tx.note ? <SheetRow label={t('tx.detail.note')} value={tx.note} /> : null}
        </View>

        <View style={[styles.hairline, { backgroundColor: colors.border }]} />

        <View style={styles.metaGroup}>
          <SheetRow label={t('tx.detail.category')} value={categoryLabel(t, tx.categoryKey)} />
        </View>

        {hasExtras ? <View style={styles.extras}>{extraSections}</View> : null}

        <View style={[styles.hairline, styles.footerRule, { backgroundColor: colors.border }]} />
        <PressableScale
          accessibilityRole="button"
          accessibilityLabel={t('tx.form.titleEdit')}
          focusRadius={radius.md}
          scaleTo={0.985}
          onPress={openEdit}
          style={styles.footerBtn}
        >
          <Icon icon={Pencil} color={colors.textSecondary} size={layout.iconSize.sm} />
          <AppText variant="bodyStrong">{t('tx.form.titleEdit')}</AppText>
        </PressableScale>

        {deleteDialog}
      </>
    );
  }

  const actionsEl = <HeaderActions actions={headerActions} />;
  return (
    <>
      {embedded ? (
        <View style={styles.panelHead}>
          <AppText variant="h2" accessibilityRole="header">
            {t('tx.detail.title')}
          </AppText>
          <View style={styles.panelActions}>{actionsEl}</View>
        </View>
      ) : (
        <ScreenHeader title={t('tx.detail.title')} right={actionsEl} />
      )}
      <View style={styles.hero}>
        <CategoryIcon category={tx.categoryKey} size={56} />
        <AppText variant="h2" align="center">
          {tx.merchant}
        </AppText>
        <CurrencyText amount={tx.amount} currency={tx.currency} kind={kind} variant="amountHero" />
        <AppText variant="caption" tone="muted">
          {timestamp}
        </AppText>
      </View>
      <Card>
        <SheetRow framed label={tx.type === 'transfer' ? t('tx.detail.fromAccount') : t('tx.detail.account')} value={<AccountValue account={account} />} divider />
        {tx.type === 'transfer' && <SheetRow framed label={t('tx.detail.toAccount')} value={<AccountValue account={toAccount} />} divider />}
        <InfoRow label={t('tx.detail.category')} value={categoryLabel(t, tx.categoryKey)} divider />
        <InfoRow label={t('tx.detail.source')} value={t(`tx.source.${tx.source}`)} divider={!!tx.note} />
        {tx.note && <InfoRow label={t('tx.detail.note')} value={tx.note} />}
      </Card>
      {extraSections}
      {deleteDialog}
    </>
  );
}

function SheetRow({
  label,
  value,
  tone,
  divider,
  framed,
}: {
  label: string;
  value: ReactNode;
  tone?: TextTone;
  divider?: boolean;
  framed?: boolean;
}) {
  const { colors } = useTheme();
  return (
    <View
      style={[
        styles.sheetRow,
        framed ? styles.sheetRowFramed : styles.sheetRowCompact,
        divider && { borderBottomWidth: layout.hairline, borderBottomColor: colors.border },
      ]}
    >
      <AppText variant={framed ? 'caption' : 'body'} tone="secondary">
        {label}
      </AppText>
      {typeof value === 'string' ? (
        <AppText variant="bodyStrong" align="right" numeric tone={tone} style={styles.rowValue}>
          {value}
        </AppText>
      ) : (
        <View style={styles.rowValue}>{value}</View>
      )}
    </View>
  );
}

function AccountValue({ account }: { account?: Pick<Account, 'name' | 'last4'> }) {
  const { colors } = useTheme();
  return (
    <View style={styles.accountWrap}>
      <AppText variant="bodyStrong" numberOfLines={1} style={styles.accountName}>
        {account?.name ?? '-'}
      </AppText>
      {account?.last4 ? (
        <>
          <AppText variant="bodyStrong" numeric>
            {`•••• ${account.last4}`}
          </AppText>
          <Icon icon={CreditCard} color={colors.text} size={15} />
        </>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  panelHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.md, minHeight: 44 },
  panelActions: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  convHead: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  hero: { alignItems: 'center', gap: space.sm, paddingVertical: space.lg },
  heroSheetWrap: { position: 'relative' },
  menuAnchor: { position: 'absolute', top: 0, right: 0, zIndex: 2 },
  moreBtn: { width: 44, height: 44, borderRadius: radius.full, borderWidth: layout.hairline, alignItems: 'center', justifyContent: 'center' },
  heroSheet: { alignItems: 'center', gap: space.xs + 2, paddingTop: space.xs, paddingBottom: space.xl, paddingHorizontal: space.xl },
  merchant: { fontFamily: fonts.semibold, fontSize: 17, lineHeight: 22, marginTop: space.xs },
  metaGroup: { gap: 0 },
  sheetRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: space.lg },
  sheetRowCompact: { paddingVertical: 9 },
  sheetRowFramed: { alignItems: 'baseline', paddingVertical: space.md },
  rowValue: { flex: 1, minWidth: 0 },
  accountWrap: { flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: space.xs + 2 },
  accountName: { flexShrink: 1 },
  hairline: { height: layout.hairline, marginVertical: space.sm },
  extras: { gap: space.md, marginTop: space.md },
  footerRule: { marginTop: space.md, marginBottom: space.xs },
  footerBtn: { minHeight: 48, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: space.sm, paddingVertical: space.sm },
  place: { gap: space.xxs, paddingVertical: space.md, paddingHorizontal: space.xl },
  sheetSkeleton: { gap: space.lg, paddingBottom: space.md },
  skelRows: { gap: space.md },
});
