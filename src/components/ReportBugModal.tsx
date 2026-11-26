import React, { useState } from 'react';
import {
  Modal,
  View,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  ScrollView,
  Share,
  Linking,
  Alert,
  Platform,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { FontAwesome } from '@expo/vector-icons';
import { getTheme, radius, spacing } from '../theme/tokens';
import { useResolvedThemeMode } from '../theme/useResolvedThemeMode';
import { useEVStore } from '../store/useEVStore';
import { appTranslations } from '../i18n/translations';

interface ReportBugModalProps {
  visible: boolean;
  onClose: () => void;
}

const CATEGORIES = [
  { id: 'bug', label: 'Bug' },
  { id: 'range', label: 'Range Accuracy' },
  { id: 'charger', label: 'Charger Data' },
  { id: 'idea', label: 'Suggestion' },
] as const;

export const ReportBugModal: React.FC<ReportBugModalProps> = ({ visible, onClose }) => {
  const themeMode = useResolvedThemeMode();
  const t = getTheme(themeMode);

  const activeVehicle = useEVStore((s) => s.activeVehicle);
  const currentSoC = useEVStore((s) => s.currentSoC);
  const drivingMode = useEVStore((s) => s.drivingMode);
  const weatherSnapshot = useEVStore((s) => s.weatherSnapshot);
  const language = useEVStore((s) => s.language);
  const str = appTranslations[language].bug;

  const [category, setCategory] = useState<(typeof CATEGORIES)[number]['id']>('bug');
  const [details, setDetails] = useState('');

  const buildReportBody = () => {
    const catLabel = CATEGORIES.find((c) => c.id === category)?.label ?? category;
    const weatherText = weatherSnapshot
      ? `${weatherSnapshot.temperatureC}°C (${weatherSnapshot.conditionLabel}, x${weatherSnapshot.rangeMultiplier})`
      : 'Standard';
    return [
      `Kilow v1.0.0-beta.2 Feedback (${catLabel})`,
      `Platform: ${Platform.OS} ${Platform.Version}`,
      `Vehicle: ${activeVehicle.brand} ${activeVehicle.modelName} (${activeVehicle.batteryCapacityKWh} kWh)`,
      `Telemetry: SoC ${currentSoC}% · Mode ${drivingMode} · Weather ${weatherText}`,
      ``,
      `Details:`,
      details.trim() || '(No details entered)',
    ].join('\n');
  };

  const handleShareReport = async () => {
    if (!details.trim()) {
      Alert.alert('Add details', 'Please briefly describe the issue or feedback before sending.');
      return;
    }
    try {
      await Share.share({
        title: 'Kilow Beta Feedback',
        message: buildReportBody(),
      });
      setDetails('');
      onClose();
    } catch {
      // ignore cancelled share
    }
  };

  const handleEmailReport = async () => {
    if (!details.trim()) {
      Alert.alert('Add details', 'Please briefly describe the issue or feedback before sending.');
      return;
    }
    const catLabel = CATEGORIES.find((c) => c.id === category)?.label ?? category;
    const url = `mailto:?subject=${encodeURIComponent(`[Kilow Beta] ${catLabel}`)}&body=${encodeURIComponent(
      buildReportBody()
    )}`;
    try {
      await Linking.openURL(url);
      setDetails('');
      onClose();
    } catch {
      Alert.alert('Email unavailable', 'Use "Share / Copy Report" to send via LINE or Notes.');
    }
  };

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <SafeAreaView style={[styles.root, { backgroundColor: t.bg }]} edges={['top', 'bottom', 'left', 'right']}>
        <View style={[styles.header, { borderBottomColor: t.borderSubtle }]}>
          <View style={styles.headerLeft}>
            <View style={[styles.iconBadge, { backgroundColor: t.brandDim }]}>
              <FontAwesome name="bug" size={14} color={t.brand} />
            </View>
            <View>
              <Text style={[styles.title, { color: t.textPrimary }]}>{str.title}</Text>
              <Text style={[styles.sub, { color: t.textTertiary }]}>Kilow v1.0.0-beta.2</Text>
            </View>
          </View>
          <TouchableOpacity onPress={onClose} style={[styles.closeBtn, { backgroundColor: t.surfaceRaised }]}>
            <FontAwesome name="close" size={14} color={t.textSecondary} />
          </TouchableOpacity>
        </View>

        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          <Text style={[styles.sectionLabel, { color: t.textTertiary }]}>{str.category}</Text>
          <View style={styles.chipRow}>
            {CATEGORIES.map((c) => {
              const active = category === c.id;
              return (
                <TouchableOpacity
                  key={c.id}
                  onPress={() => setCategory(c.id)}
                  style={[
                    styles.chip,
                    {
                      backgroundColor: active ? t.brand : t.surfaceRaised,
                      borderColor: active ? t.brand : t.borderSubtle,
                    },
                  ]}
                >
                  <Text style={[styles.chipText, { color: active ? '#FFFFFF' : t.textSecondary }]}>
                    {str.categories[c.id]}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>

          <Text style={[styles.sectionLabel, { color: t.textTertiary, marginTop: 18 }]}>
            {str.whatHappened}
          </Text>
          <TextInput
            style={[
              styles.input,
              {
                backgroundColor: t.surfaceRaised,
                borderColor: t.borderSubtle,
                color: t.textPrimary,
              },
            ]}
            multiline
            numberOfLines={5}
            textAlignVertical="top"
            placeholder={str.placeholder}
            placeholderTextColor={t.textTertiary}
            value={details}
            onChangeText={setDetails}
          />

          <View style={[styles.diagCard, { backgroundColor: t.surfaceRaised, borderColor: t.borderSubtle }]}>
            <Text style={[styles.diagTitle, { color: t.textSecondary }]}>{str.diagnostics}</Text>
            <Text style={[styles.diagText, { color: t.textTertiary }]}>
              {activeVehicle.brand} {activeVehicle.modelName} · {currentSoC}% SoC · {drivingMode}
              {weatherSnapshot ? ` · ${weatherSnapshot.temperatureC}°C ${weatherSnapshot.conditionLabel}` : ''}
            </Text>
          </View>

          <TouchableOpacity
            onPress={handleShareReport}
            activeOpacity={0.85}
            style={[styles.primaryBtn, { backgroundColor: t.brand }]}
          >
            <FontAwesome name="share-square-o" size={15} color="#FFFFFF" />
            <Text style={styles.primaryBtnText}>{str.shareCopy}</Text>
          </TouchableOpacity>

          <TouchableOpacity
            onPress={handleEmailReport}
            activeOpacity={0.85}
            style={[styles.secondaryBtn, { backgroundColor: t.surfaceRaised, borderColor: t.borderSubtle }]}
          >
            <FontAwesome name="envelope-o" size={14} color={t.textPrimary} />
            <Text style={[styles.secondaryBtnText, { color: t.textPrimary }]}>{str.sendEmail}</Text>
          </TouchableOpacity>
        </ScrollView>
      </SafeAreaView>
    </Modal>
  );
};

const styles = StyleSheet.create({
  root: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    borderBottomWidth: 1,
  },
  headerLeft: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  iconBadge: {
    width: 34,
    height: 34,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: { fontSize: 16, fontWeight: '700' },
  sub: { fontSize: 12, fontWeight: '500' },
  closeBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  content: { padding: spacing.lg },
  sectionLabel: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.8,
    marginBottom: 8,
  },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: radius.pill,
    borderWidth: 1,
  },
  chipText: { fontSize: 13, fontWeight: '700' },
  input: {
    borderWidth: 1,
    borderRadius: radius.md,
    padding: 14,
    minHeight: 120,
    fontSize: 14,
  },
  diagCard: {
    marginTop: 16,
    padding: 12,
    borderRadius: radius.md,
    borderWidth: 1,
  },
  diagTitle: { fontSize: 12, fontWeight: '700', marginBottom: 3 },
  diagText: { fontSize: 12 },
  primaryBtn: {
    marginTop: 20,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 14,
    borderRadius: radius.pill,
  },
  primaryBtnText: { color: '#FFFFFF', fontSize: 15, fontWeight: '700' },
  secondaryBtn: {
    marginTop: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 13,
    borderRadius: radius.pill,
    borderWidth: 1,
  },
  secondaryBtnText: { fontSize: 14, fontWeight: '700' },
});
