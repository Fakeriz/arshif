import { Check, type LucideIcon } from 'lucide-react-native';
import { useCallback, useState, type ReactNode } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';

import { useTheme } from '@/theme/ThemeProvider';
import { elevation, fonts, layout, radius, space } from '@/theme/tokens';

import { AppText, type TextTone } from './AppText';
import { Icon } from './Icon';
import { PopOnMount } from './PopIn';
import { PressableScale } from './PressableScale';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';
export type ButtonSize = 'lg' | 'md' | 'sm';

export type ButtonProps = {
  label: string;
  onPress?: () => void;
  variant?: ButtonVariant;
  size?: ButtonSize;
  icon?: LucideIcon;
  /** Tanda selain Lucide (mis. logo Google berwarna resmi) di posisi ikon. */
  leading?: ReactNode;
  loading?: boolean;
  /** Aksi berhasil: ikon berganti centang yang meletup. Tombol tidak bisa ditekan selama `done`. */
  done?: boolean;
  disabled?: boolean;
  fullWidth?: boolean;
  accessibilityHint?: string;
};

export function Button({
  label,
  onPress,
  variant = 'primary',
  size = 'md',
  icon,
  leading,
  loading,
  done,
  disabled,
  fullWidth,
  accessibilityHint,
}: ButtonProps) {
  const { colors, scheme } = useTheme();
  const [hovered, setHovered] = useState(false);
  const looks: Record<ButtonVariant, { bg: string; border: string; fg: string; tone: TextTone }> = {
    primary: { bg: colors.accent, border: colors.accent, fg: colors.onAccent, tone: 'onAccent' },
    secondary: { bg: scheme === 'dark' ? colors.surfaceAlt : colors.surface, border: colors.borderStrong, fg: colors.text, tone: 'primary' },
    ghost: { bg: 'transparent', border: 'transparent', fg: colors.accentText, tone: 'accent' },
    danger: { bg: scheme === 'dark' ? colors.surfaceAlt : colors.surface, border: colors.borderStrong, fg: colors.negative, tone: 'negative' },
  };
  const look = looks[variant];

  // Lebar penuh (Simpan transaksi) = 48; selebar teks = 42.
  const height = fullWidth ? layout.buttonHeight.lg : layout.buttonHeight[size];
  const iconSize = size === 'sm' ? layout.iconSize.sm : layout.iconSize.md;
  const canHover = hovered && !disabled && !loading && !done;
  const padHit = height < 44 ? Math.ceil((44 - height) / 2) : 0;

  return (
    <PressableScale
      // `done` menahan tekanan tanpa meredupkan tombol: ini status berhasil, bukan nonaktif.
      onPress={done ? undefined : onPress}
      disabled={disabled || loading}
      hapticOnPress={variant === 'primary'}
      hoverLift={variant === 'ghost' || done ? 0 : 1}
      onHoverChange={setHovered}
      hitSlop={padHit > 0 ? { top: padHit, bottom: padHit } : undefined}
      accessibilityLabel={label}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled: !!(disabled || loading || done), busy: !!loading }}
      aria-disabled={!!(disabled || loading || done)} aria-busy={!!loading}
      focusRadius={radius.button}
      style={[
        styles.base,
        {
          height,
          backgroundColor: look.bg,
          borderColor: look.border,
          borderRadius: radius.button,
          paddingHorizontal: size === 'sm' ? space.md : size === 'lg' ? 22 : space.lg,
        },
        canHover && variant === 'primary' && { opacity: 0.92 },
        canHover && (variant === 'secondary' || variant === 'danger') && { backgroundColor: colors.surfaceRaised, borderColor: colors.textMuted },
        canHover && variant === 'ghost' && { backgroundColor: colors.fill },
        variant === 'primary' && elevation[scheme].primary,
        fullWidth && styles.full,
      ]}
    >
      <View style={styles.row}>
        {done ? (
          <PopOnMount>
            <Icon icon={Check} color={look.fg} size={iconSize} />
          </PopOnMount>
        ) : loading ? (
          <ActivityIndicator size="small" color={look.fg} />
        ) : (
          (icon && <Icon icon={icon} color={look.fg} size={iconSize} />) ?? leading
        )}
        <AppText
          variant={size === 'sm' ? 'caption' : 'button'}
          tone={look.tone}
          numberOfLines={1}
          style={size === 'sm' ? styles.smLabel : size === 'lg' ? styles.lgLabel : undefined}
        >
          {label}
        </AppText>
      </View>
    </PressableScale>
  );
}

/**
 * Tombol simpan (Motion Kit "Tombol simpan"): `run(fn)` memasang `done` (centang + label "Tersimpan")
 * lalu menjalankan `fn` setelah jeda singkat, supaya konfirmasinya sempat terlihat sebelum layar ditutup.
 */
export function useSaveThen(delayMs = 450) {
  const reduced = useReducedMotion();
  const [done, setDone] = useState(false);
  const run = useCallback(
    (fn: () => void) => {
      setDone(true);
      // Sengaja tidak dibatalkan saat layar ditinggal: datanya tetap disimpan; pemanggil hanya berpindah
      // layar bila masih aktif (navigation.isFocused), jadi tombol kembali yang cepat tidak memicu lompatan ganda.
      const timer = setTimeout(fn, reduced ? 0 : delayMs);
      (timer as unknown as { unref?: () => void })?.unref?.();
    },
    [reduced, delayMs],
  );
  return { done, run };
}

const styles = StyleSheet.create({
  base: {
    borderWidth: layout.hairline,
    alignItems: 'center',
    justifyContent: 'center',
  },
  full: { alignSelf: 'stretch' },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  smLabel: { fontFamily: fonts.semibold },
  lgLabel: { fontSize: 15 },
});
