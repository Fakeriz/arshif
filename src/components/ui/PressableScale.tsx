import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Platform, Pressable, type PressableProps, type StyleProp, type ViewStyle } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue } from 'react-native-reanimated';

import { haptic, useMotion } from '@/theme/motion';
import { useTheme } from '@/theme/ThemeProvider';
import { motion } from '@/theme/tokens';

/**
 * Ring fokus hanya untuk navigasi keyboard (setara :focus-visible): klik mouse/sentuh tidak
 * memunculkannya, tapi pengguna keyboard tetap melihat fokus (WCAG 2.4.7).
 */
let keyboardMode = false;
if (Platform.OS === 'web' && typeof document !== 'undefined') {
  document.addEventListener('keydown', () => { keyboardMode = true; }, true);
  document.addEventListener('pointerdown', () => { keyboardMode = false; }, true);
}

export type PressableScaleProps = Omit<PressableProps, 'style' | 'children'> & {
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
  /** Gaya layout untuk pembungkus luar (mis. flex: 1 di dalam baris). */
  containerStyle?: StyleProp<ViewStyle>;
  /** Radius ring fokus; samakan dengan radius elemen. */
  focusRadius?: number;
  hapticOnPress?: boolean;
  scaleTo?: number;
  /** Angkatan halus saat kursor melayang (px ke atas; 0 = diam). Dihormati reduced motion. */
  hoverLift?: number;
  onHoverChange?: (hovered: boolean) => void;
};

/** Dasar semua elemen yang bisa ditekan: efek tekan scale 0.97 + angkatan hover halus + ring fokus terlihat. */
export function PressableScale({
  children,
  style,
  containerStyle,
  focusRadius = 14,
  hapticOnPress,
  scaleTo = motion.pressScale,
  hoverLift = 0,
  onHoverChange,
  disabled,
  accessibilityState,
  onPress,
  onPressIn,
  onPressOut,
  onHoverIn,
  onHoverOut,
  onFocus,
  onBlur,
  ...rest
}: PressableScaleProps) {
  const { colors } = useTheme();
  const { spring, timing, reduced } = useMotion();
  const scale = useSharedValue(1);
  const lift = useSharedValue(0);
  const hovering = useRef(false);
  const [focused, setFocused] = useState(false);

  useEffect(() => {
    if (disabled && hovering.current) {
      hovering.current = false;
      lift.value = timing(0, motion.fast);
      onHoverChange?.(false);
    }
  }, [disabled, lift, onHoverChange, timing]);

  const animated = useAnimatedStyle(() =>
    lift.value
      ? { transform: [{ translateY: lift.value }, { scale: scale.value }] }
      : { transform: [{ scale: scale.value }] },
  );

  const webCursor = Platform.OS === 'web' ? ({ cursor: disabled ? 'default' : 'pointer' } as unknown as ViewStyle) : undefined;

  return (
    <Pressable
      accessibilityRole="button"
      aria-disabled={!!disabled}
      disabled={disabled}
      style={[containerStyle, webCursor]}
      onPressIn={(e) => {
        scale.value = spring(scaleTo);
        lift.value = timing(0, motion.fast);
        onPressIn?.(e);
      }}
      onPressOut={(e) => {
        scale.value = spring(1);
        onPressOut?.(e);
      }}
      onPress={(e) => {
        if (hapticOnPress) haptic('tap');
        onPress?.(e);
      }}
      onHoverIn={(e) => {
        if (!disabled) {
          hovering.current = true;
          if (hoverLift && !reduced) lift.value = timing(-hoverLift, motion.fast);
          onHoverChange?.(true);
        }
        onHoverIn?.(e);
      }}
      onHoverOut={(e) => {
        lift.value = timing(0, motion.fast);
        if (!disabled || hovering.current) {
          hovering.current = false;
          onHoverChange?.(false);
        }
        onHoverOut?.(e);
      }}
      onFocus={(e) => {
        setFocused(keyboardMode);
        onFocus?.(e);
      }}
      onBlur={(e) => {
        setFocused(false);
        onBlur?.(e);
      }}
      {...rest}
      accessibilityState={{ disabled: !!disabled, ...accessibilityState }}
    >
      <Animated.View
        style={[
          style,
          animated,
          disabled && { opacity: 0.45 },
          focused && {
            outlineColor: colors.focus,
            outlineWidth: 2,
            outlineOffset: 2,
            outlineStyle: 'solid',
            borderRadius: focusRadius,
          },
        ]}
      >
        {children}
      </Animated.View>
    </Pressable>
  );
}
