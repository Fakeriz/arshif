import * as DocumentPicker from 'expo-document-picker';
import { FileText, X } from 'lucide-react-native';
import { useRouter } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { usePaywall } from '@/components/shell/Paywall';
import { Screen } from '@/components/shell/Screen';
import { ScreenHeader } from '@/components/shell/ScreenHeader';
import { AppText, Button, Card, EmptyState, Icon, PressableScale } from '@/components/ui';
import { invokeFn } from '@/data/remote/functions';
import { discardPrivate, uploadPrivate } from '@/data/remote/upload';
import { CaptureError, failureOf, type CaptureFailure } from '@/features/capture/CaptureError';
import { putHandoff } from '@/features/capture/handoff';
import { ProcessingView } from '@/features/capture/ProcessingView';
import { AccountPicker } from '@/features/transactions/pickers';
import { useI18n } from '@/i18n';
import { useActiveAccountId, useStore } from '@/state/AppStore';
import { useLedger } from '@/state/derived';
import { useLimits } from '@/state/limits';
import { useTheme } from '@/theme/ThemeProvider';
import { iconBox, radius, space } from '@/theme/tokens';
import { aiCategories } from '@/constants/categories';

import { FUNCTIONS, ImportResult } from '../../supabase/functions/_shared/contracts';

const MAX_BYTES = 15 * 1024 * 1024;
type Phase = { kind: 'form' } | { kind: 'uploading' } | { kind: 'processing' } | { kind: 'failed'; failure: CaptureFailure };
type Picked = { uri: string; name: string; size: number | null };

const sizeLabel = (b: number | null) => (b === null ? '' : b >= 1024 * 1024 ? `${(b / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);

export default function ImportScreen() {
  const router = useRouter();
  const { colors } = useTheme();
  const { t, lang } = useI18n();
  const { state, userId, refreshUsage } = useStore();
  const limits = useLimits();
  const paywall = usePaywall();
  const { accounts } = useLedger();
  const activeId = useActiveAccountId();
  const [phase, setPhase] = useState<Phase>({ kind: 'form' });
  const [accountId, setAccountId] = useState<string | null>(activeId ?? accounts[0]?.id ?? null);
  const [file, setFile] = useState<Picked | null>(null);
  const readingRef = useRef(false);

  useEffect(() => {
    const fallbackId = activeId ?? accounts[0]?.id;
    if (!accountId && fallbackId) setAccountId(fallbackId);
  }, [accountId, activeId, accounts]);

  if (limits.importPdf) {
    return (
      <Screen>
        <ScreenHeader title={t('capture.import.title')} />
        <EmptyState kind="limit" title={t('capture.import.limitTitle')} message={t('capture.import.limitMessage')} actionLabel={t('capture.seePremium')} onAction={() => paywall(t('capture.import.limitReason'))} />
      </Screen>
    );
  }

  const pick = async () => {
    try {
      const res = await DocumentPicker.getDocumentAsync({ type: 'application/pdf', copyToCacheDirectory: true, multiple: false });
      if (res.canceled || !res.assets[0]) return;
      const a = res.assets[0];
      if (a.size !== undefined && a.size > MAX_BYTES) return setPhase({ kind: 'failed', failure: 'too_large' });
      setFile({ uri: a.uri, name: a.name, size: a.size ?? null });
    } catch (e) {
      setPhase({ kind: 'failed', failure: failureOf(e) });
    }
  };

  const read = async () => {
    if (!file || !accountId || readingRef.current) return;
    if (!userId) return setPhase({ kind: 'failed', failure: 'session' });
    readingRef.current = true;
    let uploadedPath: string | null = null;
    try {
      setPhase({ kind: 'uploading' });
      uploadedPath = await uploadPrivate({ bucket: 'statements', userId, uri: file.uri, ext: 'pdf', contentType: 'application/pdf', maxBytes: MAX_BYTES });
      setPhase({ kind: 'processing' });
      const result = await invokeFn(FUNCTIONS.import, { path: uploadedPath, accountId, lang, categories: aiCategories(state.categories) }, ImportResult);
      refreshUsage();
      putHandoff('import', { result, accountId });
      router.replace('/import-review');
    } catch (e) {
      if (uploadedPath) void discardPrivate('statements', uploadedPath);
      refreshUsage();
      const failure = failureOf(e);
      if (failure === 'quota') {
        setPhase({ kind: 'form' });
        paywall(t('capture.import.limitReason'));
      } else setPhase({ kind: 'failed', failure });
    } finally {
      readingRef.current = false;
    }
  };

  return (
    <Screen>
      <ScreenHeader title={t('capture.import.title')} />
      {phase.kind === 'uploading' || phase.kind === 'processing' ? (
        <View style={styles.center}>
          <ProcessingView
            title={phase.kind === 'uploading' ? t('capture.import.uploading') : t('capture.import.processingTitle')}
            message={t('capture.import.processingMessage')}
            upload={{ fileName: file?.name ?? 'statement.pdf', progress: phase.kind === 'uploading' ? 0.45 : 1 }}
            steps={[t('capture.steps.uploadPdf'), t('capture.steps.readStatement'), t('capture.steps.review')]}
            done={phase.kind === 'uploading' ? 0 : 1}
          />
        </View>
      ) : phase.kind === 'failed' ? (
        <CaptureError
          flow="import"
          failure={phase.failure}
          actionLabel={t('capture.import.repick')}
          onAction={() => {
            setFile(null);
            setPhase({ kind: 'form' });
          }}
        />
      ) : (
        <View style={styles.form}>
          <AccountPicker label={t('capture.import.intoAccount')} accounts={accounts} value={accountId} onChange={setAccountId} />
          {file ? (
            <Card>
              <View style={styles.file}>
                <View style={[styles.fileIcon, { backgroundColor: colors.accentSoft }]}>
                  <Icon icon={FileText} color={colors.accentText} size={iconBox[48].icon} />
                </View>
                <View style={styles.flex}>
                  <AppText variant="bodyStrong" numberOfLines={1}>
                    {file.name}
                  </AppText>
                  {file.size !== null && (
                    <AppText variant="caption" tone="muted" numeric>
                      {sizeLabel(file.size)}
                    </AppText>
                  )}
                </View>
                <PressableScale accessibilityLabel={t('capture.import.removeFile')} onPress={() => setFile(null)} focusRadius={radius.full} style={styles.remove}>
                  <Icon icon={X} color={colors.textSecondary} />
                </PressableScale>
              </View>
            </Card>
          ) : (
            <Button label={t('capture.import.pickFile')} icon={FileText} variant="secondary" fullWidth onPress={pick} />
          )}
          <View style={styles.notes}>
            <AppText variant="caption" tone="muted">
              {t('capture.import.passwordNote')}
            </AppText>
            <AppText variant="caption" tone="muted">
              {t('capture.import.limits')}
            </AppText>
          </View>
          <Button label={t('capture.import.read')} fullWidth disabled={!file || !accountId} onPress={read} />
        </View>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  center: { paddingVertical: space.x3 },
  form: { gap: space.xl },
  notes: { gap: space.xs },
  file: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  fileIcon: { width: 48, height: 48, borderRadius: iconBox[48].radius, alignItems: 'center', justifyContent: 'center' },
  flex: { flex: 1, minWidth: 0 },
  remove: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
});
