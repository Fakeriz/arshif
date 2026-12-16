import { Check, Copy, ExternalLink, RefreshCw, Share2, Smartphone, Trash2, Zap } from 'lucide-react-native';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Linking, Platform, Share, StyleSheet, View } from 'react-native';

import { Screen } from '@/components/shell/Screen';
import { ScreenHeader } from '@/components/shell/ScreenHeader';
import {
  AppText,
  Badge,
  BottomSheet,
  Button,
  Card,
  Chip,
  Dialog,
  EmptyState,
  Group,
  Icon,
  Input,
  ListCard,
  ListItem,
  Skeleton,
  Tabs,
  useToast,
} from '@/components/ui';
import { APP_ORIGIN, IOS_SHORTCUT_URL } from '@/config/public';
import {
  SHORTCUT_CAPTURE_TEXT_URL,
  createShortcutToken,
  getShortcutStatus,
  revokeShortcutToken,
  rotateShortcutToken,
  sendShortcutTest,
  updateShortcutConfig,
  type ShortcutConfigPatch,
  type ShortcutTokenResponse,
} from '@/data/remote/shortcut';
import { localTimezone } from '@/features/capture/clock';
import { useI18n, type MsgKey } from '@/i18n';
import { isoDateTimeLabel } from '@/lib/dates';
import { useStore } from '@/state/AppStore';
import { useSmartLogOptional } from '@/state/smartlog';
import { useTheme } from '@/theme/ThemeProvider';
import { fonts, iconBox, radius, space } from '@/theme/tokens';

type LoadState = 'loading' | 'ready' | 'error';
type GuideTab = 'screenshot' | 'text' | 'deeplink';

const HEADER_NAME = 'X-Arshif-Token';
const TEXT_PAYLOAD_TEMPLATE = '{"text":"..."}';
const NATIVE_SCHEME = 'arshif://';

const SCREENSHOT_STEP_KEYS: readonly MsgKey[] = [
  'slog.backtap.stepsScreenshot1',
  'slog.backtap.stepsScreenshot2',
  'slog.backtap.stepsScreenshot3',
  'slog.backtap.stepsScreenshot4',
];

const TEXT_STEP_KEYS: readonly MsgKey[] = [
  'slog.backtap.stepsText1',
  'slog.backtap.stepsText2',
  'slog.backtap.stepsText3',
];

const DEEP_LINKS: readonly { key: string; labelKey: MsgKey; path: string }[] = [
  { key: 'scan', labelKey: 'slog.backtap.deepLinkScan', path: 'scan?source=camera' },
  { key: 'voice', labelKey: 'slog.backtap.deepLinkVoice', path: 'voice?autostart=1' },
  { key: 'manual', labelKey: 'slog.backtap.deepLinkManual', path: 'tambah' },
];

