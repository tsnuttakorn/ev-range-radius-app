import React from 'react';
import {
  Modal,
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  ScrollView,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { FontAwesome } from '@expo/vector-icons';
import { getTheme, radius, spacing } from '../theme/tokens';
import { useResolvedThemeMode } from '../theme/useResolvedThemeMode';
import { useEVStore } from '../store/useEVStore';
import { KapyMascotView } from './KapyMascotView';

interface SettingsModalProps {
  visible: boolean;
  onClose: () => void;
  onOpenReportBug: () => void;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  visible,
  onClose,
  onOpenReportBug,
}) => {
  const themeMode = useResolvedThemeMode();
  const t = getTheme(themeMode);

  const themePreference = useEVStore((s) => s.themeMode);
  const toggleThemeMode = useEVStore((s) => s.toggleThemeMode);
  const language = useEVStore((s) => s.language);
  const setLanguage = useEVStore((s) => s.setLanguage);

  const isTh = language === 'th';

  const setTheme = (target: 'light' | 'dark' | 'system') => {
    // Cycle via store if needed or set directly through Zustand setState
    if (themePreference !== target) {
      useEVStore.setState({ themeMode: target });
    }
  };

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={onClose}
    >
      <SafeAreaView style={[styles.root, { backgroundColor: t.bg }]} edges={['top', 'bottom', 'left', 'right']}>
        <View style={[styles.header, { borderBottomColor: t.borderSubtle }]}>
          <View style={styles.headerLeft}>
            <View style={[styles.iconBadge, { backgroundColor: t.brandDim }]}>
              <FontAwesome name="cog" size={15} color={t.brand} />
            </View>
            <View>
              <Text style={[styles.title, { color: t.textPrimary }]}>
                {isTh ? 'ตั้งค่าแอป' : 'Settings'}
              </Text>
              <Text style={[styles.sub, { color: t.textTertiary }]}>Kapy v1.0.0-beta.2</Text>
            </View>
          </View>
          <TouchableOpacity
            onPress={onClose}
            style={[styles.closeBtn, { backgroundColor: t.surfaceRaised }]}
          >
            <FontAwesome name="close" size={14} color={t.textSecondary} />
          </TouchableOpacity>
        </View>

        <ScrollView contentContainerStyle={styles.content}>
          {/* Language */}
          <Text style={[styles.sectionLabel, { color: t.textTertiary }]}>
            {isTh ? 'ภาษา (LANGUAGE)' : 'LANGUAGE'}
          </Text>
          <View style={[styles.card, { backgroundColor: t.surfaceRaised, borderColor: t.borderSubtle }]}>
            <View style={styles.segmented}>
              {(
                [
                  { id: 'en', label: 'English' },
                  { id: 'th', label: 'ภาษาไทย' },
                ] as const
              ).map((item) => {
                const active = language === item.id;
                return (
                  <TouchableOpacity
                    key={item.id}
                    onPress={() => setLanguage(item.id)}
                    style={[
                      styles.segBtn,
                      active && { backgroundColor: t.brand },
                    ]}
                  >
                    <Text style={[styles.segText, { color: active ? '#FFFFFF' : t.textSecondary }]}>
                      {item.label}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>
          </View>

          {/* Appearance / Theme */}
          <Text style={[styles.sectionLabel, { color: t.textTertiary, marginTop: 20 }]}>
            {isTh ? 'ธีมสีหน้าจอ (APPEARANCE)' : 'APPEARANCE'}
          </Text>
          <View style={[styles.card, { backgroundColor: t.surfaceRaised, borderColor: t.borderSubtle }]}>
            <View style={styles.segmented}>
              {(
                [
                  { id: 'system', label: isTh ? 'ตามระบบ' : 'System', icon: 'adjust' as const },
                  { id: 'light', label: isTh ? 'สว่าง' : 'Light', icon: 'sun-o' as const },
                  { id: 'dark', label: isTh ? 'มืด' : 'Dark', icon: 'moon-o' as const },
                ] as const
              ).map((item) => {
                const active = themePreference === item.id;
                return (
                  <TouchableOpacity
                    key={item.id}
                    onPress={() => setTheme(item.id)}
                    style={[
                      styles.segBtn,
                      active && { backgroundColor: t.brand },
                    ]}
                  >
                    <FontAwesome
                      name={item.icon}
                      size={12}
                      color={active ? '#FFFFFF' : t.textSecondary}
                      style={{ marginRight: 5 }}
                    />
                    <Text style={[styles.segText, { color: active ? '#FFFFFF' : t.textSecondary }]}>
                      {item.label}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>
            <TouchableOpacity onPress={toggleThemeMode} style={{ height: 0, width: 0, opacity: 0 }} />
          </View>

          {/* Feedback & Support */}
          <Text style={[styles.sectionLabel, { color: t.textTertiary, marginTop: 20 }]}>
            {isTh ? 'ช่วยเหลือและแจ้งปัญหา (SUPPORT)' : 'FEEDBACK & SUPPORT'}
          </Text>
          <TouchableOpacity
            onPress={() => {
              onClose();
              setTimeout(onOpenReportBug, 220);
            }}
            activeOpacity={0.8}
            style={[styles.actionRow, { backgroundColor: t.surfaceRaised, borderColor: t.borderSubtle }]}
          >
            <View style={[styles.actionIcon, { backgroundColor: t.indigoDim }]}>
              <FontAwesome name="bug" size={14} color="#FF8ABF" />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={[styles.actionTitle, { color: t.textPrimary }]}>
                {isTh ? 'แจ้งปัญหา & ส่งฟีดแบ็ก' : 'Report Bug & Feedback'}
              </Text>
              <Text style={[styles.actionSub, { color: t.textTertiary }]}>
                {isTh
                  ? 'ส่งรายงานพร้อมข้อมูลรถและสภาพอากาศอัตโนมัติ'
                  : 'Send diagnostics, range notes, or feature ideas'}
              </Text>
            </View>
            <FontAwesome name="chevron-right" size={12} color={t.textTertiary} />
          </TouchableOpacity>

          <View
            style={[
              styles.card,
              {
                backgroundColor: t.surfaceRaised,
                borderColor: t.borderSubtle,
                flexDirection: 'row',
                alignItems: 'center',
                gap: 12,
                marginTop: 8,
              },
            ]}
          >
            <KapyMascotView size={48} />
            <View style={{ flex: 1 }}>
              <Text style={[styles.actionTitle, { color: t.textPrimary }]}>
                Kapy EV Companion
              </Text>
              <Text style={[styles.actionSub, { color: t.textTertiary }]}>
                {isTh
                  ? 'ชิลๆ ทุกเส้นทาง ไม่ต้องลุ้นแบตหมดกลางทาง'
                  : 'Chill range & charging companion for every trip'}
              </Text>
            </View>
          </View>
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
  card: {
    borderRadius: radius.lg,
    borderWidth: 1,
    padding: 6,
  },
  segmented: {
    flexDirection: 'row',
    gap: 6,
  },
  segBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 10,
    borderRadius: radius.md,
  },
  segText: { fontSize: 13, fontWeight: '700' },
  actionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 14,
    borderRadius: radius.lg,
    borderWidth: 1,
  },
  actionIcon: {
    width: 36,
    height: 36,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  actionTitle: { fontSize: 14.5, fontWeight: '700' },
  actionSub: { fontSize: 12, marginTop: 2 },
});
