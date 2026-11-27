import React, { useEffect, useRef } from 'react';
import { Animated, Easing, StyleSheet, View } from 'react-native';
import { FontAwesome } from '@expo/vector-icons';

interface KapyMascotViewProps {
  /** Base width/height of the mascot in dp (scales proportionally). Defaults to 72. */
  size?: number;
  /** Enables subtle float + eye blink animation. Defaults to true. */
  animated?: boolean;
}

/**
 * Pure React Native vector-style Kapy Capybara mascot with yuzu tangerine,
 * blinking eyes, rosy cheeks, and cobalt-pink EV collar badge.
 * Uses zero native SVG dependencies so it renders identically on iOS, Android, and Web.
 */
export const KapyMascotView: React.FC<KapyMascotViewProps> = ({
  size = 72,
  animated = true,
}) => {
  const floatAnim = useRef(new Animated.Value(0)).current;
  const blinkAnim = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    if (!animated) return;
    const floatLoop = Animated.loop(
      Animated.sequence([
        Animated.timing(floatAnim, {
          toValue: -3.5,
          duration: 1600,
          easing: Easing.inOut(Easing.quad),
          useNativeDriver: true,
        }),
        Animated.timing(floatAnim, {
          toValue: 0,
          duration: 1600,
          easing: Easing.inOut(Easing.quad),
          useNativeDriver: true,
        }),
      ])
    );

    const blinkLoop = Animated.loop(
      Animated.sequence([
        Animated.delay(3400),
        Animated.timing(blinkAnim, {
          toValue: 0.12,
          duration: 90,
          useNativeDriver: true,
        }),
        Animated.timing(blinkAnim, {
          toValue: 1,
          duration: 110,
          useNativeDriver: true,
        }),
      ])
    );

    floatLoop.start();
    blinkLoop.start();
    return () => {
      floatLoop.stop();
      blinkLoop.stop();
    };
  }, [animated, blinkAnim, floatAnim]);

  const s = size / 72;

  return (
    <Animated.View
      style={[
        styles.root,
        {
          width: 72 * s,
          height: 70 * s,
          transform: [{ translateY: floatAnim }],
        },
      ]}
    >
      {/* Soft ground shadow */}
      <View
        style={[
          styles.shadow,
          {
            width: 46 * s,
            height: 7 * s,
            borderRadius: 4 * s,
            bottom: 0,
          },
        ]}
      />

      {/* Chubby body */}
      <View
        style={[
          styles.body,
          {
            width: 48 * s,
            height: 30 * s,
            borderRadius: 15 * s,
            bottom: 3 * s,
          },
        ]}
      >
        <View
          style={[
            styles.belly,
            {
              width: 28 * s,
              height: 16 * s,
              borderRadius: 8 * s,
              bottom: 3 * s,
            },
          ]}
        />
      </View>

      {/* Paws */}
      <View
        style={[
          styles.paw,
          { width: 10 * s, height: 6 * s, borderRadius: 3 * s, bottom: 2 * s, left: 17 * s },
        ]}
      />
      <View
        style={[
          styles.paw,
          { width: 10 * s, height: 6 * s, borderRadius: 3 * s, bottom: 2 * s, right: 17 * s },
        ]}
      />

      {/* Ears */}
      <View
        style={[
          styles.ear,
          {
            width: 11 * s,
            height: 9 * s,
            borderRadius: 5 * s,
            top: 15 * s,
            left: 14 * s,
            transform: [{ rotate: '-20deg' }],
          },
        ]}
      />
      <View
        style={[
          styles.ear,
          {
            width: 11 * s,
            height: 9 * s,
            borderRadius: 5 * s,
            top: 15 * s,
            right: 14 * s,
            transform: [{ rotate: '20deg' }],
          },
        ]}
      />

      {/* Head */}
      <View
        style={[
          styles.head,
          {
            width: 46 * s,
            height: 33 * s,
            borderRadius: 16 * s,
            top: 14 * s,
          },
        ]}
      >
        {/* Eyes */}
        <Animated.View
          style={[
            styles.eye,
            {
              width: 4.5 * s,
              height: 4.8 * s,
              borderRadius: 2.5 * s,
              top: 10 * s,
              left: 10 * s,
              transform: [{ scaleY: blinkAnim }],
            },
          ]}
        />
        <Animated.View
          style={[
            styles.eye,
            {
              width: 4.5 * s,
              height: 4.8 * s,
              borderRadius: 2.5 * s,
              top: 10 * s,
              right: 10 * s,
              transform: [{ scaleY: blinkAnim }],
            },
          ]}
        />

        {/* Rosy cheeks */}
        <View
          style={[
            styles.cheek,
            { width: 7 * s, height: 4 * s, borderRadius: 2 * s, top: 16 * s, left: 5 * s },
          ]}
        />
        <View
          style={[
            styles.cheek,
            { width: 7 * s, height: 4 * s, borderRadius: 2 * s, top: 16 * s, right: 5 * s },
          ]}
        />

        {/* Snout + nose */}
        <View
          style={[
            styles.snout,
            { width: 28 * s, height: 15 * s, borderRadius: 7.5 * s, bottom: 2.5 * s },
          ]}
        >
          <View
            style={[
              styles.nose,
              { width: 7.5 * s, height: 4.5 * s, borderRadius: 2.5 * s, top: 3 * s },
            ]}
          />
        </View>
      </View>

      {/* Yuzu tangerine on head */}
      <View
        style={[
          styles.yuzu,
          { width: 13 * s, height: 13 * s, borderRadius: 6.5 * s, top: 4 * s },
        ]}
      >
        <View
          style={[
            styles.yuzuLeaf,
            {
              width: 6 * s,
              height: 3.5 * s,
              borderRadius: 2 * s,
              top: -2.5 * s,
              right: 1 * s,
              transform: [{ rotate: '-20deg' }],
            },
          ]}
        />
      </View>

      {/* Cobalt-blue + pink EV collar badge */}
      <View
        style={[
          styles.collar,
          { width: 16 * s, height: 9 * s, borderRadius: 4.5 * s, bottom: 13 * s },
        ]}
      >
        <FontAwesome name="bolt" size={Math.max(6, Math.round(6.5 * s))} color="#FF8ABF" />
      </View>
    </Animated.View>
  );
};

