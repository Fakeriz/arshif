import { useRouter, type Href } from 'expo-router';
import { BellRing, Inbox, Plus, Smartphone, Trash2, TriangleAlert } from 'lucide-react-native';
import { useCallback, useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { Screen } from '@/components/shell/Screen';
import { ScreenHeader } from '@/components/shell/ScreenHeader';
import { AppText, Badge, BottomSheet, Button, Card, Chip, Dialog, EmptyState, Group, Icon, ListCard, ListItem, MenuGroup, PressableScale, Skeleton, Toggle, useToast } from '@/components/ui';
import { getBank } from '@/constants/banks';
import { getShortcutStatus, type ShortcutTokenResponse } from '@/data/remote/shortcut';
import { RuleSheet } from '@/features/smartlog/RuleSheet';
import { categoryLabel, useT } from '@/i18n';
import { SMARTLOG_APPS, type SmartLogApp } from '@/lib/smartlog/apps';
import type { SmartLogRuleInput } from '@/lib/smartlog/rules';
import { QUOTAS } from '@/lib/quota';
import { useStore } from '@/state/AppStore';
import { useSmartLog } from '@/state/smartlog';
import { useTheme } from '@/theme/ThemeProvider';
import { iconBox, radius, space } from '@/theme/tokens';

/** Layar Automation (FR-SLOG-1): saklar Smart Log, izin Android, dan tautan aplikasi bank ke kartu. */
export default function AutomationScreen() {
  const t = useT();
  const router = useRouter();
  const { colors } = useTheme();
  const { show } = useToast();
  const { state, userId } = useStore();
  const slog = useSmartLog();
  const [permDialog, setPermDialog] = useState(false);
  const [linking, setLinking] = useState<SmartLogApp | null>(null);
  const [ruleOpen, setRuleOpen] = useState(false);
  const [ruleKey, setRuleKey] = useState(0);
  const [shortcut, setShortcut] = useState<ShortcutTokenResponse | null>(null);
  const rules = slog.rules ?? [];
  const accountName = new Map(state.accounts.map((a) => [a.id, a.name]));

  const loadShortcut = useCallback(async () => {
    if (!userId) return;
    try {
      const res = await getShortcutStatus();
      setShortcut(res);
    } catch {
      // Status Shortcut bersifat pelengkap di layar Automation; detail & retry ada di layar Back Tap.
    }
  }, [userId]);

  useEffect(() => {
    let active = true;
    if (!userId) return;
    getShortcutStatus()
      .then((res) => {
        if (active) setShortcut(res);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [userId]);

  const limit = QUOTAS[state.plan].automation;
  const used = state.usage.automation;
  const running = slog.supported && slog.enabled && slog.permission;

  const toggle = async (value: boolean) => {
    try {
      await slog.setEnabled(value);
      // FR-SLOG-1: aktif hanya bila izin diberikan DAN automation ON. Izin diminta saat menyalakan.
      if (value && slog.supported && !slog.permission) setPermDialog(true);
    } catch {
      show({ tone: 'error', title: t('slog.automation.toggleFailed') });
    }
  };

  const link = async (pkg: string, accountId: string | null) => {
    setLinking(null);
    try {
      await slog.setLink(pkg, accountId);
    } catch {
      show({ tone: 'error', title: t('slog.automation.linkFailed') });
    }
  };

  const statusText = !slog.enabled
    ? t('slog.automation.statusOff')
    : !slog.supported || slog.permission
      ? t('slog.automation.statusOn')
      : t('slog.automation.statusNoPermission');

  const backTapMenu = (
    <MenuGroup
      entries={[
        {
          key: 'backtap',
          icon: Smartphone,
          title: t('slog.backtap.entry'),
          subtitle:
            shortcut?.active && shortcut.token
              ? t('slog.backtap.entrySubActive', {
                  mode: shortcut.token.autoApply ? t('slog.backtap.modeAuto') : t('slog.backtap.modeReview'),
                  count: shortcut.token.useCount,
                })
              : t('slog.backtap.entrySub'),
          trailing: shortcut?.active ? <Badge label={t('slog.backtap.badgeActive')} tone="positive" /> : undefined,
          onPress: () => router.push('/otomasi/backtap' as Href),
        },
      ]}
    />
  );

  return (
    <Screen
      onRefresh={
        slog.status === 'ready'
          ? () => {
              void slog.reload();
              void loadShortcut();
            }
          : undefined
      }
    >
      <ScreenHeader title={t('slog.automation.title')} />
      {slog.status === 'error' ? (
        <EmptyState kind="error" title={t('slog.automation.loadErrorTitle')} message={t('slog.automation.loadErrorMessage')} actionLabel={t('common.retry')} onAction={() => void slog.reload()} />
      ) : slog.status !== 'ready' ? (
        <View style={styles.gap} accessibilityLabel={t('slog.automation.loading')} aria-busy>
          <Skeleton height={180} radius={radius.lg} />
          <Skeleton height={64} radius={radius.lg} />
          <Skeleton height={320} radius={radius.lg} />
        </View>
      ) : (
        <>
          {!slog.supported && backTapMenu}
          <Card>
            <View style={styles.headRow}>
              <View style={[styles.badgeIcon, { backgroundColor: running ? colors.accentSoft : colors.track }]}>
                <Icon icon={BellRing} color={running ? colors.accentText : colors.textSecondary} size={iconBox[48].icon} />
              </View>
              <View style={styles.flex}>
                <AppText variant="h3">{t('slog.automation.smartLog')}</AppText>
                <AppText variant="caption" tone={slog.enabled && slog.supported && !slog.permission ? 'warning' : 'secondary'}>
                  {statusText}
                </AppText>
              </View>
              <Toggle value={slog.enabled} onChange={(v) => void toggle(v)} accessibilityLabel={t('slog.automation.smartLog')} />
            </View>
            <AppText variant="body" tone="secondary" style={styles.block}>
              {t('slog.automation.smartLogSub')}
            </AppText>
            <AppText variant="caption" tone="secondary" style={styles.blockSm}>
              {t('slog.automation.rule')}
            </AppText>
            <AppText variant="caption" tone="muted" style={styles.blockSm}>
              {t('slog.automation.privacy')}
            </AppText>
            {slog.enabled && slog.supported && !slog.permission && (
              <View style={styles.block}>
                <Button label={t('slog.automation.grant')} variant="primary" size="md" fullWidth onPress={() => setPermDialog(true)} />
              </View>
            )}
            {!slog.supported && (
              <View style={[styles.note, { borderColor: colors.border }]}>
                <AppText variant="bodyStrong">{t('slog.automation.unsupportedTitle')}</AppText>
                <AppText variant="caption" tone="secondary">
                  {t('slog.automation.unsupportedMessage')}
                </AppText>
              </View>
            )}
            <AppText variant="caption" tone="muted" numeric style={styles.blockSm}>
              {limit === null ? t('slog.automation.quotaUnlimited') : t('slog.automation.quota', { used, limit })}
            </AppText>
          </Card>

          {slog.held > 0 && (
            <Card>
              <View style={styles.headRow}>
                <Icon icon={TriangleAlert} color={colors.warning} />
                <AppText variant="bodyStrong" style={styles.flex}>
                  {t('slog.automation.heldTitle')}
                </AppText>
              </View>
              <AppText variant="caption" tone="secondary" numeric style={styles.blockSm}>
                {t('slog.automation.heldMessage', { count: slog.held })}
              </AppText>
              <View style={styles.blockSm}>
                <Button label={t('slog.automation.seePremium')} variant="secondary" size="md" onPress={() => router.push('/premium')} />
              </View>
            </Card>
          )}

          {/* Ikon polos: pintu ke layar Tinjau (menu navigasi). */}
          <MenuGroup
            entries={[
              {
                key: 'review',
                icon: Inbox,
                title: t('slog.automation.reviewEntry'),
                subtitle: slog.review.length ? t('slog.automation.reviewCount', { count: slog.review.length }) : t('slog.automation.reviewNone'),
                trailing: slog.review.length ? String(slog.review.length) : undefined,
                onPress: () => router.push('/otomasi/tinjau'),
              },
            ]}
          />

          {slog.supported && backTapMenu}

          {/* Tanpa ikon: tiap baris = pengaturan tautan satu aplikasi bank. */}
          <Group label={t('slog.automation.linksTitle')}>
            <AppText variant="caption" tone="secondary" style={styles.gapSm}>
              {t('slog.automation.linksSub')}
            </AppText>
            {state.accounts.length === 0 ? (
              <EmptyState compact title={t('slog.automation.noAccounts')} actionLabel={t('settings.title')} onAction={() => router.push('/pengaturan')} />
            ) : (
              <ListCard>
                {SMARTLOG_APPS.map((app, i) => {
                  const linked = slog.links.find((l) => l.pkg === app.pkg);
                  const account = linked ? state.accounts.find((a) => a.id === linked.accountId) : undefined;
                  return (
                    <ListItem
                      key={app.pkg}
                      title={app.app}
                      subtitle={getBank(app.bank).name !== app.app ? getBank(app.bank).name : undefined}
                      trailing={account ? account.name : undefined}
                      trailingCaption={account ? undefined : t('slog.automation.notLinked')}
                      chevron
                      divider={i < SMARTLOG_APPS.length - 1}
                      onPress={() => setLinking(app)}
                      accessibilityLabel={`${app.app}, ${account ? account.name : t('slog.automation.notLinked')}`}
                    />
                  );
                })}
              </ListCard>
            )}
          </Group>

          {slog.saveRule && (
            <Group label={t('slog.rules.title')}>
              <AppText variant="caption" tone="secondary" style={styles.gapSm}>
                {t('slog.rules.sub')}
              </AppText>
              {rules.length > 0 && (
                <ListCard>
                  {rules.map((r, i) => (
                    <ListItem
                      key={r.id}
                      title={r.pattern}
                      subtitle={
                        r.action === 'transfer'
                          ? t('slog.rules.transferTo', { account: accountName.get(r.toAccountId ?? '') ?? t('tx.detail.deleteAccountFallback') })
                          : t('slog.rules.categorizeAs', { category: categoryLabel(t, r.categoryKey) })
                      }
                      trailing={
                        <PressableScale
                          accessibilityRole="button"
                          accessibilityLabel={t('slog.rules.delete', { pattern: r.pattern })}
                          focusRadius={radius.full}
                          onPress={() =>
                            void slog.removeRule?.(r.id).catch(() => {
                              show({ tone: 'error', title: t('slog.rules.deleteFailed') });
                            })
                          }
                          style={styles.removeRule}
                        >
                          <Icon icon={Trash2} color={colors.textMuted} size={18} />
                        </PressableScale>
                      }
                      divider={i < rules.length - 1}
                    />
                  ))}
                </ListCard>
              )}
              <Button
                label={t('slog.rules.add')}
                icon={Plus}
                variant="secondary"
                size="md"
                onPress={() => {
                  setRuleKey((k) => k + 1);
                  setRuleOpen(true);
                }}
              />
            </Group>
          )}
        </>
      )}

      <BottomSheet
        visible={!!linking}
        onClose={() => setLinking(null)}
        title={linking ? t('slog.automation.linkSheetTitle', { app: linking.app }) : ''}
        subtitle={linking ? t('slog.automation.linkSheetSub', { app: linking.app }) : undefined}
      >
        {linking && (
          <View style={styles.gap}>
            <View style={styles.chips} accessibilityRole="radiogroup">
              {state.accounts.map((a) => (
                <Chip
                  key={a.id}
                  label={`${a.name} · ${a.currency}`}
                  selected={slog.links.some((l) => l.pkg === linking.pkg && l.accountId === a.id)}
                  onPress={() => void link(linking.pkg, a.id)}
                />
              ))}
            </View>
            {slog.links.some((l) => l.pkg === linking.pkg) && (
              <Button label={t('slog.automation.unlink')} variant="secondary" size="md" fullWidth onPress={() => void link(linking.pkg, null)} />
            )}
          </View>
        )}
      </BottomSheet>

      {slog.saveRule && (
        <RuleSheet
          key={ruleKey}
          visible={ruleOpen}
          onClose={() => setRuleOpen(false)}
          accounts={state.accounts}
          onSave={async (input: SmartLogRuleInput) => {
            try {
              await slog.saveRule?.(input);
              show({ tone: 'success', title: t('slog.rules.saved') });
            } catch (e) {
              show({ tone: 'error', title: t('slog.rules.saveFailed') });
              throw e;
            }
          }}
        />
      )}

      <Dialog
        visible={permDialog}
        tone="info"
        title={t('slog.automation.permTitle')}
        message={t('slog.automation.permMessage')}
        confirmLabel={t('slog.automation.permOpen')}
        cancelLabel={t('slog.automation.permLater')}
        onConfirm={() => {
          setPermDialog(false);
          slog.openPermission();
        }}
        onCancel={() => setPermDialog(false)}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  gap: { gap: space.md },
  gapSm: { gap: space.xxs, paddingHorizontal: space.xs },
  headRow: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  badgeIcon: { width: 48, height: 48, borderRadius: radius.full, alignItems: 'center', justifyContent: 'center' },
  flex: { flex: 1, minWidth: 0 },
  block: { marginTop: space.lg },
  blockSm: { marginTop: space.sm },
  note: { marginTop: space.lg, padding: space.md, borderRadius: radius.md, borderWidth: StyleSheet.hairlineWidth, gap: space.xxs },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  removeRule: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
});