/** Layar pengaturan & panduan Shortcut Back Tap (Apple Shortcuts / iOS / Web). */
export default function BackTapScreen() {
  const { t, lang } = useI18n();
  const { colors } = useTheme();
  const { show } = useToast();
  const { state, reload: reloadStore, refreshUsage } = useStore();
  const slog = useSmartLogOptional();

  const [loadState, setLoadState] = useState<LoadState>('loading');
  const [data, setData] = useState<ShortcutTokenResponse | null>(null);
  const [busy, setBusy] = useState<'activate' | 'rotate' | 'revoke' | 'config' | null>(null);
  const [freshSecret, setFreshSecret] = useState<string | null>(null);
  const [accountSheetOpen, setAccountSheetOpen] = useState(false);
  const [rotateOpen, setRotateOpen] = useState(false);
  const [revokeOpen, setRevokeOpen] = useState(false);
  const [guideTab, setGuideTab] = useState<GuideTab>('screenshot');
  const [testToken, setTestToken] = useState('');
  const [testText, setTestText] = useState('');
  const [testing, setTesting] = useState<'ping' | 'send' | null>(null);

  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const load = useCallback(async (silent = false) => {
    if (!silent) setLoadState('loading');
    try {
      const res = await getShortcutStatus();
      if (!alive.current) return;
      setData(res);
      setLoadState('ready');
    } catch {
      if (!alive.current) return;
      if (!silent) setLoadState('error');
    }
  }, []);

  useEffect(() => {
    void load(false);
  }, [load]);

  const token = data?.active ? data.token : null;
  const active = !!token;
  const selectedAccount = token?.defaultAccountId
    ? state.accounts.find((a) => a.id === token.defaultAccountId) ?? null
    : null;
  const webOrigin = APP_ORIGIN.replace(/\/+$/, '');

  const copyOrShare = async (value: string, toastTitle: string) => {
    if (Platform.OS === 'web') {
      await navigator.clipboard
        ?.writeText(value)
        .then(
          () => show({ tone: 'success', title: toastTitle }),
          () => undefined,
        );
      return;
    }
    await Share.share({ message: value }).catch(() => undefined);
  };

  const handleActivate = async () => {
    if (busy) return;
    setBusy('activate');
    try {
      const res = await createShortcutToken({ timezone: localTimezone() });
      if (!alive.current) return;
      setData(res);
      if (res.secret) {
        setFreshSecret(res.secret);
        setTestToken(res.secret);
      }
    } catch {
      if (alive.current) show({ tone: 'error', title: t('slog.backtap.actionFailed') });
    } finally {
      if (alive.current) setBusy(null);
    }
  };

  const handleRotate = async () => {
    if (busy) return;
    setBusy('rotate');
    try {
      const res = await rotateShortcutToken();
      if (!alive.current) return;
      setRotateOpen(false);
      setData(res);
      if (res.secret) {
        setFreshSecret(res.secret);
        setTestToken(res.secret);
      }
    } catch {
      if (alive.current) {
        setRotateOpen(false);
        show({ tone: 'error', title: t('slog.backtap.actionFailed') });
      }
    } finally {
      if (alive.current) setBusy(null);
    }
  };

  const handleRevoke = async () => {
    if (busy) return;
    setBusy('revoke');
    try {
      const res = await revokeShortcutToken();
      if (!alive.current) return;
      setRevokeOpen(false);
      setData(res);
      setFreshSecret(null);
      setTestToken('');
      show({ tone: 'success', title: t('slog.backtap.revoked') });
    } catch {
      if (alive.current) {
        setRevokeOpen(false);
        show({ tone: 'error', title: t('slog.backtap.actionFailed') });
      }
    } finally {
      if (alive.current) setBusy(null);
    }
  };

  const handleUpdateConfig = async (patch: ShortcutConfigPatch) => {
    if (busy || !token) return;
    setBusy('config');
    try {
      const res = await updateShortcutConfig(patch);
      if (!alive.current) return;
      setData(res);
      show({ tone: 'success', title: t('slog.backtap.saved') });
    } catch {
      if (alive.current) show({ tone: 'error', title: t('slog.backtap.saveFailed') });
    } finally {
      if (alive.current) setBusy(null);
    }
  };

  const handleSelectAccount = async (accountId: string | null) => {
    setAccountSheetOpen(false);
    if (!token || token.defaultAccountId === accountId) return;
    await handleUpdateConfig({ defaultAccountId: accountId });
  };

  const handleTestPing = async () => {
    const secret = testToken.trim();
    if (!secret) {
      show({ tone: 'warning', title: t('slog.backtap.testNeedToken') });
      return;
    }
    if (testing) return;
    setTesting('ping');
    try {
      const res = await sendShortcutTest(secret, { ping: true });
      if (!alive.current) return;
      if (res.ok) show({ tone: 'success', title: t('slog.backtap.pingOk') });
      else show({ tone: 'error', title: t('slog.backtap.pingFailed') });
    } finally {
      if (alive.current) setTesting(null);
    }
  };

  const handleTestSend = async () => {
    const secret = testToken.trim();
    const text = testText.trim();
    if (!secret) {
      show({ tone: 'warning', title: t('slog.backtap.testNeedToken') });
      return;
    }
    if (!text || testing) return;
    setTesting('send');
    try {
      const res = await sendShortcutTest(secret, { text, timezone: localTimezone() });
      if (!alive.current) return;
      if (res.ok) {
        show({ tone: 'success', title: t('slog.backtap.testSuccess', { message: res.data.message }) });
        setTestText('');
        refreshUsage();
        void load(true);
        void slog?.reload();
        void reloadStore();
      } else {
        show({ tone: 'error', title: t('slog.backtap.testFailed', { message: res.message || res.error }) });
      }
    } finally {
      if (alive.current) setTesting(null);
    }
  };

  return (
    <Screen onRefresh={loadState === 'ready' ? () => void load(true) : undefined}>
      <ScreenHeader title={t('slog.backtap.title')} />

      {loadState === 'error' ? (
        <EmptyState
          kind="error"
          title={t('slog.backtap.loadErrorTitle')}
          message={t('slog.backtap.loadErrorMessage')}
          actionLabel={t('common.retry')}
          onAction={() => void load(false)}
        />
      ) : loadState !== 'ready' ? (
        <View style={styles.gap} accessibilityLabel={t('slog.backtap.loading')} aria-busy>
          <Skeleton height={200} radius={radius.lg} />
          <Skeleton height={160} radius={radius.lg} />
          <Skeleton height={240} radius={radius.lg} />
        </View>
      ) : (
        <>
          <Card>
            <View style={styles.headRow}>
              <View style={[styles.badgeIcon, { backgroundColor: active ? colors.accentSoft : colors.track }]}>
                <Icon icon={Smartphone} color={active ? colors.accentText : colors.textSecondary} size={iconBox[48].icon} />
              </View>
              <View style={styles.headText}>
                <AppText variant="h3">{t('slog.backtap.heroTitle')}</AppText>
                <Badge
                  label={active ? t('slog.backtap.badgeActive') : t('slog.backtap.badgeInactive')}
                  tone={active ? 'positive' : 'neutral'}
                />
              </View>
            </View>

            <AppText variant="body" tone="secondary" style={styles.block}>
              {t('slog.backtap.heroSub')}
            </AppText>

            {active && token ? (
              <>
                <View style={[styles.statusBox, { backgroundColor: colors.surfaceAlt, borderColor: colors.border }]}>
                  <AppText variant="bodyStrong" numeric>
                    {t('slog.backtap.statusActive', { prefix: token.tokenPrefix })}
                  </AppText>
                  <AppText variant="caption" tone="secondary" numeric>
                    {token.lastUsedAt
                      ? t('slog.backtap.lastUsed', { date: isoDateTimeLabel(token.lastUsedAt, lang) })
                      : t('slog.backtap.neverUsed')}
                  </AppText>
                  <AppText variant="caption" tone="muted" numeric>
                    {t('slog.backtap.captureCount', { count: token.useCount })}
                  </AppText>
                </View>

                <View style={styles.actionRow}>
                  <Button
                    label={t('slog.backtap.rotate')}
                    icon={RefreshCw}
                    variant="secondary"
                    size="md"
                    loading={busy === 'rotate'}
                    disabled={!!busy}
                    onPress={() => setRotateOpen(true)}
                  />
                  <Button
                    label={t('slog.backtap.revoke')}
                    icon={Trash2}
                    variant="danger"
                    size="md"
                    loading={busy === 'revoke'}
                    disabled={!!busy}
                    onPress={() => setRevokeOpen(true)}
                  />
                </View>
              </>
            ) : (
              <>
                <AppText variant="caption" tone="muted" style={styles.blockSm}>
                  {t('slog.backtap.statusInactive')}
                </AppText>
                <View style={styles.block}>
                  <Button
                    label={t('slog.backtap.activate')}
                    icon={Zap}
                    variant="primary"
                    size="lg"
                    fullWidth
                    loading={busy === 'activate'}
                    disabled={!!busy}
                    onPress={() => void handleActivate()}
                  />
                </View>
              </>
            )}
          </Card>

          {active && token && (
            <Group label={t('slog.backtap.configTitle')}>
              <ListCard>
                <ListItem
                  title={t('slog.backtap.defaultAccount')}
                  subtitle={t('slog.backtap.defaultAccountSub')}
                  subtitleLines={2}
                  trailing={selectedAccount ? selectedAccount.name : undefined}
                  trailingCaption={selectedAccount ? selectedAccount.currency : t('slog.backtap.defaultAccountNone')}
                  chevron
                  onPress={() => setAccountSheetOpen(true)}
                  accessibilityLabel={`${t('slog.backtap.defaultAccount')}, ${selectedAccount ? selectedAccount.name : t('slog.backtap.defaultAccountNone')}`}
                />
              </ListCard>

              <AppText variant="caption" tone="muted" style={styles.subLabel}>
                {t('slog.backtap.modeLabel')}
              </AppText>
              <ListCard>
                <ListItem
                  title={t('slog.backtap.modeAuto')}
                  subtitle={t('slog.backtap.modeAutoSub')}
                  subtitleLines={2}
                  selected={token.autoApply}
                  trailing={token.autoApply ? <Icon icon={Check} color={colors.accentText} /> : undefined}
                  divider
                  onPress={() => {
                    if (!token.autoApply) void handleUpdateConfig({ autoApply: true });
                  }}
                />
                <ListItem
                  title={t('slog.backtap.modeReview')}
                  subtitle={t('slog.backtap.modeReviewSub')}
                  subtitleLines={2}
                  selected={!token.autoApply}
                  trailing={!token.autoApply ? <Icon icon={Check} color={colors.accentText} /> : undefined}
                  onPress={() => {
                    if (token.autoApply) void handleUpdateConfig({ autoApply: false });
                  }}
                />
              </ListCard>
            </Group>
          )}

          <Group label={t('slog.backtap.setupTitle')}>
            <AppText variant="caption" tone="secondary" style={styles.subLabel}>
              {t('slog.backtap.setupSub')}
            </AppText>
            <Card>
              <Tabs
                items={[
                  { key: 'screenshot', label: t('slog.backtap.tabScreenshot') },
                  { key: 'text', label: t('slog.backtap.tabText') },
                  { key: 'deeplink', label: t('slog.backtap.tabDeepLink') },
                ]}
                value={guideTab}
                onChange={setGuideTab}
                accessibilityLabel={t('slog.backtap.setupTitle')}
              />

              <View style={styles.guideBody}>
                {guideTab === 'screenshot' ? (
                  <>
                    {IOS_SHORTCUT_URL ? (
                      <Button
                        label={t('slog.backtap.installShortcut')}
                        icon={ExternalLink}
                        variant="primary"
                        size="md"
                        fullWidth
                        onPress={() => void Linking.openURL(IOS_SHORTCUT_URL)}
                      />
                    ) : null}
                    <CopyBox
                      label={t('slog.backtap.endpointLabel')}
                      value={SHORTCUT_CAPTURE_TEXT_URL}
                      actionLabel={t('slog.backtap.copyUrl')}
                      onCopy={() => void copyOrShare(SHORTCUT_CAPTURE_TEXT_URL, t('slog.backtap.copied'))}
                    />
                    <CopyBox
                      label={t('slog.backtap.headerLabel')}
                      value={HEADER_NAME}
                      actionLabel={t('slog.backtap.copyHeader')}
                      onCopy={() => void copyOrShare(HEADER_NAME, t('slog.backtap.copied'))}
                    />
                    <View style={styles.steps}>
                      {SCREENSHOT_STEP_KEYS.map((key) => (
                        <AppText key={key} variant="caption" tone="secondary">
                          {t(key)}
                        </AppText>
                      ))}
                    </View>
                  </>
                ) : guideTab === 'text' ? (
                  <>
                    <CopyBox
                      label={t('slog.backtap.endpointLabel')}
                      value={SHORTCUT_CAPTURE_TEXT_URL}
                      actionLabel={t('slog.backtap.copyUrl')}
                      onCopy={() => void copyOrShare(SHORTCUT_CAPTURE_TEXT_URL, t('slog.backtap.copied'))}
                    />
                    <CopyBox
                      label={t('slog.backtap.headerLabel')}
                      value={HEADER_NAME}
                      actionLabel={t('slog.backtap.copyHeader')}
                      onCopy={() => void copyOrShare(HEADER_NAME, t('slog.backtap.copied'))}
                    />
                    <CopyBox
                      label={t('slog.backtap.copyPayload')}
                      value={TEXT_PAYLOAD_TEMPLATE}
                      actionLabel={t('slog.backtap.copyPayload')}
                      onCopy={() => void copyOrShare(TEXT_PAYLOAD_TEMPLATE, t('slog.backtap.copied'))}
                    />
                    <View style={styles.steps}>
                      {TEXT_STEP_KEYS.map((key) => (
                        <AppText key={key} variant="caption" tone="secondary">
                          {t(key)}
                        </AppText>
                      ))}
                    </View>
                  </>
                ) : (
                  <>
                    <AppText variant="caption" tone="secondary">
                      {t('slog.backtap.deepLinkSub')}
                    </AppText>
                    {DEEP_LINKS.map((item) => {
                      const nativeUrl = `${NATIVE_SCHEME}${item.path}`;
                      const webUrl = `${webOrigin}/${item.path}`;
                      return (
                        <View
                          key={item.key}
                          style={[styles.deepLinkCard, { backgroundColor: colors.surfaceAlt, borderColor: colors.border }]}
                        >
                          <AppText variant="bodyStrong">{t(item.labelKey)}</AppText>
                          <CopyBox
                            label={t('slog.backtap.deepLinkNativePrefix')}
                            value={nativeUrl}
                            actionLabel={t('slog.backtap.copyUrl')}
                            compact
                            onCopy={() => void copyOrShare(nativeUrl, t('slog.backtap.copied'))}
                          />
                          <CopyBox
                            label={t('slog.backtap.deepLinkWebPrefix')}
                            value={webUrl}
                            actionLabel={t('slog.backtap.copyUrl')}
                            compact
                            onCopy={() => void copyOrShare(webUrl, t('slog.backtap.copied'))}
                          />
                        </View>
                      );
                    })}
                  </>
                )}
              </View>
            </Card>
          </Group>

          {active && token && (
            <Group label={t('slog.backtap.testSectionTitle')}>
              <Card>
                <View style={styles.testBody}>
                  <AppText variant="caption" tone="secondary">
                    {t('slog.backtap.testSectionSub')}
                  </AppText>
                  <Input
                    label={t('slog.backtap.testTokenLabel')}
                    placeholder={t('slog.backtap.testTokenPlaceholder')}
                    value={testToken}
                    onChangeText={setTestToken}
                    autoCapitalize="none"
                    autoCorrect={false}
                    secureTextEntry
                    hint={!testToken.trim() ? t('slog.backtap.testNeedToken') : undefined}
                  />
                  <Input
                    label={t('slog.backtap.testInputLabel')}
                    placeholder={t('slog.backtap.testInputPlaceholder')}
                    value={testText}
                    onChangeText={setTestText}
                  />
                  <View style={styles.actionRowNoMargin}>
                    <Button
                      label={t('slog.backtap.testPing')}
                      variant="secondary"
                      size="md"
                      loading={testing === 'ping'}
                      disabled={!!testing || !testToken.trim()}
                      onPress={() => void handleTestPing()}
                    />
                    <Button
                      label={t('slog.backtap.testSend')}
                      variant="primary"
                      size="md"
                      loading={testing === 'send'}
                      disabled={!!testing || !testToken.trim() || !testText.trim()}
                      onPress={() => void handleTestSend()}
                    />
                  </View>
                </View>
              </Card>
            </Group>
          )}

          <AppText variant="caption" tone="muted" style={styles.privacy}>
            {t('slog.backtap.privacyNote')}
          </AppText>
        </>
      )}

      <BottomSheet
        scrollable
        visible={!!freshSecret}
        onClose={() => setFreshSecret(null)}
        title={t('slog.backtap.tokenSheetTitle')}
        subtitle={t('slog.backtap.tokenSheetSub')}
      >
        {freshSecret && (
          <View style={styles.sheetBody}>
            <AppText variant="body" tone="secondary">
              {t('slog.backtap.tokenWarn')}
            </AppText>
            <Card padding="md">
              <AppText variant="bodyStrong" selectable style={styles.mono}>
                {freshSecret}
              </AppText>
            </Card>
            <Button
              label={Platform.OS === 'web' ? t('slog.backtap.copyToken') : t('slog.backtap.shareToken')}
              icon={Platform.OS === 'web' ? Copy : Share2}
              variant="secondary"
              fullWidth
              onPress={() => void copyOrShare(freshSecret, t('slog.backtap.tokenCopied'))}
            />
            <Button
              label={t('slog.backtap.done')}
              variant="primary"
              fullWidth
              onPress={() => setFreshSecret(null)}
            />
          </View>
        )}
      </BottomSheet>

      <BottomSheet
        scrollable
        visible={accountSheetOpen}
        onClose={() => setAccountSheetOpen(false)}
        title={t('slog.backtap.defaultAccountSheetTitle')}
        subtitle={t('slog.backtap.defaultAccountSheetSub')}
      >
        <View style={styles.chips} accessibilityRole="radiogroup">
          <Chip
            label={t('slog.backtap.defaultAccountNone')}
            selected={!token?.defaultAccountId}
            onPress={() => void handleSelectAccount(null)}
          />
          {state.accounts.map((a) => (
            <Chip
              key={a.id}
              label={`${a.name} · ${a.currency}`}
              selected={token?.defaultAccountId === a.id}
              onPress={() => void handleSelectAccount(a.id)}
            />
          ))}
        </View>
      </BottomSheet>

      <Dialog
        visible={rotateOpen}
        tone="danger"
        title={t('slog.backtap.rotateTitle')}
        message={t('slog.backtap.rotateMessage')}
        confirmLabel={t('slog.backtap.rotateConfirm')}
        loading={busy === 'rotate'}
        onConfirm={() => void handleRotate()}
        onCancel={() => setRotateOpen(false)}
      />

      <Dialog
        visible={revokeOpen}
        tone="danger"
        title={t('slog.backtap.revokeTitle')}
        message={t('slog.backtap.revokeMessage')}
        confirmLabel={t('slog.backtap.revokeConfirm')}
        loading={busy === 'revoke'}
        onConfirm={() => void handleRevoke()}
        onCancel={() => setRevokeOpen(false)}
      />
    </Screen>
  );
}

