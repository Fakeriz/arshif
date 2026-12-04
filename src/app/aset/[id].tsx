import { useLocalSearchParams, useRouter } from 'expo-router';
import { History, Pencil, Trash2 } from 'lucide-react-native';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { DESKTOP_WIDE, GridCell, GridRow } from '@/components/shell/DesktopGrid';
import { goBack } from '@/components/shell/goBack';
import { HeaderActions } from '@/components/shell/HeaderActions';
import { Screen } from '@/components/shell/Screen';
import { ScreenHeader } from '@/components/shell/ScreenHeader';
import { AppText, AssetIcon, Badge, Button, Card, CurrencyText, Dialog, EmptyState, Skeleton, TrendBadge, useToast } from '@/components/ui';
import { FairPriceCard } from '@/features/assets/FairPriceCard';
import { PriceAlertCard } from '@/features/assets/PriceAlertCard';
import { PriceChart } from '@/features/assets/PriceChart';
import { priceLabel, quantityLabel } from '@/features/assets/view';
import { InfoRow } from '@/features/transactions/InfoRow';
import { useDesktop } from '@/hooks/useDesktop';
import { useI18n } from '@/i18n';
import { chartSymbol, gainOf, isLiveType, unitOf, valuationIn, valueAsset } from '@/lib/assets';
import { shortDate } from '@/lib/dates';
import { formatMoney, formatUnitPrice } from '@/lib/money';
import { useStore } from '@/state/AppStore';
import { useAssets } from '@/state/assets';
import { InkCard } from '@/theme/ThemeProvider';
import { radius, space } from '@/theme/tokens';

