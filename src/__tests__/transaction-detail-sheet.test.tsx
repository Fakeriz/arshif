import { act, fireEvent, render, screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import TransactionDetailScreen from '@/app/trx/[id]';
import { PaywallProvider } from '@/components/shell/Paywall';
import { ToastProvider } from '@/components/ui';
import { sampleState } from '@/data/sample-state';
import type { Transaction } from '@/data/types';
import { TransactionDetail } from '@/features/transactions/TransactionDetail';
import { I18nProvider } from '@/i18n';
import { todayYmd } from '@/lib/dates';
import { AppStoreProvider } from '@/state/AppStore';
import { PlanningProvider } from '@/state/planning';
import type { AppState } from '@/state/reducer';
import { ThemeProvider } from '@/theme/ThemeProvider';

const mockPush = jest.fn();
const mockBack = jest.fn();
const mockReplace = jest.fn();
const mockCanGoBack = jest.fn(() => true);
let mockId = 't01';

jest.mock('expo-router', () => ({
  useRouter: () => ({
    push: mockPush,
    back: mockBack,
    replace: mockReplace,
    navigate: mockPush,
    canGoBack: mockCanGoBack,
  }),
  useLocalSearchParams: () => ({ id: mockId }),
  router: { push: (...a: unknown[]) => mockPush(...a) },
}));

const base = sampleState();
const accIdr = base.accounts.find((a) => a.id === 'a-bca')!;
const accMyr = base.accounts.find((a) => a.id === 'a-mbb')!;

function wrap(ui: ReactNode, state: Partial<AppState> = {}) {
  return render(
    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
      <I18nProvider initialLang="id">
        <ThemeProvider initialMode="light">
          <ToastProvider>
            <AppStoreProvider preset={{ ...base, ...state }}>
              <PaywallProvider>
                <PlanningProvider preset={{ goals: [], deposits: [], bills: [], debts: [], payments: [], subscriptions: [], splits: [] }}>
                  {ui}
                </PlanningProvider>
              </PaywallProvider>
            </AppStoreProvider>
          </ToastProvider>
        </ThemeProvider>
      </I18nProvider>
    </SafeAreaProvider>,
  );
}

beforeEach(() => {
  mockId = 't01';
  mockPush.mockClear();
  mockBack.mockClear();
  mockReplace.mockClear();
  mockCanGoBack.mockClear();
  mockCanGoBack.mockReturnValue(true);
});

describe('Sheet detail transaksi (/trx/[id])', () => {
  it('merender sheet tanpa header Detail transaksi dengan hero terpusat, akun + 4 digit terakhir, kategori terpisah, dan tombol Ubah transaksi', async () => {
    const todayTx: Transaction = {
      ...base.transactions[0]!,
      id: 'tx-today',
      merchant: 'Kopi Tuku Kemang',
      date: todayYmd(),
      time: '19:13',
      amount: 32_000,
      currency: 'IDR',
      accountId: accIdr.id,
      categoryKey: 'hangout',
      source: 'manual',
      items: undefined,
      receipt: undefined,
      receiptPath: undefined,
    };
    mockId = 'tx-today';

    await wrap(<TransactionDetailScreen />, { transactions: [todayTx, ...base.transactions] });

    expect(screen.queryByText('Detail transaksi')).toBeNull();
    expect(screen.getByText('Kopi Tuku Kemang')).toBeTruthy();
    expect(screen.getByText('Hari ini, 19.13')).toBeTruthy();
    expect(screen.getByText('BCA Tabungan')).toBeTruthy();
    expect(screen.getByText('•••• 2153')).toBeTruthy();
    expect(screen.getByText('Kategori')).toBeTruthy();
    expect(screen.getByText('Nongkrong')).toBeTruthy();
    expect(screen.getByLabelText('Ubah transaksi')).toBeTruthy();
    expect(screen.queryByLabelText('Diganti teman (reimbursement)')).toBeNull();
  });

  it('mengetuk footer Ubah transaksi membuka form edit /tambah?id=...', async () => {
    mockId = 't02';
    await wrap(<TransactionDetailScreen />);

    await fireEvent.press(screen.getByLabelText('Ubah transaksi'));
    expect(mockPush).toHaveBeenCalledWith({ pathname: '/tambah', params: { id: 't02' } });
  });

  it('menu titik tiga menampilkan Ubah, Split bill, Diganti teman, Hapus transaksi; aktifkan reimbursement memunculkan Status dan kartu reimbursement', async () => {
    mockId = 't02';
    await wrap(<TransactionDetailScreen />);

    await fireEvent.press(screen.getByLabelText('Aksi lainnya'));
    expect(screen.getByLabelText('Ubah')).toBeTruthy();
    expect(screen.getByLabelText('Split bill')).toBeTruthy();
    expect(screen.getByLabelText('Diganti teman (reimbursement)')).toBeTruthy();
    expect(screen.getByLabelText('Hapus transaksi')).toBeTruthy();

    await fireEvent.press(screen.getByLabelText('Diganti teman (reimbursement)'));
    await act(async () => {
      await new Promise((r) => setTimeout(r, 320));
    });

    expect(screen.getByText('Status')).toBeTruthy();
    expect(screen.getAllByText('Menunggu diganti')).toHaveLength(2);
    expect(screen.getByLabelText('Diganti teman (reimbursement)')).toBeTruthy();
  });

  it('konfirmasi hapus dari menu menghapus transaksi dan menutup sheet', async () => {
    mockId = 't02';
    await wrap(<TransactionDetailScreen />);

    await fireEvent.press(screen.getByLabelText('Aksi lainnya'));
    await fireEvent.press(screen.getByLabelText('Hapus transaksi'));
    await act(async () => {
      await new Promise((r) => setTimeout(r, 320));
    });

    expect(screen.getByText('Hapus transaksi ini?')).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('Hapus'));
    await act(async () => {
      await new Promise((r) => setTimeout(r, 220));
    });

    expect(mockBack).toHaveBeenCalledTimes(1);
  });

  it('mengetuk backdrop menutup sheet', async () => {
    mockId = 't02';
    await wrap(<TransactionDetailScreen />);

    await fireEvent.press(screen.getByLabelText('Tutup'));
    await act(async () => {
      await new Promise((r) => setTimeout(r, 220));
    });

    expect(mockBack).toHaveBeenCalledTimes(1);
  });

  it('menekan Escape di web menutup sheet', async () => {
    const origOS = Platform.OS;
    const origAdd = window.addEventListener;
    const origRemove = window.removeEventListener;
    let keyHandler: ((e: KeyboardEvent) => void) | undefined;

    Object.defineProperty(Platform, 'OS', { configurable: true, value: 'web' });
    window.addEventListener = jest.fn((type: string, cb: EventListenerOrEventListenerObject) => {
      if (type === 'keydown' && typeof cb === 'function') keyHandler = cb as (e: KeyboardEvent) => void;
    }) as typeof window.addEventListener;
    window.removeEventListener = jest.fn() as typeof window.removeEventListener;

    try {
      mockId = 't02';
      const view = await wrap(<TransactionDetailScreen />);
      expect(keyHandler).toBeDefined();

      await act(async () => {
        keyHandler?.({ key: 'Escape' } as KeyboardEvent);
        await new Promise((r) => setTimeout(r, 220));
      });

      expect(mockBack).toHaveBeenCalledTimes(1);
      await view.unmount();
    } finally {
      Object.defineProperty(Platform, 'OS', { configurable: true, value: origOS });
      window.addEventListener = origAdd;
      window.removeEventListener = origRemove;
    }
  });

  it('transaksi dengan item struk dan remitansi lintas mata uang tetap tampil lengkap di dalam sheet', async () => {
    mockId = 't01';
    const view1 = await wrap(<TransactionDetailScreen />);
    expect(screen.getByText('Item belanja')).toBeTruthy();
    expect(screen.getByText(/Indomie Goreng/)).toBeTruthy();
    await view1.unmount();

    const remitTx: Transaction = {
      id: 'remit-sheet',
      type: 'transfer',
      merchant: 'Remitansi KL',
      categoryKey: 'savings',
      accountId: accIdr.id,
      toAccountId: accMyr.id,
      date: '2026-11-05',
      time: '10:00',
      amount: 1_625_000,
      currency: 'IDR',
      toAmount: 45_000,
      source: 'manual',
    };
    mockId = 'remit-sheet';
    await wrap(<TransactionDetailScreen />, { transactions: [remitTx, ...base.transactions] });

    expect(screen.getByText('Konversi mata uang')).toBeTruthy();
    expect(screen.getByText('•••• 2153')).toBeTruthy();
    expect(screen.getByText('•••• 4402')).toBeTruthy();
    expect(screen.getByText('+RM 22.00')).toBeTruthy();
  });

  it('state loading dan tidak ditemukan tampil bersih di dalam sheet tanpa header Detail transaksi', async () => {
    mockId = 'missing-id';
    const view1 = await wrap(<TransactionDetailScreen />, { status: 'loading', transactions: [] });
    expect(screen.queryByText('Detail transaksi')).toBeNull();
    expect(screen.getByLabelText('Memuat')).toBeTruthy();
    await view1.unmount();

    await wrap(<TransactionDetailScreen />, { status: 'ready', transactions: [] });
    expect(screen.queryByText('Detail transaksi')).toBeNull();
    expect(screen.getByText('Transaksi tidak ditemukan')).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('Ke daftar transaksi'));
    expect(mockReplace).toHaveBeenCalledWith('/transaksi');
  });

  it('mode embedded (panel split desktop) mempertahankan header Detail transaksi dan memakai onOpenTx untuk tautan reimbursement', async () => {
    const repayTx: Transaction = {
      id: 'repay-1',
      type: 'income',
      merchant: 'Transfer Budi',
      categoryKey: 'other',
      accountId: accIdr.id,
      date: '2026-11-05',
      time: '12:00',
      amount: 100_000,
      currency: 'IDR',
      source: 'manual',
    };
    const expenseTx: Transaction = {
      id: 'exp-reimb',
      type: 'expense',
      merchant: 'Makan Tim',
      categoryKey: 'food',
      accountId: accIdr.id,
      date: '2026-11-05',
      time: '11:00',
      amount: 100_000,
      currency: 'IDR',
      source: 'manual',
      reimburseStatus: 'reimbursed',
      reimbursedBy: 'repay-1',
    };
    const onOpenTx = jest.fn();
    await wrap(<TransactionDetail id="exp-reimb" embedded onDeleted={jest.fn()} onOpenTx={onOpenTx} />, {
      transactions: [expenseTx, repayTx, ...base.transactions],
    });

    expect(screen.getByText('Detail transaksi')).toBeTruthy();
    await fireEvent.press(screen.getByText('Transfer Budi'));
    expect(onOpenTx).toHaveBeenCalledWith('repay-1');
    expect(mockPush).not.toHaveBeenCalled();
  });
});
