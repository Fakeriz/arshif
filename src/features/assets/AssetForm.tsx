import { Info } from 'lucide-react-native';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { AmountField, AppText, AssetIcon, Button, Card, DateField, Icon, Input, useToast } from '@/components/ui';
import type { Asset, AssetType } from '@/data/assets';
import type { AssetInput } from '@/data/remote/assets';
import { CurrencyField } from '@/features/planning/forms';
import { ChoiceRow, useSaveError } from '@/features/planning/kit';
import { useDesktop } from '@/hooks/useDesktop';
import { useI18n } from '@/i18n';
import { ASSET_TYPES, GOLD_SYMBOL, isLiveType, parseQuantity, SYMBOL_RE, unitOf } from '@/lib/assets';
import { isYmd } from '@/lib/dates';
import { knownName, type SymbolMarket, type SymbolOption } from '@/lib/symbols';
import { useStore } from '@/state/AppStore';
import { useAssets } from '@/state/assets';
import { useTheme } from '@/theme/ThemeProvider';
import { layout, radius, space } from '@/theme/tokens';

import { SymbolPicker, type PickerType } from './SymbolPicker';

function defaultCurrency(type: AssetType, main: string): string {
  if (type === 'stock_id') return 'IDR';
  if (type === 'stock_us' || type === 'crypto') return 'USD';
  return main;
}

const MARKET_OF: Partial<Record<AssetType, SymbolMarket>> = { stock_id: 'IDX', stock_us: 'US', crypto: 'CRYPTO' };

function initialPick(asset: Asset | undefined): SymbolOption | null {
  const market = asset && MARKET_OF[asset.type];
  if (!asset?.symbol || !market) return null;
  return { code: asset.symbol, name: knownName(market, asset.symbol) ?? asset.name, market };
}

