import React, { useRef, useState, useEffect, useMemo } from 'react';
import { View, PanResponder, StyleSheet, GestureResponderEvent, PanResponderGestureState, Animated } from 'react-native';

export interface ICustomSliderProps {
  minimumValue: number;
  maximumValue: number;
  step?: number;
  value: number;
  onValueChange: (value: number) => void;
  onSlidingComplete?: (value: number) => void;
  minimumTrackTintColor?: string;
  maximumTrackTintColor?: string;
  thumbTintColor?: string;
  style?: any;
}

const parseHex = (color: string): [number, number, number] | null => {
  const match = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(color);
  if (!match) return null;
  return [parseInt(match[1], 16), parseInt(match[2], 16), parseInt(match[3], 16)];
};

const withAlpha = (color: string, alpha: number): string => {
  const rgb = parseHex(color);
  if (!rgb) return color;
  return `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${alpha})`;
};

/**
 * Smooth, tactile iOS-style slider with soft rounded track and elevated circular thumb.
 * Preserves gesture-responder stability across drag ticks and avoids thumb hit-target drift.
 */
const CustomSliderImpl: React.FC<ICustomSliderProps> = ({
  minimumValue,
  maximumValue,
  step = 1,
  value,
  onValueChange,
  onSlidingComplete,
  minimumTrackTintColor = '#0D9488',
  maximumTrackTintColor = 'rgba(142, 142, 147, 0.24)',
  thumbTintColor = '#0D9488',
  style,
}) => {
  const [localValue, setLocalValue] = useState(value);
  const thumbScale = useRef(new Animated.Value(1)).current;
  const pressAnim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    setLocalValue(value);
  }, [value]);

  const valueRef = useRef(value);
  valueRef.current = localValue;

  const getPercent = () => {
    const range = maximumValue - minimumValue;
    if (range === 0) return 0;
    return Math.max(0, Math.min(1, (localValue - minimumValue) / range));
  };

  const startVal = useRef(value);
  const widthRef = useRef(0);

  const animatePress = (isPressed: boolean) => {
    Animated.spring(thumbScale, {
      toValue: isPressed ? 1.14 : 1,
      useNativeDriver: true,
      friction: 7,
      tension: 150,
    }).start();
    Animated.timing(pressAnim, {
      toValue: isPressed ? 1 : 0,
      duration: isPressed ? 110 : 200,
      useNativeDriver: true,
    }).start();
  };

  const paramsRef = useRef({ minimumValue, maximumValue, step, onValueChange, onSlidingComplete });
  paramsRef.current = { minimumValue, maximumValue, step, onValueChange, onSlidingComplete };

  const [panResponder] = useState(() =>
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderGrant: (evt: GestureResponderEvent) => {
        animatePress(true);
        startVal.current = valueRef.current;
        const width = widthRef.current;
        if (width > 0) {
          const { minimumValue: min, maximumValue: max, step: s, onValueChange: notify } = paramsRef.current;
          const touchX = evt.nativeEvent.locationX;
          const percentage = Math.max(0, Math.min(1, touchX / width));
          const rawValue = min + percentage * (max - min);
          const steppedValue = Math.round(rawValue / s) * s;
          const clampedValue = Math.max(min, Math.min(max, steppedValue));
          valueRef.current = clampedValue;
          setLocalValue(clampedValue);
          notify(clampedValue);
          startVal.current = clampedValue;
        }
      },
      onPanResponderMove: (_evt: GestureResponderEvent, gestureState: PanResponderGestureState) => {
        const width = widthRef.current;
        if (width === 0) return;
        const { minimumValue: min, maximumValue: max, step: s, onValueChange: notify } = paramsRef.current;
        const deltaVal = (gestureState.dx / width) * (max - min);
        const rawValue = startVal.current + deltaVal;
        const steppedValue = Math.round(rawValue / s) * s;
        const clampedValue = Math.max(min, Math.min(max, steppedValue));

        if (clampedValue !== valueRef.current) {
          valueRef.current = clampedValue;
          setLocalValue(clampedValue);
          notify(clampedValue);
        }
      },
      onPanResponderRelease: () => {
        animatePress(false);
        paramsRef.current.onSlidingComplete?.(valueRef.current);
      },
      onPanResponderTerminate: () => {
        animatePress(false);
        paramsRef.current.onSlidingComplete?.(valueRef.current);
      },
    })
  );

  const percent = getPercent();
  const leftOffset = `${percent * 100}%` as `${number}%`;

  const { trackBg, haloColor } = useMemo(
    () => ({
      trackBg: withAlpha(maximumTrackTintColor, 0.9),
      haloColor: withAlpha(thumbTintColor, 0.22),
    }),
    [maximumTrackTintColor, thumbTintColor]
  );

  const thumbHaloOpacity = pressAnim.interpolate({ inputRange: [0, 1], outputRange: [0, 1] });

  return (
    <View
      style={[styles.container, style]}
      onLayout={(e) => {
        widthRef.current = e.nativeEvent.layout.width;
      }}
      {...panResponder.panHandlers}
    >
      {/* Rounded iOS Track */}
      <View style={[styles.trackLine, { backgroundColor: trackBg }]} pointerEvents="none" />

      {/* Active Fill */}
      <View style={[styles.fillClip, { width: leftOffset }]} pointerEvents="none">
        <View style={[styles.fillCore, { backgroundColor: minimumTrackTintColor }]} />
      </View>

      {/* Elevated Circular iOS Thumb (click-through so PanResponder measures against full track) */}
      <View style={[styles.thumbAnchor, { left: leftOffset }]} pointerEvents="none">
        <Animated.View
          style={[styles.thumbHalo, { backgroundColor: haloColor, opacity: thumbHaloOpacity }]}
        />
        <Animated.View
          style={[
            styles.thumbKnob,
            {
              borderColor: withAlpha(thumbTintColor, 0.28),
              transform: [{ scale: thumbScale }],
            },
          ]}
        >
          <View style={[styles.thumbCenterDot, { backgroundColor: thumbTintColor }]} />
        </Animated.View>
      </View>
    </View>
  );
};

export const CustomSlider = React.memo(CustomSliderImpl);

const styles = StyleSheet.create({
  container: {
    height: 36,
    justifyContent: 'center',
    width: '100%',
    position: 'relative',
  },
  trackLine: {
    height: 6,
    borderRadius: 3,
    width: '100%',
  },
  fillClip: {
    position: 'absolute',
    left: 0,
    height: '100%',
    justifyContent: 'center',
  },
  fillCore: {
    height: 6,
    borderRadius: 3,
    width: '100%',
  },
  thumbAnchor: {
    position: 'absolute',
    width: 0,
    height: '100%',
    alignItems: 'center',
    justifyContent: 'center',
  },
  thumbHalo: {
    position: 'absolute',
    width: 36,
    height: 36,
    borderRadius: 18,
  },
  thumbKnob: {
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: '#FFFFFF',
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.22,
    shadowRadius: 5,
    elevation: 4,
  },
  thumbCenterDot: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
  },
});
