import { useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useEffect, useRef } from 'react';
import { PanResponder, Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { goBack } from '@/components/shell/goBack';
import { TransactionDetail } from '@/features/transactions/TransactionDetail';
import { useDesktop } from '@/hooks/useDesktop';
import { useI18n } from '@/i18n';
import { useMotion } from '@/theme/motion';
import { useTheme } from '@/theme/ThemeProvider';
import { elevation, layout, motion, radius, space } from '@/theme/tokens';

const DISMISS_DISTANCE = 96;
const DIALOG_OFFSET = 24;
const INITIAL_SHEET_Y = 420;

export default function TransactionDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const txId = Array.isArray(id) ? (id[0] ?? '') : (id ?? '');
  const router = useRouter();
  const { colors, scheme } = useTheme();
  const { t } = useI18n();
  const { reduced, timing, spring } = useMotion();
  const desktop = useDesktop();
  const insets = useSafeAreaInsets();

  const sheetHeight = useRef(640);
  const closingRef = useRef(false);
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const y = useSharedValue(desktop ? DIALOG_OFFSET : INITIAL_SHEET_Y);
  const fade = useSharedValue(0);

  useEffect(() => {
    closingRef.current = false;
  }, [txId]);

  useEffect(() => {
    fade.value = timing(1, motion.base);
    y.value = spring(0);
    return () => {
      if (closeTimerRef.current) {
        clearTimeout(closeTimerRef.current);
        closeTimerRef.current = null;
      }
    };
  }, [fade, spring, timing, y]);

  const dismiss = useCallback(() => {
    if (closingRef.current) return;
    closingRef.current = true;
    const targetY = desktop ? DIALOG_OFFSET : sheetHeight.current;
    fade.value = timing(0, motion.fast);
    y.value = timing(targetY, desktop ? motion.fast : motion.base);
    if (reduced) {
      goBack(router);
      return;
    }
    const timer = setTimeout(() => {
      closeTimerRef.current = null;
      goBack(router);
    }, motion.fast);
    (timer as unknown as { unref?: () => void })?.unref?.();
    closeTimerRef.current = timer;
  }, [desktop, fade, reduced, router, timing, y]);

  const dismissRef = useRef(dismiss);
  useEffect(() => {
    dismissRef.current = dismiss;
  }, [dismiss]);

  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined' || typeof window.addEventListener !== 'function') return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') dismissRef.current();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener?.('keydown', onKey);
  }, []);

  const pan = useRef(
    PanResponder.create({
      onMoveShouldSetPanResponder: (_, g) => g.dy > 6 && Math.abs(g.dy) > Math.abs(g.dx),
      onPanResponderMove: (_, g) => {
        y.value = Math.max(0, g.dy);
      },
      onPanResponderRelease: (_, g) => {
        if (g.dy > DISMISS_DISTANCE || g.vy > 1.2) dismissRef.current();
        else y.value = spring(0);
      },
      onPanResponderTerminate: () => {
        y.value = spring(0);
      },
    }),
  ).current;

  const backdropStyle = useAnimatedStyle(() => ({ opacity: fade.value }));
  const sheetStyle = useAnimatedStyle(() =>
    desktop
      ? { opacity: fade.value, transform: [{ translateY: y.value }, { scale: 1 - (y.value / DIALOG_OFFSET) * 0.04 }] }
      : { transform: [{ translateY: y.value }] },
  );

  const sheetBg = scheme === 'light' ? colors.surfaceRaised : colors.surfaceAlt;
  const sheetBorder = scheme === 'light' ? colors.border : colors.borderStrong;
  const sheetRadius = desktop ? radius.xl : 34;

  return (
    <View style={styles.root}>
      <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: colors.overlay }, backdropStyle]}>
        <Pressable
          style={StyleSheet.absoluteFill}
          onPress={dismiss}
          accessibilityRole="button"
          accessibilityLabel={t('common.close')}
        />
      </Animated.View>
      <View
        pointerEvents="box-none"
        style={[
          styles.anchor,
          desktop
            ? styles.anchorDesktop
            : {
                paddingTop: insets.top + space.xl,
                paddingHorizontal: space.sm,
                paddingBottom: space.sm,
              },
        ]}
      >
        <Animated.View
          aria-modal
          onLayout={(e) => {
            sheetHeight.current = e.nativeEvent.layout.height;
          }}
          style={[
            styles.sheetWrap,
            desktop && styles.dialogWrap,
            { backgroundColor: sheetBg, borderRadius: sheetRadius },
            elevation[scheme].floating,
            sheetStyle,
          ]}
        >
          <View
            style={[
              styles.sheet,
              {
                backgroundColor: sheetBg,
                borderColor: sheetBorder,
                borderRadius: sheetRadius,
              },
            ]}
          >
            {desktop ? (
              <View style={styles.dialogTop} />
            ) : (
              <View {...pan.panHandlers} style={styles.handleArea}>
                <View style={[styles.handle, { backgroundColor: colors.borderStrong }]} />
              </View>
            )}
            <ScrollView
              style={styles.scroll}
              bounces={false}
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}
              contentContainerStyle={[
                styles.scrollContent,
                { paddingBottom: desktop ? space.xl : Math.max(insets.bottom, space.xl) },
              ]}
            >
              <TransactionDetail
                key={txId}
                id={txId}
                sheet
                onDeleted={dismiss}
                onOpenTx={(nextId) => router.replace({ pathname: '/trx/[id]', params: { id: nextId } })}
              />
            </ScrollView>
          </View>
        </Animated.View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  anchor: { flex: 1, justifyContent: 'flex-end', alignItems: 'center' },
  anchorDesktop: { justifyContent: 'center', padding: space.xl },
  sheetWrap: { width: '100%', maxWidth: layout.maxContentWidth, maxHeight: '88%', flexShrink: 1 },
  dialogWrap: { maxHeight: '85%' },
  sheet: { borderWidth: layout.hairline, overflow: 'hidden', flexShrink: 1 },
  dialogTop: { height: space.lg },
  handleArea: { alignItems: 'center', paddingTop: space.sm + 2, paddingBottom: space.xs },
  handle: { width: 40, height: 4, borderRadius: radius.full },
  scroll: { flexGrow: 0, flexShrink: 1 },
  scrollContent: { paddingHorizontal: space.xl },
});
