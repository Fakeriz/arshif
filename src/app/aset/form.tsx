import { useLocalSearchParams, useRouter } from 'expo-router';
import { KeyboardAvoidingView, Platform, StyleSheet, View } from 'react-native';

import { goBack } from '@/components/shell/goBack';
import { usePaywall } from '@/components/shell/Paywall';
import { Screen } from '@/components/shell/Screen';
import { ScreenHeader } from '@/components/shell/ScreenHeader';
import { EmptyState, Skeleton } from '@/components/ui';
import { AssetForm } from '@/features/assets/AssetForm';
import { useT } from '@/i18n';
import { useAssets } from '@/state/assets';
import { useLimits } from '@/state/limits';
import { radius, space } from '@/theme/tokens';

export default function AssetFormScreen() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const router = useRouter();
  const t = useT();
  const paywall = usePaywall();
  const limits = useLimits();
  const { assets, status, reload } = useAssets();
  const existing = id ? assets.find((a) => a.id === id) : undefined;
  const loading = !existing && (status === 'idle' || status === 'loading');
  const failed = !existing && status === 'error';

  return (
    <KeyboardAvoidingView style={styles.fill} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Screen>
        <ScreenHeader
          title={id ? t('assets.form.editTitle') : t('assets.form.createTitle')}
          subtitle={existing ? existing.name : undefined}
        />
        {loading ? (
          <View style={styles.skeleton} accessibilityLabel={t('assets.loading')} aria-busy>
            <Skeleton height={200} radius={radius.lg} />
            <Skeleton height={240} radius={radius.lg} />
            <Skeleton height={48} radius={radius.full} />
          </View>
        ) : failed ? (
          <EmptyState
            kind="error"
            title={t('assets.loadErrorTitle')}
            message={t('assets.loadErrorMessage')}
            actionLabel={t('common.retry')}
            onAction={() => void reload()}
          />
        ) : id && !existing ? (
          <EmptyState
            title={t('plan.common.notFound')}
            message={t('plan.common.notFoundMessage')}
            actionLabel={t('plan.common.back')}
            onAction={() => goBack(router)}
          />
        ) : !id && limits.assets ? (
          <EmptyState
            kind="limit"
            title={t('assets.form.createTitle')}
            message={t('assets.limitReason')}
            actionLabel={t('shell.paywall.cta')}
            onAction={() => paywall(t('assets.limitReason'))}
          />
        ) : (
          <AssetForm key={existing?.id ?? 'new'} asset={existing} onDone={() => goBack(router)} />
        )}
      </Screen>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  skeleton: { gap: space.lg },
});
