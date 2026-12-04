import { ChevronRight } from 'lucide-react-native';
import { useState, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { useTheme } from '@/theme/ThemeProvider';
import { layout, radius, space } from '@/theme/tokens';

import { AppText } from './AppText';
import { Icon } from './Icon';
import { PressableScale } from './PressableScale';
import { Skeleton } from './Skeleton';

export type ListItemProps = {
  title: string;
  subtitle?: string;
  /** Baris maksimal subtitle (bawaan 1; pakai 2 untuk keterangan pengaturan). */
  subtitleLines?: number;
  leading?: ReactNode;
  /** Teks atau elemen di kanan (mis. <CurrencyText/>). */
  trailing?: ReactNode;
  trailingCaption?: string;
  onPress?: () => void;
  chevron?: boolean;
  divider?: boolean;
  /** Baris yang sedang dibuka di panel samping (desktop). */
  selected?: boolean;
  accessibilityLabel?: string;
};

export function ListItem({
  title,
  subtitle,
  subtitleLines = 1,
  leading,
  trailing,
  trailingCaption,
  onPress,
  chevron,
  divider,
  selected,
  accessibilityLabel,
}: ListItemProps) {
  const { colors } = useTheme();
  const [hovered, setHovered] = useState(false);
  const hoverRow = !!onPress && hovered && !selected;
  const content = (
    <View
      style={[
        styles.row,
        divider && { borderBottomWidth: layout.hairline, borderBottomColor: colors.border },
        selected && [styles.selected, { backgroundColor: colors.accentSoft }],
        hoverRow && [styles.selected, { backgroundColor: colors.fill }],
      ]}
    >
      {leading}
      <View style={styles.body}>
        <AppText variant="bodyStrong" numberOfLines={1}>
          {title}
        </AppText>
        {subtitle && (
          <AppText variant="caption" tone="muted" numberOfLines={subtitleLines}>
            {subtitle}
          </AppText>
        )}
      </View>
      {(trailing != null || trailingCaption) && (
        <View style={styles.trailing}>
          {typeof trailing === 'string' ? (
            <AppText variant="bodyStrong" numberOfLines={1}>
              {trailing}
            </AppText>
          ) : (
            trailing
          )}
          {trailingCaption && (
            <AppText variant="caption" tone="muted" numberOfLines={1}>
              {trailingCaption}
            </AppText>
          )}
        </View>
      )}
      {chevron && (
        <View style={onPress && hovered ? styles.chevronHover : undefined}>
          <Icon icon={ChevronRight} color={colors.textMuted} size={layout.iconSize.md} />
        </View>
      )}
    </View>
  );

  if (!onPress) return <View accessibilityLabel={accessibilityLabel}>{content}</View>;
  return (
    <PressableScale onPress={onPress} onHoverChange={setHovered} accessibilityLabel={accessibilityLabel ?? title} aria-selected={selected} focusRadius={radius.md} scaleTo={0.985}>
      {content}
    </PressableScale>
  );
}

/** Baris skeleton dengan proporsi sama seperti ListItem. */
export function ListItemSkeleton({ divider }: { divider?: boolean }) {
  const { colors } = useTheme();
  return (
    <View style={[styles.row, divider && { borderBottomWidth: layout.hairline, borderBottomColor: colors.border }]}>
      <Skeleton width={34} height={34} radius={radius.full} />
      <View style={styles.body}>
        <Skeleton width="55%" height={14} />
        <Skeleton width="35%" height={11} />
      </View>
      <Skeleton width={72} height={14} />
    </View>
  );
}

const styles = StyleSheet.create({
  // Sorotan sedikit melebar ke kiri-kanan tanpa menggeser isi baris.
  selected: { marginHorizontal: -space.sm, paddingHorizontal: space.sm, borderRadius: radius.md },
  row: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 14, minHeight: 56 },
  body: { flex: 1, minWidth: 0, gap: space.xxs },
  trailing: { alignItems: 'flex-end', maxWidth: '45%', gap: space.xxs },
  chevronHover: { transform: [{ translateX: 2 }] },
});
