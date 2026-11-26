import React, { useCallback, useEffect, useState } from 'react';
import { View, Text, StyleSheet, TouchableOpacity, ActivityIndicator, Image, AppState, Linking } from 'react-native';
import { FontAwesome } from '@expo/vector-icons';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as Location from 'expo-location';
import { getTheme, radius, spacing, elevation } from '../theme/tokens';
import { useResolvedThemeMode } from '../theme/useResolvedThemeMode';
import { useEVStore } from '../store/useEVStore';
import { appTranslations } from '../i18n/translations';

type GateStatus = 'checking' | 'undetermined' | 'requesting' | 'denied' | 'granted';

export const LocationPermissionGate: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const themeMode = useResolvedThemeMode();
  const language = useEVStore((s) => s.language);
  const str = appTranslations[language].location;
  const t = getTheme(themeMode);
  const [status, setStatus] = useState<GateStatus>('checking');

  const checkStatus = useCallback(async () => {
    try {
      const { status: current } = await Location.getForegroundPermissionsAsync();
      setStatus(current === 'granted' ? 'granted' : current === 'denied' ? 'denied' : 'undetermined');
    } catch {
      setStatus('undetermined');
    }
  }, []);

  useEffect(() => {
    checkStatus();
  }, [checkStatus]);

  useEffect(() => {
    if (status !== 'denied') return;
    const subscription = AppState.addEventListener('change', (next) => {
      if (next === 'active') checkStatus();
    });
    return () => subscription.remove();
  }, [status, checkStatus]);

  const handleRequest = async () => {
    setStatus('requesting');
    try {
      const { status: result } = await Location.requestForegroundPermissionsAsync();
      setStatus(result === 'granted' ? 'granted' : 'denied');
    } catch {
      setStatus('denied');
    }
  };

  if (status === 'granted') {
    return <>{children}</>;
  }

  const isChecking = status === 'checking';
  const isDenied = status === 'denied';
  const isRequesting = status === 'requesting';

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: t.bg }]}>
      <View style={styles.content}>
        <View style={[styles.iconFrame, { backgroundColor: t.surface }, elevation(themeMode, 'medium')]}>
          <Image
            source={
              themeMode === 'light'
                ? require('../../assets/icon-light.png')
                : require('../../assets/icon.png')
            }
            style={styles.icon}
            resizeMode="contain"
          />
        </View>

        {isChecking ? (
          <ActivityIndicator size="large" color={t.brand} style={{ marginTop: spacing.xxl }} />
        ) : (
          <View style={[styles.card, { backgroundColor: t.surface, borderColor: t.borderSubtle }, elevation(themeMode, 'soft')]}>
            <View style={[styles.badge, { backgroundColor: isDenied ? t.dangerDim : t.brandDim }]}>
              <FontAwesome name="location-arrow" size={24} color={isDenied ? t.danger : t.brand} />
            </View>

            <Text style={[styles.title, { color: t.textPrimary }]}>
              {isDenied ? str.deniedTitle : str.welcomeTitle}
            </Text>
            <Text style={[styles.description, { color: t.textSecondary }]}>
              {isDenied ? str.deniedBody : str.welcomeBody}
            </Text>

            <TouchableOpacity
              style={[
                styles.primaryButton,
                { backgroundColor: isDenied ? t.info : t.brand },
                elevation(themeMode, 'soft'),
                isRequesting && styles.buttonDisabled,
              ]}
              onPress={isDenied ? () => Linking.openSettings() : handleRequest}
              disabled={isRequesting}
              activeOpacity={0.85}
            >
              {isRequesting ? (
                <ActivityIndicator size="small" color="#ffffff" />
              ) : (
                <>
                  <FontAwesome name={isDenied ? 'external-link' : 'location-arrow'} size={14} color="#ffffff" />
                  <Text style={styles.primaryButtonText}>{isDenied ? str.openSettings : str.allowLocation}</Text>
                </>
              )}
            </TouchableOpacity>

            {isDenied && (
              <TouchableOpacity style={styles.secondaryButton} onPress={checkStatus} activeOpacity={0.7}>
                <Text style={[styles.secondaryButtonText, { color: t.info }]}>I&apos;ve enabled it — check again</Text>
              </TouchableOpacity>
            )}
          </View>
        )}
      </View>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  content: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.xl,
  },
  iconFrame: {
    width: 88,
    height: 88,
    borderRadius: 24,
    overflow: 'hidden',
    marginBottom: spacing.xl,
  },
  icon: {
    width: '100%',
    height: '100%',
  },
  card: {
    width: '100%',
    maxWidth: 380,
    borderRadius: radius.panel,
    borderWidth: 1,
    padding: 24,
    alignItems: 'center',
  },
  badge: {
    width: 56,
    height: 56,
    borderRadius: 28,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: spacing.md,
  },
  title: {
    fontSize: 22,
    fontWeight: '700',
    letterSpacing: -0.4,
    textAlign: 'center',
    marginBottom: spacing.sm,
  },
  description: {
    fontSize: 14,
    fontWeight: '500',
    lineHeight: 21,
    textAlign: 'center',
    marginBottom: spacing.xl,
  },
  primaryButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    paddingVertical: 14,
    paddingHorizontal: spacing.xxl,
    borderRadius: radius.pill,
    width: '100%',
  },
  buttonDisabled: {
    opacity: 0.7,
  },
  primaryButtonText: {
    color: '#ffffff',
    fontSize: 15,
    fontWeight: '700',
  },
  secondaryButton: {
    marginTop: spacing.md,
    paddingVertical: spacing.sm,
  },
  secondaryButtonText: {
    fontSize: 13,
    fontWeight: '600',
  },
});
