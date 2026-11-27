import React, { useEffect, useRef, useState } from 'react';
import { Animated, Easing, StyleSheet, Text, View } from 'react-native';
import { getTheme } from '../theme/tokens';
import { useResolvedThemeMode } from '../theme/useResolvedThemeMode';
import { KapyMascotView } from './KapyMascotView';

/**
 * Serene, airline-inspired animated launch overlay that seamlessly takes over from the native
 * iOS SplashScreen.storyboard, plays a graceful ripple + wordmark reveal, and cross-fades
 * smoothly into the live map.
 */
export const AnimatedLaunchScreen: React.FC = () => {
  const [visible, setVisible] = useState(true);
  const themeMode = useResolvedThemeMode();
  const t = getTheme(themeMode);

  const logoScale = useRef(new Animated.Value(0.92)).current;
  const rippleScale = useRef(new Animated.Value(0.85)).current;
  const rippleOpacity = useRef(new Animated.Value(0.45)).current;
  const textOpacity = useRef(new Animated.Value(0)).current;
  const textTranslateY = useRef(new Animated.Value(12)).current;
  const progressScale = useRef(new Animated.Value(0)).current;
  const containerOpacity = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    const easeOut = Easing.bezier(0.22, 1, 0.36, 1);

    Animated.parallel([
      Animated.timing(logoScale, {
        toValue: 1,
        duration: 650,
        easing: easeOut,
        useNativeDriver: true,
      }),
      Animated.timing(rippleScale, {
        toValue: 1.85,
        duration: 1200,
        easing: easeOut,
        useNativeDriver: true,
      }),
      Animated.timing(rippleOpacity, {
        toValue: 0,
        duration: 1200,
        easing: Easing.out(Easing.quad),
        useNativeDriver: true,
      }),
      Animated.sequence([
        Animated.delay(180),
        Animated.parallel([
          Animated.timing(textOpacity, {
            toValue: 1,
            duration: 520,
            easing: easeOut,
            useNativeDriver: true,
          }),
          Animated.timing(textTranslateY, {
            toValue: 0,
            duration: 520,
            easing: easeOut,
            useNativeDriver: true,
          }),
        ]),
      ]),
      Animated.timing(progressScale, {
        toValue: 1,
        duration: 1350,
        easing: easeOut,
        useNativeDriver: true,
      }),
    ]).start();

    const exitTimer = setTimeout(() => {
      Animated.timing(containerOpacity, {
        toValue: 0,
        duration: 420,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }).start(() => setVisible(false));
    }, 1450);

    return () => clearTimeout(exitTimer);
  }, [
    logoScale,
    rippleScale,
    rippleOpacity,
    textOpacity,
    textTranslateY,
    progressScale,
    containerOpacity,
  ]);

  if (!visible) return null;

  return (
    <Animated.View
      pointerEvents="none"
      style={[
        styles.overlay,
        { backgroundColor: t.bg, opacity: containerOpacity },
      ]}
    >
      <View style={styles.centerStage}>
        <Animated.View
          style={[
            styles.rippleRing,
            {
              borderColor: t.brand,
              opacity: rippleOpacity,
              transform: [{ scale: rippleScale }],
            },
          ]}
        />
        <Animated.Image
          source={require('../../assets/splash-icon.png')}
          style={[styles.logo, { transform: [{ scale: logoScale }] }]}
          resizeMode="contain"
        />
      </View>

      <Animated.View
        style={[
          styles.wordmarkWrap,
          {
            opacity: textOpacity,
            transform: [{ translateY: textTranslateY }],
          },
        ]}
      >
        <View style={{ marginBottom: 8 }}>
          <KapyMascotView size={54} />
        </View>
        <Text style={[styles.title, { color: t.textPrimary }]}>Kapy</Text>
        <Text style={[styles.subtitle, { color: t.textTertiary }]}>
          INTELLIGENT ROUTE &amp; CHARGING
        </Text>
      </Animated.View>

      <View style={[styles.progressTrack, { backgroundColor: t.surfaceSunken }]}>
        <Animated.View
          style={[
            styles.progressFill,
            {
              backgroundColor: t.brand,
              transform: [{ scaleX: progressScale }],
            },
          ]}
        />
        <View style={[styles.progressDot, { backgroundColor: '#FF8ABF' }]} />
      </View>
    </Animated.View>
  );
};

const styles = StyleSheet.create({
  overlay: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 9999,
  },
  centerStage: {
    width: 120,
    height: 120,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rippleRing: {
    position: 'absolute',
    width: 100,
    height: 100,
    borderRadius: 50,
    borderWidth: 2,
  },
  logo: {
    width: 100,
    height: 100,
  },
  wordmarkWrap: {
    alignItems: 'center',
    marginTop: 22,
  },
  title: {
    fontSize: 24,
    fontWeight: '700',
    letterSpacing: -0.5,
  },
  subtitle: {
    fontSize: 10.5,
    fontWeight: '700',
    letterSpacing: 2.2,
    marginTop: 6,
  },
  progressTrack: {
    position: 'absolute',
    bottom: 64,
    width: 120,
    height: 3,
    borderRadius: 2,
    overflow: 'hidden',
    flexDirection: 'row',
    alignItems: 'center',
  },
  progressFill: {
    flex: 1,
    height: '100%',
    borderRadius: 2,
  },
  progressDot: {
    width: 6,
    height: '100%',
    borderRadius: 2,
  },
});