export function AssetForm({ asset, onDone }: { asset?: Asset; onDone: () => void }) {
  const { t, lang } = useI18n();
  const { colors } = useTheme();
  const desktop = useDesktop();
  const { show } = useToast();
  const { state } = useStore();
  const { addAsset, editAsset } = useAssets();
  const saveError = useSaveError();
  const [type, setType] = useState<AssetType>(asset?.type ?? 'stock_id');
  // Kode hanya bisa diisi lewat pemilih (daftar/pencarian), bukan diketik bebas.
  const [picked, setPicked] = useState<SymbolOption | null>(() => initialPick(asset));
  const [name, setName] = useState(asset?.name ?? '');
  // Tanpa pemisah ribuan agar bisa langsung diubah dan di-parse ulang.
  const [qtyText, setQtyText] = useState(
    asset?.quantity !== undefined
      ? asset.quantity.toFixed(10).replace(/\.?0+$/, '').replace('.', lang === 'id' || lang === 'tr' ? ',' : '.')
      : '',
  );
  const [currency, setCurrency] = useState(asset?.currency ?? defaultCurrency('stock_id', state.mainCurrency));
  const [buyPrice, setBuyPrice] = useState<number | null>(asset?.buyPrice ?? null);
  const [buyDate, setBuyDate] = useState(asset?.buyDate ?? '');
  const [value, setValue] = useState<number | null>(asset?.valueOverride ?? null);
  const [notes, setNotes] = useState(asset?.notes ?? '');
  const [tried, setTried] = useState(false);
  const [saving, setSaving] = useState(false);

  const live = isLiveType(type);
  const unit = t(`assets.unit.${unitOf(type)}`);
  const quantity = qtyText.trim() === '' ? null : parseQuantity(qtyText, lang);
  const qtyBad = live ? quantity === null : qtyText.trim() !== '' && quantity === null;
  const symbolBad = live && type !== 'gold' && (!picked || !SYMBOL_RE.test(picked.code));
  const valueBad = !live && (value === null || value < 0);
  const dateBad = buyDate !== '' && !isYmd(buyDate);

  const pickType = (next: AssetType) => {
    setType(next);
    setPicked(null);
    setCurrency(defaultCurrency(next, state.mainCurrency));
    setBuyPrice(null);
  };

  const submit = async () => {
    setTried(true);
    if (!name.trim() || qtyBad || symbolBad || valueBad || dateBad || saving) return;
    setSaving(true);
    const input: AssetInput = {
      symbol: live ? (type === 'gold' ? GOLD_SYMBOL : picked!.code) : undefined,
      name: name.trim(),
      quantity: quantity ?? undefined,
      buyPrice: live && buyPrice && buyPrice > 0 ? buyPrice : undefined,
      currency,
      buyDate: live && buyDate ? buyDate : undefined,
      valueOverride: value ?? undefined,
      notes: notes.trim() || undefined,
    };
    try {
      if (asset) await editAsset(asset.id, input);
      else await addAsset(type, input);
      show({ tone: 'success', title: t('plan.common.saved') });
      onDone();
    } catch (e) {
      saveError(e, t('assets.limitReason'));
    } finally {
      setSaving(false);
    }
  };

  const quantityField = (
    <Input
      label={live ? t('assets.form.quantity', { unit }) : t('assets.form.quantityOptional', { unit })}
      value={qtyText}
      onChangeText={setQtyText}
      keyboardType="decimal-pad"
      maxLength={24}
      hint={type === 'stock_id' ? t('assets.form.lotHint') : type === 'gold' ? t('assets.form.goldHint') : undefined}
      error={tried && qtyBad ? t('assets.form.quantityError') : undefined}
    />
  );

  const currencyField = <CurrencyField value={currency} onChange={setCurrency} />;

  const buyPriceField = (
    <AmountField label={t('assets.form.buyPrice', { unit })} value={buyPrice} onChange={setBuyPrice} currency={currency} />
  );

  const buyDateField = (
    <DateField label={t('assets.form.buyDate')} value={buyDate} onChange={setBuyDate} error={tried && dateBad} optional />
  );

  return (
    <View style={styles.root}>
      <Card padding="lg">
        <View style={styles.section}>
          {asset ? (
            <View style={[styles.editType, { backgroundColor: colors.surfaceAlt, borderColor: colors.border }]}>
              <AssetIcon
                asset={{
                  type,
                  symbol: type === 'gold' ? GOLD_SYMBOL : picked?.code ?? asset.symbol,
                  name: name || asset.name,
                  notes,
                }}
                size={40}
              />
              <View style={styles.flex}>
                <AppText variant="caption" tone="secondary">
                  {t('assets.form.type')}
                </AppText>
                <AppText variant="bodyStrong">{t(`assets.type.${type}`)}</AppText>
              </View>
            </View>
          ) : (
            <ChoiceRow
              label={t('assets.form.type')}
              options={ASSET_TYPES.map((k) => ({ key: k, label: t(`assets.type.${k}`) }))}
              value={type}
              onChange={pickType}
            />
          )}
          {live && (
            <View style={[styles.noteBox, { backgroundColor: colors.surfaceAlt, borderColor: colors.border }]}>
              <Icon icon={Info} color={colors.textSecondary} size={layout.iconSize.sm} />
              <AppText variant="caption" tone="secondary" style={styles.flex}>
                {t('assets.form.liveNote')}
              </AppText>
            </View>
          )}
          {live && type !== 'gold' && (
            <SymbolPicker
              key={type}
              type={type as PickerType}
              value={picked}
              onPick={(o) => {
                setPicked(o);
                // Isi otomatis nama dari daftar emiten/koin; kode darurat tanpa nama dilewati.
                if (!name.trim() && o.name !== o.code) setName(o.name);
              }}
              onClear={() => setPicked(null)}
              showError={tried && symbolBad}
            />
          )}
          <Input
            label={t('assets.form.name')}
            value={name}
            onChangeText={setName}
            maxLength={80}
            placeholder={t(`assets.form.namePlaceholder.${type}`)}
            error={tried && !name.trim() ? t('assets.form.nameError') : undefined}
          />
        </View>
      </Card>

      <Card padding="lg">
        <View style={styles.section}>
          {desktop ? (
            <View style={styles.pair}>
              <View style={styles.flex}>{quantityField}</View>
              <View style={styles.currencyCol}>{currencyField}</View>
            </View>
          ) : (
            <>
              {quantityField}
              {currencyField}
            </>
          )}
          {live &&
            (desktop ? (
              <View style={styles.pair}>
                <View style={styles.flex}>{buyPriceField}</View>
                <View style={styles.flex}>{buyDateField}</View>
              </View>
            ) : (
              <>
                {buyPriceField}
                {buyDateField}
              </>
            ))}
          <AmountField
            label={live ? t('assets.form.override') : t('assets.form.value')}
            value={value}
            onChange={setValue}
            currency={currency}
            hint={live ? t('assets.form.overrideHint') : undefined}
            error={tried && valueBad ? t('assets.form.valueError') : undefined}
          />
          <Input label={t('assets.form.notes')} value={notes} onChangeText={setNotes} maxLength={200} multiline />
        </View>
      </Card>

      <Button
        label={saving ? t('plan.common.saving') : t('plan.common.save')}
        fullWidth
        loading={saving}
        disabled={saving}
        onPress={() => void submit()}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { gap: space.lg },
  section: { gap: space.lg },
  editType: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    padding: space.md,
    borderRadius: radius.inset,
    borderWidth: layout.hairline,
  },
  noteBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: space.sm,
    paddingVertical: space.sm,
    paddingHorizontal: space.md,
    borderRadius: radius.inset,
    borderWidth: layout.hairline,
  },
  pair: { flexDirection: 'row', alignItems: 'flex-start', gap: space.md },
  currencyCol: { minWidth: 108 },
  flex: { flex: 1, minWidth: 0 },
});
