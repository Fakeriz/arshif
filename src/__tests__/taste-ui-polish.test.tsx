import { fireEvent, render, screen } from '@testing-library/react-native';
import type { ReactElement } from 'react';
import { StyleSheet, Text, type StyleProp, type ViewStyle } from 'react-native';

import { AmountInput } from '@/components/ui/AmountInput';
import { Card } from '@/components/ui/Card';
import { CashflowSummary } from '@/components/ui/CashflowSummary';
import { Chip } from '@/components/ui/Chip';
import { PressableScale } from '@/components/ui/PressableScale';
import { StepList } from '@/components/ui/StepList';
import { ThemeProvider } from '@/theme/ThemeProvider';

const wrap = (ui: ReactElement, mode: 'dark' | 'light' = 'dark') =>
  render(<ThemeProvider initialMode={mode}>{ui}</ThemeProvider>);

describe('PressableScale — pointer hover', () => {
  it('memanggil onHoverChange(true/false) saat hoverIn dan hoverOut', async () => {
    const onHoverChange = jest.fn();
    await wrap(
      <PressableScale accessibilityLabel="tombol hover" hoverLift={2} onHoverChange={onHoverChange}>
        <Text>aksi</Text>
      </PressableScale>,
    );
    const btn = screen.getByLabelText('tombol hover');
    await fireEvent(btn, 'hoverIn');
    expect(onHoverChange).toHaveBeenCalledWith(true);
    await fireEvent(btn, 'hoverOut');
    expect(onHoverChange).toHaveBeenCalledWith(false);
  });

  it('menekan hover saat disabled', async () => {
    const onHoverChange = jest.fn();
    await wrap(
      <PressableScale accessibilityLabel="tombol nonaktif" disabled hoverLift={2} onHoverChange={onHoverChange}>
        <Text>aksi</Text>
      </PressableScale>,
    );
    const btn = screen.getByLabelText('tombol nonaktif');
    await fireEvent(btn, 'hoverIn');
    await fireEvent(btn, 'hoverOut');
    expect(onHoverChange).not.toHaveBeenCalled();
  });
});

describe('Card — permukaan solid dan hover interaktif', () => {
  it('Card tanpa onPress menjaga permukaan datar #161616 di tema gelap', async () => {
    await wrap(
      <Card accessibilityLabel="kartu datar">
        <Text>isi</Text>
      </Card>,
      'dark',
    );
    expect(StyleSheet.flatten(screen.getByLabelText('kartu datar').props.style).backgroundColor).toBe('#161616');
  });

  it('Card dengan onPress menangani press dan hover dengan bersih', async () => {
    const onPress = jest.fn();
    await wrap(
      <Card accessibilityLabel="kartu tautan" onPress={onPress}>
        <Text>buka</Text>
      </Card>,
      'dark',
    );
    const card = screen.getByLabelText('kartu tautan');
    await fireEvent(card, 'hoverIn');
    await fireEvent.press(card);
    await fireEvent(card, 'hoverOut');
    expect(onPress).toHaveBeenCalledTimes(1);
  });
});

type HostNode = { props: { style?: StyleProp<ViewStyle> }; children: HostNode[] };

describe('Target sentuh minimum', () => {
  it('Chip memakai minHeight 42', async () => {
    await wrap(<Chip label="Makan" onPress={() => undefined} />);
    const chip = screen.getByLabelText('Makan');
    const animatedChild = chip.children[0] as unknown as HostNode;
    expect(StyleSheet.flatten(animatedChild.props.style)?.minHeight).toBe(42);
  });

  it('StepList baris interaktif memakai minHeight 44', async () => {
    await wrap(<StepList steps={['Foto struk', 'Cek jumlah']} done={0} onChange={() => undefined} />);
    const step = screen.getByLabelText('Foto struk');
    const animatedChild = step.children[0] as unknown as HostNode;
    const rowView = animatedChild.children[0];
    expect(StyleSheet.flatten(rowView.props.style)?.minHeight).toBe(44);
  });
});

describe('Sentence case — tanpa overline kapital paksa', () => {
  it('AmountInput merender label overline tanpa textTransform uppercase', async () => {
    await wrap(<AmountInput value={null} onChange={() => undefined} currency="IDR" label="Jumlah bayar" />);
    const labelStyle = StyleSheet.flatten(screen.getByText('Jumlah bayar').props.style);
    expect(labelStyle.textTransform).toBeUndefined();
  });

  it('CashflowSummary merender label periode tanpa textTransform uppercase', async () => {
    await wrap(<CashflowSummary point={{ label: 'November 2026', income: 100000, expense: 40000 }} currency="IDR" />);
    const labelStyle = StyleSheet.flatten(screen.getByText('November 2026').props.style);
    expect(labelStyle.textTransform).toBeUndefined();
  });
});
