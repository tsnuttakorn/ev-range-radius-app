import React, { useEffect, useRef, useState } from 'react';
import {
  Animated,
  Easing,
  Modal,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { FontAwesome } from '@expo/vector-icons';
import { getTheme, radius } from '../theme/tokens';
import { useResolvedThemeMode } from '../theme/useResolvedThemeMode';
import { useEVStore } from '../store/useEVStore';
import { appTranslations } from '../i18n/translations';
import { KapyMascotView } from './KapyMascotView';

interface GuideStep {
  icon: React.ComponentProps<typeof FontAwesome>['name'];
  badgeIcon: React.ComponentProps<typeof FontAwesome>['name'];
  title: string;
  subtitle: string;
  accentBgLight: string;
}

const STEPS: GuideStep[] = [
  {
    icon: 'compass',
    badgeIcon: 'bolt',
    title: 'See Your True\nEV Range',
    subtitle:
      'Live road-network radius calibrated to your EV, driving mode (City, Mixed, Highway), and A/C usage.',
    accentBgLight: '#0042CC',
  },
  {
    icon: 'map-signs',
    badgeIcon: 'plug',
    title: 'Plan Trips\nWithout Anxiety',
    subtitle:
      'Search any destination or long-press the map to compare routes with same-lane DC fast chargers.',
    accentBgLight: '#0042CC',
  },
  {
    icon: 'dashboard',
    badgeIcon: 'location-arrow',
    title: 'Glanceable\nLive Telemetry',
    subtitle:
      'Swipe the bottom sheet up or down anytime, track stops on Dynamic Island, or switch to Car Mode.',
    accentBgLight: '#0042CC',
  },
];

export const OnboardingGuideModal: React.FC = () => {
  const hasCompletedOnboarding = useEVStore((s) => s.hasCompletedOnboarding);
  const completeOnboarding = useEVStore((s) => s.completeOnboarding);
  const language = useEVStore((s) => s.language);
  const setLanguage = useEVStore((s) => s.setLanguage);
  const str = appTranslations[language].onboarding;
  const themeMode = useResolvedThemeMode();
  const t = getTheme(themeMode);
  const isLight = themeMode === 'light';

  const [stepIndex, setStepIndex] = useState(0);
  const floatAnim = useRef(new Animated.Value(0)).current;
  const contentAnim = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    if (hasCompletedOnboarding) return;
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(floatAnim, {
          toValue: 1,
          duration: 1800,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: true,
        }),
        Animated.timing(floatAnim, {
          toValue: 0,
          duration: 1800,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: true,
        }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [hasCompletedOnboarding, floatAnim]);

  const animateStepTransition = (nextIndex: number) => {
    Animated.timing(contentAnim, {
      toValue: 0,
      duration: 140,
      useNativeDriver: true,
    }).start(() => {
      setStepIndex(nextIndex);
      Animated.timing(contentAnim, {
        toValue: 1,
        duration: 240,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }).start();
    });
  };

  if (hasCompletedOnboarding) return null;

  const step = STEPS[stepIndex];
  const isLast = stepIndex === STEPS.length - 1;

  const handleNext = () => {
    if (isLast) {
      completeOnboarding();
    } else {
      animateStepTransition(stepIndex + 1);
    }
  };

  const floatY = floatAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [0, -8],
  });

  return (
    <Modal visible animationType="fade" presentationStyle="fullScreen">
      <SafeAreaView
        style={[styles.root, { backgroundColor: t.bg }]}
        edges={['top', 'bottom', 'left', 'right']}
      >
        {/* Top Bar with Language Selector + Skip */}
        <View style={styles.topRow}>
          <View style={[styles.brandChip, { backgroundColor: t.surfaceSunken }]}>
            <FontAwesome name="bolt" size={12} color="#FF8ABF" />
            <Text style={[styles.brandChipText, { color: t.textPrimary }]}>Kapy</Text>
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <View style={[styles.langPill, { backgroundColor: t.surfaceSunken }]}>
              <TouchableOpacity
                onPress={() => setLanguage('en')}
                style={[styles.langBtn, language === 'en' && { backgroundColor: t.brand }]}
              >
                <Text style={[styles.langBtnText, { color: language === 'en' ? '#FFFFFF' : t.textSecondary }]}>
                  EN
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() => setLanguage('th')}
                style={[styles.langBtn, language === 'th' && { backgroundColor: t.brand }]}
              >
                <Text style={[styles.langBtnText, { color: language === 'th' ? '#FFFFFF' : t.textSecondary }]}>
                  ไทย
                </Text>
              </TouchableOpacity>
            </View>
            <TouchableOpacity
              onPress={completeOnboarding}
              style={[styles.skipBtn, { backgroundColor: t.surfaceSunken }]}
              activeOpacity={0.75}
            >
              <Text style={[styles.skipText, { color: t.textSecondary }]}>{str.skip}</Text>
            </TouchableOpacity>
          </View>
        </View>

        {/* Animated Center Illustration + Copy */}
        <Animated.View
          style={[
            styles.centerBody,
            {
              opacity: contentAnim,
              transform: [
                {
                  translateY: contentAnim.interpolate({
                    inputRange: [0, 1],
                    outputRange: [10, 0],
                  }),
                },
              ],
            },
          ]}
        >
          <Animated.View
            style={[
              styles.heroCircle,
              {
                backgroundColor: isLight ? step.accentBgLight : t.surfaceRaised,
                transform: [{ translateY: floatY }],
              },
            ]}
          >
            <View style={[styles.heroInnerRing, { borderColor: 'rgba(255, 255, 255, 0.22)' }]}>
              <FontAwesome name={step.icon} size={52} color="#FFFFFF" />
            </View>
            <View style={[styles.pinkBadge, { backgroundColor: '#FF8ABF' }]}>
              <FontAwesome name={step.badgeIcon} size={16} color="#000000" />
            </View>
            <View style={{ position: 'absolute', bottom: -8, left: -12 }}>
              <KapyMascotView size={50} />
            </View>
          </Animated.View>

          <Text style={[styles.title, { color: t.textPrimary }]}>{str.steps[stepIndex]?.title ?? step.title}</Text>
          <Text style={[styles.subtitle, { color: t.textSecondary }]}>{str.steps[stepIndex]?.subtitle ?? step.subtitle}</Text>
        </Animated.View>

        {/* Bottom Dots & CTA */}
        <View style={styles.bottomBar}>
          <View style={styles.dotsRow}>
            {STEPS.map((_, idx) => {
              const active = idx === stepIndex;
              return (
                <View
                  key={idx}
                  style={[
                    styles.dot,
                    {
                      width: active ? 24 : 8,
                      backgroundColor: active ? t.brand : t.border,
                    },
                  ]}
                />
              );
            })}
          </View>

          <TouchableOpacity
            activeOpacity={0.88}
            onPress={handleNext}
            style={[
              styles.ctaButton,
              { backgroundColor: isLight ? '#000000' : t.brand },
            ]}
          >
            <Text style={styles.ctaText}>{isLast ? str.getStarted : str.continue}</Text>
            <FontAwesome name="arrow-right" size={14} color="#FFFFFF" />
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    </Modal>
  );
};

