import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

import { AppText, Badge, Card, CategoryIcon, CurrencyText, GoalRing, ProgressBar } from '@/components/ui';
import { allCategories, type Bucket } from '@/constants/categories';
import { categoryLabel, useT } from '@/i18n';
import type { Pace } from '@/lib/budget';
import { formatCompact } from '@/lib/money';
import { space } from '@/theme/tokens';

const PACE_TONE: Record<Pace, 'positive' | 'warning' | 'negative'> = { sesuai: 'positive', agak_cepat: 'warning', terlalu_cepat: 'negative' };

export type BucketSectionProps = {
  bucket: Bucket;
  style?: StyleProp<ViewStyle>;
  label: string;
  percent: number;
  color: string;
  spent: number;
  limit: number;
  pace: Pace;
  currency: string;
  categoryLimits: Record<string, number>;
  categorySpent: (key: string) => number;
};

export function BucketSection({ style, bucket, label, percent, color, spent, limit, pace, currency, categoryLimits, categorySpent }: BucketSectionProps) {
  const t = useT();
  // Termasuk kategori buatan (juga yang dihapus) supaya baris cocok dengan total bucket.
  const rows = allCategories().filter((c) => c.bucket === bucket && (categoryLimits[c.key] !== undefined || categorySpent(c.key) > 0)).sort((a, b) => categorySpent(b.key) - categorySpent(a.key));
  const saving = bucket === 'savings';
  const over = !saving && spent > limit;
  return (
    <Card style={style}>
      <View style={styles.head}>
        <View style={[styles.dot, { backgroundColor: color }]} />
        <View style={styles.titles}>
          <AppText variant="h3">{label}</AppText>
          <AppText variant="caption" tone="muted" numeric>{t(saving ? 'budget.bucket.ofIncomeTarget' : 'budget.bucket.ofIncome', { pct: percent })}</AppText>
        </View>
        {saving ? (
          <GoalRing value={limit > 0 ? spent / limit : 0} label={label} size={52} thickness={5} />
        ) : (
          <Badge label={t(`domain.pace.${pace}`)} tone={PACE_TONE[pace]} />
        )}
      </View>
      <View style={styles.total}>
        <CurrencyText amount={spent} currency={currency} kind={over ? 'over' : 'balance'} variant="h2" />
        <AppText variant="caption" tone="muted" numeric>{t(saving ? 'budget.bucket.target' : 'budget.bucket.of', { amount: formatCompact(limit, currency) })}</AppText>
      </View>
      {!saving && <ProgressBar value={limit > 0 ? spent / limit : 0} accessibilityLabel={t('budget.bucket.used', { label })} />}
      <View style={styles.rows}>
        {rows.map((c) => {
          const s = categorySpent(c.key);
          const l = categoryLimits[c.key];
          return (
            <View key={c.key} style={styles.row}>
              <View style={styles.rowTop}>
                <CategoryIcon category={c.key} size={32} />
                <AppText variant="bodyStrong" style={styles.rowName} numberOfLines={1}>
                  {categoryLabel(t, c.key)}
                </AppText>
                <CurrencyText amount={s} currency={currency} kind={l !== undefined && s > l ? 'over' : 'balance'} variant="caption" />
                {l !== undefined && <AppText variant="caption" tone="muted" numeric>{`/ ${formatCompact(l, currency)}`}</AppText>}
              </View>
              {l !== undefined && <ProgressBar value={s / l} accessibilityLabel={t('budget.bucket.categoryPct', { label: categoryLabel(t, c.key), pct: Math.round((s / l) * 100) })} />}
            </View>
          );
        })}
        {rows.length === 0 && (
          <AppText variant="caption" tone="muted">
            {t('budget.bucket.empty')}
          </AppText>
        )}
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  dot: { width: 12, height: 12, borderRadius: 6 },
  titles: { flex: 1, minWidth: 0, gap: space.xxs },
  total: { flexDirection: 'row', alignItems: 'baseline', flexWrap: 'wrap', gap: space.sm, marginTop: space.lg, marginBottom: space.sm },
  rows: { gap: space.lg, marginTop: space.xl },
  row: { gap: space.sm },
  rowTop: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  rowName: { flex: 1, minWidth: 0 },
});