export default function AssetDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const desktop = useDesktop();
  const { t, lang } = useI18n();
  const { show } = useToast();
  const { state, reload: reloadStore, refreshing: storeRefreshing } = useStore();
  const { assets, prices, status, refreshing: assetsRefreshing, reload, removeAsset } = useAssets();
  const [confirm, setConfirm] = useState(false);
  const asset = assets.find((a) => a.id === id);

  if (!asset && (status === 'idle' || status === 'loading')) {
    return (
      <Screen>
        <ScreenHeader title={t('assets.detail.title')} />
        <Skeleton height={160} radius={radius.card} />
        <Skeleton height={220} radius={radius.lg} />
      </Screen>
    );
  }

  if (!asset && status === 'error') {
    return (
      <Screen>
        <ScreenHeader title={t('assets.detail.title')} />
        <EmptyState kind="error" title={t('assets.loadErrorTitle')} message={t('assets.loadErrorMessage')} actionLabel={t('common.retry')} onAction={() => void reload()} />
      </Screen>
    );
  }

  if (!asset) {
    return (
      <Screen>
        <ScreenHeader title={t('assets.detail.title')} />
        <EmptyState title={t('plan.common.notFound')} message={t('plan.common.notFoundMessage')} actionLabel={t('plan.common.back')} onAction={() => goBack(router)} />
      </Screen>
    );
  }

  const openEdit = () => router.push({ pathname: '/aset/form', params: { id: asset.id } });

  const now = Date.now();
  const v = valueAsset(asset, prices, now);
  const mainVal = valuationIn(v, state.mainCurrency);
  const heroAmount = mainVal ?? v.value;
  const heroCurrency = mainVal !== null ? state.mainCurrency : v.currency;
  const showQuoteCompanion = v.value !== null && mainVal !== null && v.currency !== state.mainCurrency && !state.hideBalance;
  const quoteCompanion =
    v.value === null
      ? ''
      : v.value === 0 && v.majorValue && v.majorValue > 0
        ? formatUnitPrice(v.majorValue, v.currency)
        : formatMoney(v.value, v.currency);
  // Untung/rugi hanya dihitung dari harga live/terakhir, bukan dari harga beli itu sendiri.
  const gain = gainOf(asset, v);
  const live = isLiveType(asset.type);
  const liveTrouble = live && v.source !== 'manual' && (v.stale || v.source === 'buy' || v.source === 'none');
  const chart = chartSymbol(asset);
  const unit = t(`assets.unit.${unitOf(asset.type)}`);
  const qty = quantityLabel(asset, t, lang);
  const mask = (s: string) => (state.hideBalance ? '••••' : s);
  const rows: { label: string; value: string }[] = [];
  if (qty) rows.push({ label: t('assets.detail.quantity'), value: mask(qty) });
  if (asset.buyPrice !== undefined) rows.push({ label: t('assets.detail.buyPrice'), value: mask(t('assets.detail.perUnit', { price: formatMoney(asset.buyPrice, asset.currency), unit })) });
  if (v.source === 'live' && v.unitPrice !== undefined) {
    rows.push({ label: t('assets.detail.currentPrice'), value: mask(t('assets.detail.perUnit', { price: formatUnitPrice(v.unitPrice, v.currency), unit })) });
    rows.push({ label: t('assets.detail.priceCurrency'), value: v.currency });
  }
  if (gain) rows.push({ label: t('assets.detail.gain'), value: mask(formatMoney(gain.amount, asset.currency, 'always')) });
  if (asset.buyDate) rows.push({ label: t('assets.detail.buyDate'), value: shortDate(asset.buyDate, lang) });
  if (asset.notes) rows.push({ label: t('assets.detail.notes'), value: asset.notes });

  const showSidePanels = Boolean(chart || (live && asset.valueOverride === undefined));
  const splitDesktop = desktop && showSidePanels;
  const showHeroBadges = (gain?.pct != null && !state.hideBalance) || v.stale;

  const heroCard = (
    <InkCard style={styles.hero}>
      <AssetIcon asset={asset} size={48} />
      <AppText variant="caption" tone="secondary">
        {t(`assets.type.${asset.type}`)}
        {asset.symbol && asset.type !== 'gold' ? ` · ${asset.symbol}` : ''}
      </AppText>
      {v.value === null || heroAmount === null ? (
        <AppText variant="h2" align="center">
          {t('assets.priceNone')}
        </AppText>
      ) : (
        <View style={styles.heroAmount}>
          <CurrencyText amount={heroAmount} currency={heroCurrency} kind="balance" variant="amountHero" hidden={state.hideBalance} />
          {showQuoteCompanion && (
            <AppText variant="caption" tone="secondary" numeric>
              {quoteCompanion}
            </AppText>
          )}
        </View>
      )}
      {showHeroBadges && (
        <View style={styles.heroBadges}>
          {gain?.pct != null && !state.hideBalance && <TrendBadge value={gain.pct} suffix={t('assets.detail.vsBuy')} />}
          {v.stale && <Badge label={t('assets.lastPrice')} icon={History} tone="warning" />}
        </View>
      )}
      <AppText variant="caption" tone="muted" align="center">
        {priceLabel(asset, v, t, lang, now)}
      </AppText>
    </InkCard>
  );

  const troubleCard = liveTrouble ? (
    <Card padding="md">
      <View style={styles.trouble}>
        <AppText variant="caption" tone="secondary">
          {v.stale ? t('assets.detail.staleNote') : t('assets.detail.noLiveNote')}
        </AppText>
        <Button label={t('assets.detail.setManual')} variant="secondary" size="md" fullWidth onPress={openEdit} />
      </View>
    </Card>
  ) : null;

  const chartCard = chart ? (
    <Card>
      <View style={styles.chart}>
        <AppText variant="h3">{t('assets.chart.title')}</AppText>
        <PriceChart symbol={chart} label={t('assets.chart.a11y', { symbol: chart })} />
        <AppText variant="caption" tone="muted">
          {asset.type === 'gold' ? `${t('assets.chart.goldUnit')} ${t('assets.chart.source')}` : t('assets.chart.source')}
        </AppText>
      </View>
    </Card>
  ) : null;

  const alertCard = live ? <PriceAlertCard key={`alert:${asset.priceKey ?? asset.id}`} asset={asset} /> : null;
  const fairCard = live ? <FairPriceCard key={`fair:${asset.priceKey ?? asset.id}`} asset={asset} /> : null;

  const infoCard =
    rows.length > 0 ? (
      <Card padding="md">
        {rows.map((r, i) => (
          <InfoRow key={r.label} label={r.label} value={r.value} divider={i < rows.length - 1} />
        ))}
      </Card>
    ) : null;

  return (
    <Screen
      maxWidth={splitDesktop ? DESKTOP_WIDE : undefined}
      onRefresh={() => {
        void reloadStore();
        void reload();
      }}
      refreshing={storeRefreshing || assetsRefreshing}
    >
      <ScreenHeader
        title={asset.name}
        right={
          <HeaderActions
            actions={[
              { key: 'edit', label: t('plan.common.edit'), icon: Pencil, onPress: openEdit },
              { key: 'delete', label: t('plan.common.delete'), icon: Trash2, danger: true, onPress: () => setConfirm(true) },
            ]}
          />
        }
      />
      {splitDesktop ? (
        <GridRow style={styles.top}>
          <GridCell span={5} order={0}>
            {heroCard}
            {troubleCard}
            {infoCard}
          </GridCell>
          <GridCell span={7} order={1}>
            {chartCard}
            {alertCard}
            {fairCard}
          </GridCell>
        </GridRow>
      ) : (
        <>
          {heroCard}
          {troubleCard}
          {chartCard}
          {alertCard}
          {fairCard}
          {infoCard}
        </>
      )}
      <Dialog
        visible={confirm}
        tone="danger"
        title={t('plan.common.deleteTitle', { name: asset.name })}
        message={t('assets.detail.deleteMessage')}
        confirmLabel={t('plan.common.delete')}
        onCancel={() => setConfirm(false)}
        onConfirm={() => {
          setConfirm(false);
          removeAsset(asset.id)
            .then(() => {
              show({ tone: 'success', title: t('plan.common.deleted') });
              goBack(router);
            })
            .catch(() => show({ tone: 'error', title: t('plan.common.deleteFailed') }));
        }}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  hero: { alignItems: 'center', gap: space.sm, borderRadius: radius.card, paddingVertical: space.xxl, paddingHorizontal: space.xl },
  heroAmount: { alignItems: 'center', gap: space.xxs },
  heroBadges: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'center', gap: space.sm },
  trouble: { gap: space.md },
  chart: { gap: space.md },
  top: { alignItems: 'flex-start' },
});
