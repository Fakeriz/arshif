import type { LucideIcon } from 'lucide-react-native';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { useTheme } from '@/theme/ThemeProvider';
import { fonts, layout, radius, space } from '@/theme/tokens';

import { AppText } from './AppText';
import { Icon } from './Icon';
import { PressableScale } from './PressableScale';

export type ChipProps = {
  label: string;
  selected?: boolean;
  onPress?: () => void;
  icon?: LucideIcon;
  count?: number;
  disabled?: boolean;
};

export function Chip({ label, selected, onPress, icon, count, disabled }: ChipProps) {
  const { colors, scheme } = useTheme();
  const [hovered, setHovered] = useState(false);
  const fg = selected ? colors.onAccent : colors.textMuted;
  const selectedCountBg = scheme === 'dark' ? 'rgba(0, 0, 0, 0.14)' : 'rgba(255, 255, 255, 0.18)';
  const hoverUnselected = hovered && !selected && !disabled;

  return (
    <PressableScale
      onPress={onPress}
      disabled={disabled}
      onHoverChange={setHovered}
      hitSlop={{ top: 1, bottom: 1 }}
      accessibilityRole="checkbox"
      accessibilityState={{ checked: !!selected, disabled: !!disabled }}
      aria-checked={!!selected}
      aria-disabled={!!disabled}
      accessibilityLabel={count != null ? `${label}, ${count}` : label}
      focusRadius={radius.chip}
      style={[
        styles.chip,
        {
          backgroundColor: selected ? colors.accent : hoverUnselected ? colors.surfaceRaised : colors.surface,
          borderColor: selected ? colors.accent : hoverUnselected ? colors.borderStrong : colors.border,
        },
      ]}
    >
      <View style={styles.row}>
        {icon && <Icon icon={icon} color={fg} size={15} />}
        <AppText variant="caption" tone={selected ? 'onAccent' : 'muted'} numberOfLines={1} style={styles.label}>
          {label}
        </AppText>
        {count != null && (
          <View style={[styles.count, { backgroundColor: selected ? selectedCountBg : colors.fill }]}>
            <AppText variant="overline" tone={selected ? 'onAccent' : 'secondary'} numeric>
              {count}
            </AppText>
          </View>
        )}
      </View>
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  chip: {
    minHeight: 42,
    paddingHorizontal: space.md,
    borderRadius: radius.chip,
    borderWidth: layout.hairline,
    justifyContent: 'center',
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.xs + 2 },
  label: { fontFamily: fonts.semibold },
  count: {
    minWidth: 18,
    height: 18,
    justifyContent: 'center',
    paddingHorizontal: space.xs,
    borderRadius: radius.full,
    alignItems: 'center',
  },
});
