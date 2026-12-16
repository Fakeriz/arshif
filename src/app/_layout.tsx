import {
  PlusJakartaSans_400Regular,
  PlusJakartaSans_500Medium,
  PlusJakartaSans_600SemiBold,
  PlusJakartaSans_700Bold,
  PlusJakartaSans_800ExtraBold,
} from '@expo-google-fonts/plus-jakarta-sans';
import { useFonts } from 'expo-font';
import { Stack, usePathname } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import * as SystemUI from 'expo-system-ui';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { useCallback, useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';

import { ArshifSplash } from '@/components/shell/ArshifSplash';
import { DesktopNav } from '@/components/shell/DesktopNav';
import { PaywallProvider } from '@/components/shell/Paywall';
import { ScanSourceProvider } from '@/components/shell/ScanSourceSheet';
import { BootScreen, SuspendedScreen } from '@/components/shell/BootScreen';
import { useDesktop } from '@/hooks/useDesktop';
import { readReturnTo } from '@/lib/returnTo';
import { BlurTargetArea, BlurTargetScope, ToastProvider } from '@/components/ui';
import { I18nProvider } from '@/i18n';
import { AppStoreProvider, useStore } from '@/state/AppStore';
import { InvoicesProvider } from '@/state/invoices';
import { AssetsProvider } from '@/state/assets';
import { PlanningProvider } from '@/state/planning';
import { PurchasesBridge } from '@/state/billing';
import { SmartLogProvider } from '@/state/smartlog';
import { SessionProvider, useSession } from '@/state/session';
import { loadHapticLevel } from '@/theme/motion';
import { motion } from '@/theme/tokens';
import { ThemeProvider, useTheme } from '@/theme/ThemeProvider';
import { captureDriveRedirect } from '@/features/backup/driveToken';
import { captureAuthRedirect } from '@/features/auth/google';
import { setWebChrome } from '@/lib/webChrome';
import { loadIntroSeen, useIntroSeen } from '@/features/intro/introSeen';

// Web: tangkap token Google Drive dari URL sebelum router berpindah (login Drive kembali ke halaman ini).
// Web: sesi login Google lebih dulu (keduanya membaca #access_token; sesi Supabase dikenali dari refresh_token).
captureAuthRedirect();
captureDriveRedirect();

SplashScreen.preventAutoHideAsync().catch(() => undefined);
void loadHapticLevel();
void loadIntroSeen();

export default function RootLayout() {
  const [loaded, error] = useFonts({
    PlusJakartaSans_400Regular,
    PlusJakartaSans_500Medium,
    PlusJakartaSans_600SemiBold,
    PlusJakartaSans_700Bold,
    PlusJakartaSans_800ExtraBold,
  });

  // Splash tetap tampil sampai font siap → tidak ada layar kosong / lompatan font.
  if (!loaded && !error) return null;

  return (
    <GestureHandlerRootView style={styles.fill}>
      <I18nProvider>
        <ThemeProvider>
          <SessionProvider>
            <Shell />
          </SessionProvider>
        </ThemeProvider>
      </I18nProvider>
    </GestureHandlerRootView>
  );
}

function Shell() {
  const { colors, scheme } = useTheme();

  useEffect(() => {
    SystemUI.setBackgroundColorAsync(colors.bg).catch(() => undefined);
    setWebChrome(colors.bg, scheme);
  }, [colors.bg, scheme]);

  return (
    <BlurTargetScope>
      <ToastProvider>
        <AppStoreProvider>
          <PlanningProvider>
            <AssetsProvider>
              <InvoicesProvider>
                <PaywallProvider>
                  <ScanSourceProvider>
                  <SmartLogProvider>
                    <PurchasesBridge />
                    <StatusBar style={scheme === 'dark' ? 'light' : 'dark'} />
                    {/* Android: konten Stack = sumber blur untuk toast (di luar area) serta sheet/dialog (Modal). */}
                    <BlurTargetArea style={styles.fill}>
                      <Routes />
                    </BlurTargetArea>
                  </SmartLogProvider>
                  </ScanSourceProvider>
                </PaywallProvider>
              </InvoicesProvider>
            </AssetsProvider>
          </PlanningProvider>
        </AppStoreProvider>
      </ToastProvider>
    </BlurTargetScope>
  );
}

/**
 * Gerbang rute: belum login → sambut + tur (sekali per perangkat) lalu masuk/verifikasi; login tapi belum setup → setup 3 langkah (FR-AUTH-2);
 * selain itu aplikasi. Splash ditahan sampai sesi dan data pertama siap supaya tidak ada kilasan layar.
 */
function Routes() {
  const { colors } = useTheme();
  const { session, ready } = useSession();
  const { state, reload } = useStore();
  const introSeen = useIntroSeen();
  const signedIn = !!session;
  const booting = !ready || (!signedIn && introSeen === null) || (signedIn && (state.status === 'idle' || state.status === 'loading'));
  const [splashDone, setSplashDone] = useState(false);
  const desktop = useDesktop();
  const path = usePathname();

  const fatalBoot = signedIn && (state.status === 'error' || state.suspended);
  const showSplash = !splashDone && !fatalBoot;

  const hideNativeSplash = useCallback(() => {
    SplashScreen.hideAsync().catch(() => undefined);
  }, []);

  const handleSplashFinish = useCallback(() => {
    setSplashDone(true);
  }, []);

  useEffect(() => {
    if (fatalBoot) hideNativeSplash();
  }, [fatalBoot, hideNativeSplash]);

  const onboarded = signedIn && state.onboarded;
  const showDesktopNav = desktop && onboarded && path !== '/admin' && !path.startsWith('/admin/') && path !== '/scan';
  // Web: /admin yang dibuka sebelum login kembali ke /admin setelah login (bukan ke Home).
  const afterLogin = onboarded ? (readReturnTo() ?? '/') : '/setup';
  // Pengguna baru mendarat di Sambut; yang sudah melihat perkenalan langsung ke Masuk.
  const signedOutHome = introSeen ? '/masuk' : '/sambut';

  // Saat cold-start (!splashDone), ArshifSplash menjadi layar pembuka (native maupun web) dan
  // Stack langsung dipasang di bawahnya begitu booting selesai agar larut mulus tanpa double fade.
  const content = booting ? (
    splashDone ? (
      <BootScreen />
    ) : (
      <View style={[styles.fill, { backgroundColor: colors.bg }]} />
    )
  ) : signedIn && state.status === 'error' ? (
    <BootScreen onRetry={reload} />
  ) : signedIn && state.suspended ? (
    <SuspendedScreen />
  ) : (
    <Animated.View
      style={[styles.fill, { backgroundColor: colors.bg }]}
      entering={splashDone ? FadeIn.duration(motion.base) : undefined}
    >
      {/* Web layar lebar: satu nav atas untuk semua layar aplikasi (tab dan stack), seperti Talmo. */}
      {showDesktopNav && <DesktopNav />}
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.bg }, animation: 'slide_from_right' }}>
        {/* Layar auth didaftarkan satu per satu (tanpa layout grup) supaya redirect guard jatuh ke "masuk"
            dan "/" tetap milik (tabs)/index. */}
        {/* Pricing publik: bisa dibuka dengan atau tanpa login. */}
        <Stack.Screen name="harga" />
        {/* Admin web: gerbangnya sendiri (login + role admin di server); tidak tersedia di aplikasi mobile. */}
        <Stack.Screen name="admin" />
        {/* redirectTo eksplisit di tiap grup: tanpa itu expo-router jatuh ke rute tak-terkunci pertama menurut
            nama berkas, yaitu "harga", sehingga pengguna baru setelah verifikasi mendarat di Harga, bukan Setup. */}
        <Stack.Protected guard={!signedIn} redirectTo={afterLogin}>
          {/* Sambut memudar masuk; tur naik dari bawah (lanjutan gestur "geser ke atas"). */}
          <Stack.Screen name="(auth)/sambut" options={{ animation: 'fade' }} />
          <Stack.Screen name="(auth)/kenali" options={{ animation: 'slide_from_bottom', gestureEnabled: true }} />
          <Stack.Screen name="(auth)/masuk" options={{ animation: 'fade_from_bottom' }} />
          <Stack.Screen name="(auth)/verifikasi" />
        </Stack.Protected>
        <Stack.Protected guard={signedIn && !onboarded} redirectTo={signedIn ? '/' : signedOutHome}>
          <Stack.Screen name="setup" />
        </Stack.Protected>
        <Stack.Protected guard={onboarded} redirectTo={signedIn ? '/setup' : signedOutHome}>
          <Stack.Screen name="(tabs)" />
          <Stack.Screen name="pengaturan/index" />
          <Stack.Screen name="pengaturan/profil" />
          <Stack.Screen name="pengaturan/paket" />
          <Stack.Screen name="pengaturan/akun" />
          <Stack.Screen name="pengaturan/keuangan" />
          <Stack.Screen name="pengaturan/tampilan" />
          <Stack.Screen name="pengaturan/notifikasi" />
          <Stack.Screen name="pengaturan/data" />
          <Stack.Screen name="pengaturan/kategori" />
          <Stack.Screen name="pengaturan/cadangan" />
          <Stack.Screen name="coach" />
          <Stack.Screen name="tambah" />
          <Stack.Screen
            name="trx/[id]"
            options={{
              presentation: 'transparentModal',
              animation: 'none',
              contentStyle: { backgroundColor: 'transparent' },
            }}
          />
          <Stack.Screen name="scan" />
          <Stack.Screen name="scan-review" />
          <Stack.Screen name="voice" />
          <Stack.Screen name="voice-review" />
          <Stack.Screen name="import" />
          <Stack.Screen name="import-review" />
          <Stack.Screen name="rencana/goals/index" />
          <Stack.Screen name="rencana/goals/[id]" />
          <Stack.Screen name="rencana/tagihan" />
          <Stack.Screen name="rencana/utang/index" />
          <Stack.Screen name="rencana/utang/[id]" />
          <Stack.Screen name="rencana/simulator" />
          <Stack.Screen name="rencana/langganan" />
          <Stack.Screen name="rencana/split/index" />
          <Stack.Screen name="rencana/split/[id]" />
          <Stack.Screen name="otomasi/index" />
          <Stack.Screen name="otomasi/tinjau" />
          <Stack.Screen name="otomasi/catat" />
          <Stack.Screen name="otomasi/backtap" />
          <Stack.Screen name="premium/index" />
          <Stack.Screen name="premium/order/[id]" />
          <Stack.Screen name="premium/sukses" />
          <Stack.Screen name="invoice/index" />
          <Stack.Screen name="invoice/[id]" />
          <Stack.Screen name="invoice/form" />
          <Stack.Screen name="alat/index" />
          <Stack.Screen name="alat/kurs" />
          <Stack.Screen name="alat/cicilan" />
          <Stack.Screen name="alat/pajak" />
          <Stack.Screen name="alat/laporan" />
          <Stack.Screen name="alat/ekspor" />
          <Stack.Screen name="akun/[id]" />
          <Stack.Screen name="aset/[id]" />
          <Stack.Screen name="aset/form" />
          <Stack.Screen name="akun/grup" />
          <Stack.Screen name="kurs-saya" />
        </Stack.Protected>
      </Stack>
    </Animated.View>
  );

  return (
    <View style={[styles.fill, { backgroundColor: colors.bg }]}>
      {content}
      {showSplash && (
        <ArshifSplash booting={booting} onReady={hideNativeSplash} onFinish={handleSplashFinish} />
      )}
    </View>
  );
}

const styles = StyleSheet.create({ fill: { flex: 1 } });