function CopyBox({
  label,
  value,
  actionLabel,
  compact,
  onCopy,
}: {
  label: string;
  value: string;
  actionLabel: string;
  compact?: boolean;
  onCopy: () => void;
}) {
  const { colors } = useTheme();
  return (
    <View style={styles.copyWrap}>
      <AppText variant="caption" tone="muted">
        {label}
      </AppText>
      <View
        style={[
          styles.copyRow,
          {
            backgroundColor: compact ? colors.surface : colors.surfaceAlt,
            borderColor: colors.border,
          },
        ]}
      >
        <AppText variant="caption" selectable style={styles.copyValue}>
          {value}
        </AppText>
        <Button
          label={actionLabel}
          icon={Platform.OS === 'web' ? Copy : Share2}
          variant="secondary"
          size="sm"
          accessibilityHint={value}
          onPress={onCopy}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  gap: { gap: space.md },
  headRow: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  headText: { flex: 1, minWidth: 0, gap: space.xs },
  badgeIcon: { width: 48, height: 48, borderRadius: radius.full, alignItems: 'center', justifyContent: 'center' },
  block: { marginTop: space.lg },
  blockSm: { marginTop: space.sm },
  subLabel: { paddingHorizontal: space.xs },
  statusBox: {
    marginTop: space.lg,
    padding: space.md,
    borderRadius: radius.inset,
    borderWidth: StyleSheet.hairlineWidth,
    gap: space.xxs,
  },
  actionRow: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, marginTop: space.lg },
  actionRowNoMargin: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  guideBody: { marginTop: space.lg, gap: space.md },
  steps: { gap: space.sm },
  deepLinkCard: {
    padding: space.md,
    borderRadius: radius.inset,
    borderWidth: StyleSheet.hairlineWidth,
    gap: space.sm,
  },
  copyWrap: { gap: space.xs },
  copyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    padding: space.sm,
    paddingLeft: space.md,
    borderRadius: radius.inset,
    borderWidth: StyleSheet.hairlineWidth,
  },
  copyValue: { flex: 1, minWidth: 0, fontFamily: fonts.medium },
  testBody: { gap: space.md },
  privacy: { paddingHorizontal: space.xs },
  sheetBody: { gap: space.lg },
  mono: { fontFamily: fonts.semibold, letterSpacing: 0.4, lineHeight: 22 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
});
