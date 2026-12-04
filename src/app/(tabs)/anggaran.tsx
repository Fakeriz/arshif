import { useRouter } from 'expo-router';
import { SlidersHorizontal } from 'lucide-react-native';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { DESKTOP_WIDE, GridCell, GridRow } from '@/components/shell/DesktopGrid';
import { Screen } from '@/components/shell/Screen';
import { HeaderButton } from '@/components/shell/HeaderActions';
import { TabHeader } from '@/components/shell/TabHeader';
import { AppText, Badge, Card, CurrencyText, DonutChart, EmptyState, PressableScale, Skeleton } from '@/components/ui';
import { BucketSection } from '@/features/budget/BucketSection';
import { BudgetPlanCard } from '@/features/budget/BudgetPlan';
import { MissingRatesBanner } from '@/features/fx/MissingRatesBanner';
import { PlanningEntries } from '@/features/planning/PlanningEntries';
import { SplitSheet } from '@/features/budget/SplitSheet';
import { useI18n } from '@/i18n';
import { BUCKETS } from '@/lib/budget';
import { shortDate, todayYmd } from '@/lib/dates';
import { formatMoney } from '@/lib/money';
import { computePaydayProjection } from '@/lib/planning/paydayCycle';
import { useStore } from '@/state/AppStore';
import { useDesktop } from '@/hooks/useDesktop';
import { useLoadState } from '@/state/loadState';
import { useBudget, useLedger } from '@/state/derived';
import { usePlanningOptional } from '@/state/planning';
import { useRetry } from '@/state/useRetry';
import { useTheme } from '@/theme/ThemeProvider';
import { radius, space } from '@/theme/tokens';