const styles = StyleSheet.create({
  root: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  shadow: {
    position: 'absolute',
    backgroundColor: 'rgba(0, 66, 204, 0.14)',
  },
  body: {
    position: 'absolute',
    backgroundColor: '#B98352',
    alignItems: 'center',
  },
  belly: {
    position: 'absolute',
    backgroundColor: '#CFA072',
  },
  paw: {
    position: 'absolute',
    backgroundColor: '#9A683B',
  },
  ear: {
    position: 'absolute',
    backgroundColor: '#9A683B',
  },
  head: {
    position: 'absolute',
    backgroundColor: '#C48D5B',
    alignItems: 'center',
  },
  eye: {
    position: 'absolute',
    backgroundColor: '#231710',
  },
  cheek: {
    position: 'absolute',
    backgroundColor: 'rgba(255, 138, 191, 0.55)',
  },
  snout: {
    position: 'absolute',
    backgroundColor: '#A67244',
    alignItems: 'center',
  },
  nose: {
    position: 'absolute',
    backgroundColor: '#3B2416',
  },
  yuzu: {
    position: 'absolute',
    backgroundColor: '#FF9F1C',
  },
  yuzuLeaf: {
    position: 'absolute',
    backgroundColor: '#22C55E',
  },
  collar: {
    position: 'absolute',
    backgroundColor: '#0042CC',
    alignItems: 'center',
    justifyContent: 'center',
  },
});