const styles = StyleSheet.create({
  root: {
    flex: 1,
    paddingHorizontal: 24,
    justifyContent: 'space-between',
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: 8,
  },
  brandChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: radius.pill,
  },
  brandChipText: {
    fontSize: 13,
    fontWeight: '700',
  },
  skipBtn: {
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: radius.pill,
  },
  skipText: {
    fontSize: 13,
    fontWeight: '600',
  },
  langPill: {
    flexDirection: 'row',
    padding: 3,
    borderRadius: radius.pill,
  },
  langBtn: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: radius.pill,
  },
  langBtnText: {
    fontSize: 12,
    fontWeight: '700',
  },
  centerBody: {
    alignItems: 'center',
    paddingHorizontal: 8,
  },
  heroCircle: {
    width: 176,
    height: 176,
    borderRadius: 88,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 34,
    position: 'relative',
  },
  heroInnerRing: {
    width: 134,
    height: 134,
    borderRadius: 67,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pinkBadge: {
    position: 'absolute',
    bottom: 6,
    right: 6,
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: {
    fontSize: 30,
    fontWeight: '800',
    letterSpacing: -0.6,
    textAlign: 'center',
    lineHeight: 36,
  },
  subtitle: {
    fontSize: 15,
    fontWeight: '500',
    textAlign: 'center',
    lineHeight: 22,
    marginTop: 14,
    maxWidth: 310,
  },
  bottomBar: {
    paddingBottom: 16,
    gap: 20,
  },
  dotsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  dot: {
    height: 8,
    borderRadius: 4,
  },
  ctaButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 24,
    paddingVertical: 18,
    borderRadius: 18,
  },
  ctaText: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '700',
  },
});
