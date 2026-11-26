import React, { useEffect } from 'react';
import { LogBox, Text, TextInput } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { useFonts } from 'expo-font';
import {
  PlusJakartaSans_500Medium,
  PlusJakartaSans_700Bold,
} from '@expo-google-fonts/plus-jakarta-sans';
import {
  NotoSansThai_500Medium,
  NotoSansThai_700Bold,
} from '@expo-google-fonts/noto-sans-thai';
import HomeScreen from './src/screens/HomeScreen';
import { LocationPermissionGate } from './src/screens/LocationPermissionGate';
import { AnimatedLaunchScreen } from './src/components/AnimatedLaunchScreen';
import { OnboardingGuideModal } from './src/components/OnboardingGuideModal';
import { useEVStore } from './src/store/useEVStore';

LogBox.ignoreAllLogs(true);

export default function App() {
  const language = useEVStore((s) => s.language);
  const [fontsLoaded] = useFonts({
    PlusJakartaSans_500Medium,
    PlusJakartaSans_700Bold,
    NotoSansThai_500Medium,
    NotoSansThai_700Bold,
  });

  useEffect(() => {
    if (!fontsLoaded) return;
    const family =
      language === 'th' ? 'NotoSansThai_500Medium' : 'PlusJakartaSans_500Medium';
    const textAny = Text as unknown as { defaultProps?: { style?: unknown } };
    const inputAny = TextInput as unknown as { defaultProps?: { style?: unknown } };
    textAny.defaultProps = {
      ...(textAny.defaultProps || {}),
      style: [{ fontFamily: family }, textAny.defaultProps?.style],
    };
    inputAny.defaultProps = {
      ...(inputAny.defaultProps || {}),
      style: [{ fontFamily: family }, inputAny.defaultProps?.style],
    };
  }, [fontsLoaded, language]);

  return (
    <SafeAreaProvider>
      <LocationPermissionGate>
        <HomeScreen />
      </LocationPermissionGate>
      <OnboardingGuideModal />
      <AnimatedLaunchScreen />
    </SafeAreaProvider>
  );
}