export default function AnggaranScreen() {
  const demo = useLoadState();
  const retry = useRetry();
  const router = useRouter();
  const { refreshing } = useStore();
  const { state, dispatch } = useStore();
  const { hues, colors: themeColors } = useTheme();
  const { t, lang } = useI18n();
  const { accounts, mainCurrency, transactions } = useLedger();
  const planCtx = usePlanningOptional();
  const b = useBudget();
  const [sheet, setSheet] = useState(false);
  const desktop = useDesktop();
  const colors = { needs: hues.sky, wants: hues.saffron, savings: hues.jade };
  const subtitle = t('budget.period', { start: shortDate(b.period.start, lang), end: shortDate(b.period.end, lang), days: b.period.daysLeft });
  const paydayProj = planCtx
    ? computePaydayProjection({
        bills: planCtx.bills,
        subscriptions: planCtx.subscriptions,
        accounts,
        transactions,
        today: todayYmd(),
        payday: state.payday,
        mainCurrency,
      })
    : null;

  if (demo === 'error') {
    return (
      <Screen tabs>
        <TabHeader title={t('budget.title')} />
        <EmptyState kind="error" title={t('budget.errorTitle')} message={t('budget.errorMessage')} actionLabel={t('common.retry')} onAction={retry} />
      </Screen>
    );
  }
  if (demo === 'loading') {
    return (
      <Screen tabs>
        <TabHeader title={t('budget.title')} />
        <View style={styles.skeleton} accessibilityLabel={t('budget.loading')} aria-busy>
          <Skeleton height={180} radius={radius.lg} />
          <Skeleton height={260} radius={radius.lg} />
          <Skeleton height={260} radius={radius.lg} />
        </View>
      </Screen>
    );
  }

  const total = b.spent.needs + b.spent.wants + b.spent.savings;
  const safe = (
    <Card>
      <View style={styles.safeHead}>
        <AppText variant="caption" tone="secondary">
          {t('budget.safeToSpend')}
        </AppText>
        <Badge label={t(`domain.pace.${b.flexPace}`)} tone={b.flexPace === 'sesuai' ? 'positive' : b.flexPace === 'agak_cepat' ? 'warning' : 'negative'} />
      </View>
      <View style={styles.safeRow}>
        <CurrencyText amount={b.safePerDay} currency={mainCurrency} variant="amountHero" />
        <AppText variant="caption" tone="muted">
          {t('budget.perDay')}
        </AppText>
      </View>
      <AppText variant="caption" tone="secondary" numeric>
        {transactions.length === 0
          ? t('budget.untouched')
          : t('budget.remaining', { amount: formatMoney(Math.max(0, b.flexLimit - b.flexSpent), mainCurrency), days: b.period.daysLeft })}
      </AppText>
      {b.flexLimit > 0 && (
        <AppText variant="caption" tone="muted" numeric style={styles.paceNote}>
          {t('budget.paceExplain', {
            used: Math.round((b.flexSpent / b.flexLimit) * 100),
            elapsed: Math.round((b.period.elapsedDays / b.period.totalDays) * 100),
          })}
        </AppText>
      )}
      {paydayProj && paydayProj.totalItems > 0 && (
        <PressableScale
          onPress={() => router.push('/rencana/tagihan')}
          focusRadius={radius.sm}
          accessibilityLabel={t('budget.paydayDueLine', { amount: formatMoney(paydayProj.totalDueMain, mainCurrency), date: shortDate(paydayProj.nextPayday, lang) })}
          style={[styles.paydayRow, { borderTopColor: themeColors.border }]}
        >
          <AppText variant="caption" tone="secondary" style={styles.flex} numeric>
            {t('budget.paydayDueLine', { amount: formatMoney(paydayProj.totalDueMain, mainCurrency), date: shortDate(paydayProj.nextPayday, lang) })}
          </AppText>
          {paydayProj.shortfallAccountsCount > 0 && (
            <Badge tone="negative" label={t('plan.bills.shortfallCount', { count: paydayProj.shortfallAccountsCount })} />
          )}
        </PressableScale>
      )}
    </Card>
  );
  const donut = (
    <Card padding="xl" style={desktop ? styles.fill : undefined}>
      <DonutChart
        currency={mainCurrency}
        centerLabel={t('budget.donutCenter')}
        emptyLabel={t('budget.donutEmpty')}
        segments={BUCKETS.map((x) => ({ key: x.key, label: t(`domain.bucket.${x.key}`), value: b.spent[x.key], color: colors[x.key], caption: t('budget.donutCaption', { amount: formatMoney(b.limits[x.key], mainCurrency), pct: state.split[x.key] }) }))}
      />
      {total === 0 && (
        <AppText variant="caption" tone="muted" align="center" style={styles.note}>
          {t('budget.chartHint')}
        </AppText>
      )}
    </Card>
  );
  const buckets = BUCKETS.map((x) => (
    <BucketSection
      key={x.key}
      bucket={x.key}
      label={t(`domain.bucket.${x.key}`)}
      percent={state.split[x.key]}
      color={colors[x.key]}
      spent={b.spent[x.key]}
      limit={b.limits[x.key]}
      pace={b.bucketPace(x.key)}
      currency={mainCurrency}
      categoryLimits={b.categoryLimits}
      categorySpent={b.categorySpent}
      style={desktop ? styles.grow : undefined}
    />
  ));
  const header = (
    <TabHeader
      title={t('budget.title')}
      subtitle={subtitle}
      right={<HeaderButton label={t('budget.adjust')} icon={SlidersHorizontal} onPress={() => setSheet(true)} />}
    />
  );
  const splitSheet = <SplitSheet visible={sheet} onClose={() => setSheet(false)} split={state.split} onSave={(split) => dispatch({ type: 'budget/split', split })} />;

  if (desktop) {
    // Desktop: ringkasan (aman dibelanjakan + rencana) di samping donut, tiga pos anggaran berdampingan,
    // lalu tagihan dan rencana selebar halaman.
    return (
      <Screen tabs maxWidth={DESKTOP_WIDE} onRefresh={retry} refreshing={refreshing}>
        {header}
        <MissingRatesBanner />
        <GridRow>
          <GridCell span={5} order={0}>
            {safe}
            <BudgetPlanCard style={styles.grow} />
          </GridCell>
          <GridCell span={7} order={1}>
            {donut}
          </GridCell>
        </GridRow>
        <GridRow>
          {buckets.map((bucket, i) => (
            <GridCell key={bucket.key} span={4} order={2 + i}>
              {bucket}
            </GridCell>
          ))}
        </GridRow>
        <PlanningEntries />
        {splitSheet}
      </Screen>
    );
  }

  return (
    <Screen tabs onRefresh={retry} refreshing={refreshing}>
      {header}
      {safe}
      <MissingRatesBanner />
      <BudgetPlanCard />
      {donut}
      {buckets}
      <PlanningEntries />
      {splitSheet}
    </Screen>
  );
}

const styles = StyleSheet.create({
  skeleton: { gap: space.lg },
  safeHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: space.sm },
  safeRow: { flexDirection: 'row', alignItems: 'baseline', gap: space.sm, marginVertical: space.sm },
  note: { marginTop: space.md },
  paceNote: { marginTop: space.xs },
  paydayRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.sm, marginTop: space.md, paddingTop: space.md, borderTopWidth: StyleSheet.hairlineWidth, minHeight: 44 },
  flex: { flex: 1, minWidth: 0 },
  fill: { flex: 1, justifyContent: 'center' },
  // Desktop: kartu terakhir di kolom mengisi sisa tinggi baris, jadi bawah kartu sejajar.
  grow: { flex: 1 },
});
