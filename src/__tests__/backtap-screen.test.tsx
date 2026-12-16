import { act, fireEvent, render, screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { Platform, Share } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import BackTapScreen from '@/app/otomasi/backtap';
import AutomationScreen from '@/app/otomasi/index';
import ReviewScreen from '@/app/otomasi/tinjau';
import ScanScreen from '@/app/scan';
import TambahScreen, { buildPrefillDraft, parsePrefillAmount } from '@/app/tambah';
import VoiceScreen from '@/app/voice';
import { PaywallProvider } from '@/components/shell/Paywall';
import { ToastProvider } from '@/components/ui';
import * as shortcutApi from '@/data/remote/shortcut';
import { appliedTx, type SmartLogItem } from '@/data/remote/smartlog';
import { sampleState } from '@/data/sample-state';
import type { Transaction } from '@/data/types';
import { TransactionRow } from '@/features/transactions/TransactionRow';
import { I18nProvider } from '@/i18n';
import { AppStoreProvider, useStore } from '@/state/AppStore';
import type { AppState } from '@/state/reducer';
import { draftFromItem, SmartLogContext, type SmartLogValue } from '@/state/smartlog';
import { ThemeProvider } from '@/theme/ThemeProvider';

const mockPush = jest.fn();
const mockBack = jest.fn();
const mockReplace = jest.fn();
let mockSearchParams: Record<string, string | string[] | undefined> = {};

jest.mock('expo-router', () => ({
  useRouter: () => ({ push: mockPush, back: mockBack, replace: mockReplace, canGoBack: () => true, navigate: mockPush }),
  useLocalSearchParams: () => mockSearchParams,
  useNavigation: () => ({ isFocused: () => true }),
  router: { push: (...a: unknown[]) => mockPush(...a) },
}));

const mockRequestMic = jest.fn();
const mockSetAudioMode = jest.fn();
const mockPrepareRecord = jest.fn();
const mockRecord = jest.fn();
const mockStopRecord = jest.fn();
jest.mock('expo-audio', () => ({
  RecordingPresets: { HIGH_QUALITY: {} },
  requestRecordingPermissionsAsync: (...a: unknown[]) => mockRequestMic(...a),
  setAudioModeAsync: (...a: unknown[]) => mockSetAudioMode(...a),
  useAudioRecorder: () => ({
    prepareToRecordAsync: mockPrepareRecord,
    record: mockRecord,
    stop: mockStopRecord,
    uri: null,
  }),
  useAudioRecorderState: () => ({ durationMillis: 0, metering: -60 }),
}));

const mockAcquireReceipts = jest.fn();
jest.mock('@/features/capture/scanLaunch', () => ({
  ...jest.requireActual('@/features/capture/scanLaunch'),
  acquireReceipts: (...a: unknown[]) => mockAcquireReceipts(...a),
}));

jest.mock('@/data/remote/shortcut', () => ({
  ...jest.requireActual('@/data/remote/shortcut'),
  getShortcutStatus: jest.fn(),
  createShortcutToken: jest.fn(),
  rotateShortcutToken: jest.fn(),
  revokeShortcutToken: jest.fn(),
  updateShortcutConfig: jest.fn(),
  sendShortcutTest: jest.fn(),
}));

const mockedShortcut = shortcutApi as jest.Mocked<typeof shortcutApi>;

const preset = sampleState();
const bca = preset.accounts.find((a) => a.currency === 'IDR')!;
const myrAcc = preset.accounts.find((a) => a.currency === 'MYR') ?? preset.accounts[1]!;

const activeToken = (overrides: Partial<shortcutApi.ShortcutTokenInfo> = {}): shortcutApi.ShortcutTokenInfo => ({
  id: '11111111-1111-4111-8111-111111111111',
  label: 'Back Tap',
  tokenPrefix: 'ars_12345678',
  defaultAccountId: null,
  autoApply: true,
  timezone: 'Asia/Jakarta',
  lastUsedAt: null,
  useCount: 0,
  createdAt: '2026-12-07T08:00:00Z',
  ...overrides,
});

function fakeSmartLog(o: Partial<SmartLogValue> = {}): SmartLogValue {
  return {
    supported: false,
    status: 'ready',
    enabled: false,
    permission: false,
    links: [],
    review: [],
    recent: [],
    held: 0,
    reload: jest.fn(async () => undefined),
    setEnabled: jest.fn(async () => undefined),
    openPermission: jest.fn(),
    setLink: jest.fn(async () => undefined),
    processNow: jest.fn(async () => undefined),
    confirm: jest.fn(async () => undefined),
    dismiss: jest.fn(async () => undefined),
    undo: jest.fn(async () => undefined),
    ...o,
  };
}

function wrap(ui: ReactNode, opts: { state?: Partial<AppState>; slog?: SmartLogValue } = {}) {
  const inner = opts.slog ? <SmartLogContext.Provider value={opts.slog}>{ui}</SmartLogContext.Provider> : ui;
  return render(
    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
      <I18nProvider initialLang="id">
        <ThemeProvider initialMode="dark">
          <ToastProvider>
            <AppStoreProvider preset={{ ...preset, ...opts.state }}>
              <PaywallProvider>{inner}</PaywallProvider>
            </AppStoreProvider>
          </ToastProvider>
        </ThemeProvider>
      </I18nProvider>
    </SafeAreaProvider>,
  );
}

beforeEach(() => {
  jest.clearAllMocks();
  mockSearchParams = {};
  mockRequestMic.mockResolvedValue({ granted: true });
  mockSetAudioMode.mockResolvedValue(undefined);
  mockPrepareRecord.mockResolvedValue(undefined);
  mockStopRecord.mockResolvedValue(undefined);
  mockAcquireReceipts.mockResolvedValue([]);
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe('layar Shortcut Back Tap', () => {
  it('menampilkan loading lalu error state dengan tombol coba lagi', async () => {
    let rejectFirst!: (err: Error) => void;
    mockedShortcut.getShortcutStatus.mockImplementationOnce(
      () =>
        new Promise((_, reject) => {
          rejectFirst = reject;
        }),
    );

    await wrap(<BackTapScreen />, { slog: fakeSmartLog() });
    expect(screen.getByLabelText('Memuat pengaturan Back Tap')).toBeTruthy();

    await act(async () => {
      rejectFirst(new Error('network'));
    });

    expect(await screen.findByText('Pengaturan Back Tap gagal dimuat')).toBeTruthy();
    mockedShortcut.getShortcutStatus.mockResolvedValueOnce({ active: false, token: null });
    await fireEvent.press(screen.getByLabelText('Coba lagi'));
    expect(await screen.findByText('Belum aktif')).toBeTruthy();
    expect(mockedShortcut.getShortcutStatus).toHaveBeenCalledTimes(2);
  });

  it('aktivasi token menampilkan sheet satu kali, share di native, dan mengisi token uji cepat', async () => {
    jest.replaceProperty(Platform, 'OS', 'ios');
    const shareSpy = jest.spyOn(Share, 'share').mockResolvedValue({ action: 'sharedAction', activityType: undefined });
    const secret = 'ars_secret_token_value_1234567890';
    mockedShortcut.getShortcutStatus.mockResolvedValueOnce({ active: false, token: null });
    mockedShortcut.createShortcutToken.mockResolvedValueOnce({
      active: true,
      token: activeToken({ tokenPrefix: 'ars_secret_t' }),
      secret,
    });

    await wrap(<BackTapScreen />, { slog: fakeSmartLog() });
    expect(await screen.findByText('Belum aktif')).toBeTruthy();

    await fireEvent.press(screen.getByLabelText('Aktifkan Shortcut'));

    expect(mockedShortcut.createShortcutToken).toHaveBeenCalledWith(expect.objectContaining({ timezone: expect.any(String) }));
    expect(await screen.findByText('Token Shortcut pribadimu')).toBeTruthy();
    expect(screen.getByText(secret)).toBeTruthy();

    await fireEvent.press(screen.getByLabelText('Bagikan token'));
    expect(shareSpy).toHaveBeenCalledWith({ message: secret });

    await fireEvent.press(screen.getByLabelText('Selesai, sudah disimpan'));

    expect(screen.getByText('Token aktif: ars_secret_t...')).toBeTruthy();
    // Token terisi otomatis di input Uji cepat sehingga tombol Tes koneksi langsung aktif.
    mockedShortcut.sendShortcutTest.mockResolvedValueOnce({
      ok: true,
      data: { ok: true, ping: true, status: 'connected', message: 'Connected' },
    });
    await fireEvent.press(screen.getByLabelText('Tes koneksi'));
    expect(mockedShortcut.sendShortcutTest).toHaveBeenCalledWith(secret, { ping: true });
    expect(await screen.findByText('Koneksi Shortcut terhubung.')).toBeTruthy();
  });

  it('mengubah akun bawaan dan mode pencatatan', async () => {
    const t0 = activeToken({ defaultAccountId: null, autoApply: true });
    mockedShortcut.getShortcutStatus.mockResolvedValueOnce({ active: true, token: t0 });
    mockedShortcut.updateShortcutConfig
      .mockResolvedValueOnce({ active: true, token: { ...t0, defaultAccountId: bca.id } })
      .mockResolvedValueOnce({ active: true, token: { ...t0, defaultAccountId: bca.id, autoApply: false } });

    await wrap(<BackTapScreen />, { slog: fakeSmartLog() });
    expect(await screen.findByText('Pengaturan tangkapan')).toBeTruthy();

    await fireEvent.press(screen.getByLabelText('Akun bawaan, Tanya di To Review'));
    await fireEvent.press(await screen.findByText(`${bca.name} · ${bca.currency}`));
    expect(mockedShortcut.updateShortcutConfig).toHaveBeenCalledWith({ defaultAccountId: bca.id });

    await fireEvent.press(screen.getByLabelText('Tinjau dulu'));
    expect(mockedShortcut.updateShortcutConfig).toHaveBeenCalledWith({ autoApply: false });
    expect(await screen.findByText('Pengaturan tersimpan')).toBeTruthy();
  });

  it('panduan 3 tab: tangkapan layar, teks/dikte, dan tautan cepat', async () => {
    mockedShortcut.getShortcutStatus.mockResolvedValueOnce({ active: false, token: null });
    await wrap(<BackTapScreen />, { slog: fakeSmartLog() });

    expect(await screen.findByText(shortcutApi.SHORTCUT_CAPTURE_TEXT_URL)).toBeTruthy();
    expect(screen.getByText('X-Arshif-Token')).toBeTruthy();

    await fireEvent.press(screen.getByRole('tab', { name: 'Teks / Dikte' }));
    expect(screen.getByText('{"text":"..."}')).toBeTruthy();

    await fireEvent.press(screen.getByRole('tab', { name: 'Tautan cepat' }));
    expect(screen.getByText('arshif://scan?source=camera')).toBeTruthy();
    expect(screen.getByText('arshif://voice?autostart=1')).toBeTruthy();
    expect(screen.getByText('arshif://tambah')).toBeTruthy();
    expect(screen.getByText('https://arshif.biz.id/scan?source=camera')).toBeTruthy();
  });

  it('uji cepat kirim teks memuat ulang SmartLog saat sukses', async () => {
    const slog = fakeSmartLog();
    const token = activeToken();
    mockedShortcut.getShortcutStatus
      .mockResolvedValueOnce({ active: true, token })
      .mockResolvedValueOnce({ active: true, token: { ...token, useCount: 1 } });
    mockedShortcut.sendShortcutTest.mockResolvedValueOnce({
      ok: true,
      data: { ok: true, status: 'applied', message: 'Tercatat Rp 28.000' },
    });

    await wrap(<BackTapScreen />, { slog });
    expect(await screen.findByText('Uji cepat di sini')).toBeTruthy();

    await fireEvent.changeText(screen.getByLabelText('Token Shortcut'), 'ars_live_test_token');
    await fireEvent.changeText(screen.getByLabelText('Teks transaksi percobaan'), 'Kopi 28rb');
    await fireEvent.press(screen.getByLabelText('Kirim tes'));

    expect(mockedShortcut.sendShortcutTest).toHaveBeenCalledWith(
      'ars_live_test_token',
      expect.objectContaining({ text: 'Kopi 28rb', timezone: expect.any(String) }),
    );
    expect(await screen.findByText('Berhasil: Tercatat Rp 28.000')).toBeTruthy();
    expect(slog.reload).toHaveBeenCalled();
  });

  it('ganti token dan cabut token melalui dialog konfirmasi', async () => {
    const token = activeToken();
    mockedShortcut.getShortcutStatus.mockResolvedValueOnce({ active: true, token });
    mockedShortcut.rotateShortcutToken.mockResolvedValueOnce({
      active: true,
      token: activeToken({ tokenPrefix: 'ars_rotated9' }),
      secret: 'ars_rotated9_secret_value',
    });
    mockedShortcut.revokeShortcutToken.mockResolvedValueOnce({ active: false, token: null });

    await wrap(<BackTapScreen />, { slog: fakeSmartLog() });
    expect(await screen.findByText('Token aktif: ars_12345678...')).toBeTruthy();

    // Rotate
    await fireEvent.press(screen.getByLabelText('Ganti token'));
    expect(await screen.findByText('Ganti token Shortcut?')).toBeTruthy();
    const rotateButtons = screen.getAllByLabelText('Ganti token');
    await fireEvent.press(rotateButtons[rotateButtons.length - 1]!);
    expect(mockedShortcut.rotateShortcutToken).toHaveBeenCalledTimes(1);
    expect(await screen.findByText('ars_rotated9_secret_value')).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('Selesai, sudah disimpan'));

    // Revoke
    await fireEvent.press(screen.getByLabelText('Cabut token'));
    expect(await screen.findByText('Cabut token Shortcut?')).toBeTruthy();
    const revokeButtons = screen.getAllByLabelText('Cabut token');
    await fireEvent.press(revokeButtons[revokeButtons.length - 1]!);
    expect(mockedShortcut.revokeShortcutToken).toHaveBeenCalledTimes(1);
    expect(await screen.findByText('Belum aktif')).toBeTruthy();
    expect(await screen.findByText('Token dicabut. Shortcut lama tidak bisa dipakai lagi.')).toBeTruthy();
  });
});

describe('integrasi Automation, To Review, dan sumber shortcut', () => {
  it('AutomationScreen di iOS/Web menampilkan entri Shortcut Back Tap dan pesan Android tetap ada', async () => {
    await wrap(<AutomationScreen />, { slog: fakeSmartLog({ supported: false }) });
    expect(screen.getByText('Shortcut Back Tap')).toBeTruthy();
    expect(screen.getByText('Smart Log butuh aplikasi Android')).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('Shortcut Back Tap, Ketuk belakang iPhone untuk catat bukti transfer atau QRIS'));
    expect(mockPush).toHaveBeenCalledWith('/otomasi/backtap');
  });

  it('To Review menampilkan label Back Tap + bank (atau fallback Back Tap) dan konfirmasi menyimpan source shortcut', async () => {
    const itBank: SmartLogItem = {
      id: 'bt-1',
      pkg: 'shortcut.screenshot',
      bank: 'bca',
      date: '2026-11-05',
      time: '10:15',
      type: 'expense',
      amount: 45000,
      currency: 'IDR',
      merchant: 'Kopi Kenangan',
      accountId: bca.id,
      status: 'review',
      reasons: ['low_confidence', 'review_mode'],
      excerpt: 'QRIS Rp 45.000',
      createdAt: '2026-11-05T03:15:00Z',
    };
    const itCash: SmartLogItem = {
      ...itBank,
      id: 'bt-2',
      pkg: 'shortcut.text',
      bank: 'cash',
      merchant: 'Parkir',
      reasons: ['review_mode'],
    };
    const slog = fakeSmartLog({ review: [itBank, itCash] });
    await wrap(<ReviewScreen />, { slog });

    expect(screen.getByText(/Back Tap · BCA/)).toBeTruthy();
    expect(screen.queryByText(/Back Tap · Tunai/)).toBeNull();
    expect(screen.getByText('AI ragu membaca rincian transaksi')).toBeTruthy();
    expect(screen.getAllByText('Mode tinjau dulu aktif').length).toBe(2);

    const confirmButtons = screen.getAllByLabelText('Catat');
    await fireEvent.press(confirmButtons[0]!);
    expect(slog.confirm).toHaveBeenCalledWith(itBank, expect.objectContaining({ id: 'bt-1', source: 'shortcut' }));
  });

  it('draftFromItem, appliedTx, dan TransactionRow mengenali source shortcut', async () => {
    const shortcutItem: SmartLogItem = {
      id: 'bt-9',
      pkg: 'shortcut.screenshot',
      bank: 'bca',
      date: '2026-11-05',
      time: '11:00',
      type: 'expense',
      amount: 25000,
      currency: 'IDR',
      merchant: 'Bakmi GM',
      accountId: bca.id,
      status: 'applied',
      reasons: [],
      excerpt: null,
      createdAt: '2026-11-05T04:00:00Z',
    };
    expect(draftFromItem(shortcutItem).source).toBe('shortcut');
    expect(appliedTx(shortcutItem).source).toBe('shortcut');
    expect(appliedTx({ ...shortcutItem, pkg: 'com.bca' }).source).toBe('smartlog');

    const tx: Transaction = { ...appliedTx(shortcutItem), categoryKey: 'food' };
    await wrap(<TransactionRow tx={tx} accountName={bca.name} mainCurrency="IDR" />);
    expect(screen.getByText(`11.00 · Back Tap · ${bca.name}`)).toBeTruthy();
  });
});

describe('deep link Back Tap: tambah, voice, scan', () => {
  it('parsePrefillAmount dan buildPrefillDraft mem-parsing dengan aman', () => {
    expect(parsePrefillAmount('45000', 'IDR')).toBe(45000);
    expect(parsePrefillAmount('12.50', 'MYR')).toBe(1250);
    expect(parsePrefillAmount('12,5', 'TRY')).toBe(1250);
    expect(parsePrefillAmount('0', 'IDR')).toBeNull();
    expect(parsePrefillAmount('-100', 'IDR')).toBeNull();
    expect(parsePrefillAmount('abc', 'IDR')).toBeNull();
    expect(parsePrefillAmount('45.50', 'IDR')).toBeNull();

    const accountsWithBal = preset.accounts.map((a) => ({ ...a, balance: a.openingBalance }));
    expect(buildPrefillDraft({}, accountsWithBal, bca.id, 'IDR')).toBeUndefined();

    const draft = buildPrefillDraft(
      {
        type: 'expense',
        amount: '12.50',
        currency: 'myr',
        merchant: 'Nasi Lemak',
        category: 'food',
        account: myrAcc.id,
        note: 'Sarapan',
      },
      accountsWithBal,
      bca.id,
      'IDR',
    );
    expect(draft).toMatchObject({
      type: 'expense',
      amount: 1250,
      currency: 'MYR',
      merchant: 'Nasi Lemak',
      categoryKey: 'food',
      accountId: myrAcc.id,
      note: 'Sarapan',
      source: 'manual',
    });

    // Akun tidak dimiliki diabaikan (jatuh ke akun aktif), parameter tidak valid diabaikan.
    const unsafe = buildPrefillDraft(
      { type: 'invalid', amount: '-5', currency: 'ZZZ', account: 'not-owned-uuid', category: 'bad_cat', merchant: 'Kopi' },
      accountsWithBal,
      bca.id,
      'IDR',
    );
    expect(unsafe?.type).toBe('expense');
    expect(unsafe?.accountId).toBe(bca.id);
    expect(unsafe?.currency).toBe('IDR');
    expect(unsafe?.merchant).toBe('Kopi');
    expect(unsafe?.amount).toBeUndefined();
    expect(unsafe?.categoryKey).toBeUndefined();
  });

  it('TambahScreen prefill dari query params menyimpan sebagai tx/add (bukan tx/update)', async () => {
    jest.useFakeTimers();
    mockSearchParams = {
      type: 'expense',
      amount: '28000',
      currency: 'IDR',
      merchant: 'Kopi BackTap',
      category: 'food',
      account: bca.id,
      note: 'Via shortcut',
    };

    let txCount = 0;
    let lastAdded: Transaction | undefined;
    function Observer() {
      const { state } = useStore();
      txCount = state.transactions.length;
      lastAdded = state.transactions.find((x) => x.merchant === 'Kopi BackTap');
      return null;
    }

    const initialCount = preset.transactions.length;
    await wrap(
      <>
        <TambahScreen />
        <Observer />
      </>,
    );

    expect(screen.getByText('Catat transaksi')).toBeTruthy();
    expect(screen.getByDisplayValue('Kopi BackTap')).toBeTruthy();
    expect(screen.getByDisplayValue('Via shortcut')).toBeTruthy();

    await fireEvent.press(screen.getByLabelText('Simpan perubahan'));
    await act(async () => {
      jest.advanceTimersByTime(600);
    });

    expect(txCount).toBe(initialCount + 1);
    expect(lastAdded).toMatchObject({
      merchant: 'Kopi BackTap',
      amount: 28000,
      currency: 'IDR',
      categoryKey: 'food',
      accountId: bca.id,
      note: 'Via shortcut',
    });
    jest.useRealTimers();
  });

  it('VoiceScreen autostart=1 memulai rekaman sekali di native dan tidak berjalan di web atau saat kuota habis', async () => {
    jest.replaceProperty(Platform, 'OS', 'ios');
    mockSearchParams = { autostart: '1' };

    await wrap(<VoiceScreen />);
    expect(mockRequestMic).toHaveBeenCalledTimes(1);
    expect(mockPrepareRecord).toHaveBeenCalledTimes(1);
    expect(mockRecord).toHaveBeenCalledTimes(1);

    // Di web: tidak autostart
    jest.clearAllMocks();
    jest.replaceProperty(Platform, 'OS', 'web');
    await wrap(<VoiceScreen />);
    expect(mockRequestMic).not.toHaveBeenCalled();

    // Kuota habis di native: tidak autostart
    jest.clearAllMocks();
    jest.replaceProperty(Platform, 'OS', 'ios');
    await wrap(<VoiceScreen />, { state: { plan: 'free', usage: { ...preset.usage, automation: 30 } } });
    expect(mockRequestMic).not.toHaveBeenCalled();
  });

  it('ScanScreen dengan ?source=camera atau ?source=gallery langsung memanggil acquireReceipts', async () => {
    mockSearchParams = { source: 'camera' };
    await wrap(<ScanScreen />);
    expect(mockAcquireReceipts).toHaveBeenCalledWith('camera', expect.any(Number));

    jest.clearAllMocks();
    mockSearchParams = { source: 'gallery' };
    await wrap(<ScanScreen />);
    expect(mockAcquireReceipts).toHaveBeenCalledWith('gallery', expect.any(Number));

    // Tanpa source & tanpa pick: kembali seperti biasa
    jest.clearAllMocks();
    mockSearchParams = {};
    await wrap(<ScanScreen />);
    expect(mockAcquireReceipts).not.toHaveBeenCalled();
    expect(mockBack).toHaveBeenCalledTimes(1);
  });
});
