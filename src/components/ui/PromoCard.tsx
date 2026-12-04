import { ChevronRight, type LucideIcon } from 'lucide-react-native';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { useTheme } from '@/theme/ThemeProvider';
import { iconBox, layout, radius, space } from '@/theme/tokens';

import { AppText } from './AppText';
import { GlassView } from './GlassView';
import { Icon } from './Icon';
import { PressableScale } from './PressableScale';

export type PromoCardProps = {
  icon: LucideIcon;
  title: string;
  message: string;
  onPress: () => void;
  accessibilityHint?: string;
};

/**
 * Kartu ajakan kontekstual Arshif (tips fitur, sisa kuota, tagihan terdekat). Satu per layar:
 * latar kartu biasa, ubin ikon bertinta aksen menjadi "momen aksen" di luar tombol utama.
 */
export function PromoCard({ icon, title, message, onPress, accessibilityHint }: PromoCardProps) {
  const { colors } = useTheme();
  const [hovered, setHovered] = useState(false);
  return (
    <PressableScale
      onPress={onPress}
      accessibilityLabel={`${title}. ${message}`}
      accessibilityHint={accessibilityHint}
      focusRadius={radius.lg}
      scaleTo={0.985}
      hoverLift={2}
      onHoverChange={setHovered}
    >
      <GlassView radius={radius.lg} style={hovered ? { borderColor: colors.borderStrong } : undefined}>
        <View style={styles.row}>
          <View style={[styles.icon, { backgroundColor: colors.accentSoft, borderColor: colors.glassBorder }]}>
            <Icon icon={icon} color={colors.accentText} size={iconBox[48].icon} />
          </View>
          <View style={styles.text}>
            <AppText variant="bodyStrong">{title}</AppText>
            <AppText variant="caption" tone="secondary">
              {message}
            </AppText>
          </View>
          <View style={hovered ? styles.chevronHover : undefined}>
            <Icon icon={ChevronRight} color={colors.textMuted} size={layout.iconSize.md} />
          </View>
        </View>
      </GlassView>
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.lg },
  icon: { width: 48, height: 48, borderRadius: iconBox[48].radius, borderWidth: layout.hairline, alignItems: 'center', justifyContent: 'center' },
  text: { flex: 1, minWidth: 0, gap: space.xxs },
  chevronHover: { transform: [{ translateX: 2 }] },
});
