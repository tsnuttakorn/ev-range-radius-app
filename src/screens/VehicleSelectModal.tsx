import React, { ComponentRef, useMemo, useRef, useState } from 'react';
import {
  StyleSheet,
  View,
  Text,
  TouchableOpacity,
  TextInput,
  ScrollView,
  KeyboardAvoidingView,
  Platform,
  Alert,
} from 'react-native';
import { FontAwesome } from '@expo/vector-icons';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useShallow } from 'zustand/react/shallow';
import { useEVStore } from '../store/useEVStore';
import { UserEVProfile, RatingStandard, EVPresetModel } from '../types/ev';
import { getTheme, radius, elevation } from '../theme/tokens';
import { useResolvedThemeMode } from '../theme/useResolvedThemeMode';
import {
  PRESET_VEHICLES,
  getCatalogBrands,
  getModelsForBrand,
  presetToUserProfile,
  THAILAND_BRAND_META,
} from '../constants/presetVehicles';
import { RangeCalculator } from '../utils/RangeCalculator';

interface VehicleSelectModalProps {
  onClose: () => void;
}

type ModalView = 'brands' | 'brandDetail' | 'customForm';

const RATING_STANDARDS: RatingStandard[] = ['NEDC', 'WLTP', 'CLTC', 'EPA'];

const CAR_PAINT_COLORS = [
  { name: 'Pastel Pink', hex: '#FF8ABF' },
  { name: 'Cobalt Blue', hex: '#3B7BFF' },
  { name: 'Pearl White', hex: '#F8FAFC' },
  { name: 'Silver', hex: '#94A3B8' },
  { name: 'Obsidian', hex: '#1E293B' },
  { name: 'Crimson', hex: '#EF4444' },
  { name: 'Emerald', hex: '#10B981' },
  { name: 'Copper', hex: '#F59E0B' },
];

/** Computes realistic Thailand mixed driving range (AC on) for quick comparison across standards. */
const estimateRealMixedKm = (preset: EVPresetModel): number =>
  Math.round(RangeCalculator.getEffectiveRangeKm(presetToUserProfile(preset), true, 'MIXED'));

/** Short 2–3 letter monogram for brand badges. */
const getBrandMonogram = (brand: string): string => {
  const clean = brand.replace(/[^A-Za-z0-9 ]/g, '').trim();
  const words = clean.split(/\s+/);
  if (words.length >= 2) {
    return `${words[0][0]}${words[1][0]}`.toUpperCase();
  }
  return clean.slice(0, Math.min(3, clean.length)).toUpperCase();
};

export const VehicleSelectModal: React.FC<VehicleSelectModalProps> = ({ onClose }) => {
  const {
    savedVehicles,
    recentVehicleIds,
    activeVehicle,
    setActiveVehicle,
    addCustomVehicle,
    updateVehicle,
    deleteVehicle,
    vehicleColor,
    setVehicleColor,
  } = useEVStore(
    useShallow((state) => ({
      savedVehicles: state.savedVehicles,
      recentVehicleIds: state.recentVehicleIds,
      activeVehicle: state.activeVehicle,
      setActiveVehicle: state.setActiveVehicle,
      addCustomVehicle: state.addCustomVehicle,
      updateVehicle: state.updateVehicle,
      deleteVehicle: state.deleteVehicle,
      vehicleColor: state.vehicleColor,
      setVehicleColor: state.setVehicleColor,
    }))
  );

  const themeMode = useResolvedThemeMode();
  const t = getTheme(themeMode);
  const scrollRef = useRef<ComponentRef<typeof ScrollView>>(null);

  const [view, setView] = useState<ModalView>('brands');
  const [selectedBrand, setSelectedBrand] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');

  // Custom EV form state
  const [editingVehicleId, setEditingVehicleId] = useState<string | null>(null);
  const [customName, setCustomName] = useState('');
  const [customCapacity, setCustomCapacity] = useState('');
  const [customRange, setCustomRange] = useState('');
  const [customStandard, setCustomStandard] = useState<RatingStandard>('NEDC');
  const [customMaxDcKW, setCustomMaxDcKW] = useState('');
  const [customMaxAcKW, setCustomMaxAcKW] = useState('');

  const isEditing = editingVehicleId !== null;
  const brands = useMemo(() => getCatalogBrands(), []);
  const activePreset = useMemo(
    () => PRESET_VEHICLES.find((p) => p.id === activeVehicle.id),
    [activeVehicle.id]
  );

  const recentVehicles = useMemo(() => {
    const list: UserEVProfile[] = [];
    for (const id of recentVehicleIds) {
      const preset = PRESET_VEHICLES.find((p) => p.id === id);
      if (preset) {
        list.push(presetToUserProfile(preset));
      } else {
        const custom = savedVehicles.find((v) => v.id === id);
        if (custom) list.push(custom);
      }
    }
    return list;
  }, [recentVehicleIds, savedVehicles]);

  const trimmedQuery = searchQuery.trim().toLowerCase();

  const searchResults = useMemo(() => {
    if (!trimmedQuery) return [];
    return PRESET_VEHICLES.filter((v) => {
      const aliases = THAILAND_BRAND_META[v.brand]?.searchAliases?.join(' ') ?? '';
      const haystack = `${v.brand} ${aliases} ${v.model} ${v.variant} ${v.bodyType ?? ''} ${v.ratingStandard}`.toLowerCase();
      return trimmedQuery.split(/\s+/).every((token) => haystack.includes(token));
    });
  }, [trimmedQuery]);

  const brandModels = useMemo(
    () => (selectedBrand ? getModelsForBrand(selectedBrand) : []),
    [selectedBrand]
  );

  const resetForm = () => {
    setEditingVehicleId(null);
    setCustomName('');
    setCustomCapacity('');
    setCustomRange('');
    setCustomStandard('NEDC');
    setCustomMaxDcKW('');
    setCustomMaxAcKW('');
  };

  const handleSelectProfile = (profile: UserEVProfile) => {
    setActiveVehicle(profile);
    onClose();
  };

  const handleSelectPreset = (preset: EVPresetModel) => {
    handleSelectProfile(presetToUserProfile(preset));
  };

  const openBrand = (brand: string) => {
    setSelectedBrand(brand);
    setView('brandDetail');
    scrollRef.current?.scrollTo({ y: 0, animated: false });
  };

  const openNewCustomForm = () => {
    resetForm();
    setView('customForm');
    scrollRef.current?.scrollTo({ y: 0, animated: false });
  };

  const handleStartEdit = (vehicle: UserEVProfile) => {
    setEditingVehicleId(vehicle.id);
    setCustomName(vehicle.modelName);
    setCustomCapacity(String(vehicle.batteryCapacityKWh));
    setCustomRange(String(vehicle.officialRangeKm));
    setCustomStandard(vehicle.ratingStandard === 'CUSTOM' ? 'WLTP' : vehicle.ratingStandard);
    setCustomMaxDcKW(String(vehicle.maxDcChargeKW));
    setCustomMaxAcKW(String(vehicle.maxAcChargeKW));
    setView('customForm');
    scrollRef.current?.scrollTo({ y: 0, animated: false });
  };

  const handleDeleteVehicle = (vehicle: UserEVProfile) => {
    Alert.alert('Delete Custom EV', `Remove "${vehicle.modelName}" from your garage?`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: () => {
          deleteVehicle(vehicle.id);
          if (editingVehicleId === vehicle.id) {
            resetForm();
            setView('brands');
          }
        },
      },
    ]);
  };

  const handleSaveVehicle = () => {
    const name = customName.trim();
    const capacity = parseFloat(customCapacity);
    const range = parseFloat(customRange);
    const maxDcKW = parseFloat(customMaxDcKW);
    const maxAcKW = parseFloat(customMaxAcKW);

    if (!name) {
      Alert.alert('Missing Model Name', 'Please enter a vehicle name.');
      return;
    }
    if (isNaN(capacity) || capacity <= 0) {
      Alert.alert('Invalid Battery Capacity', 'Enter a battery capacity greater than 0 kWh.');
      return;
    }
    if (isNaN(range) || range <= 0) {
      Alert.alert('Invalid Range', 'Enter an official range greater than 0 km.');
      return;
    }
    if (isNaN(maxDcKW) || maxDcKW <= 0) {
      Alert.alert('Invalid DC Charge Power', 'Enter a max DC charge rate greater than 0 kW.');
      return;
    }
    if (isNaN(maxAcKW) || maxAcKW <= 0) {
      Alert.alert('Invalid AC Charge Power', 'Enter a max AC charge rate greater than 0 kW.');
      return;
    }

    const profile: UserEVProfile = {
      id: editingVehicleId ?? `custom-${Date.now()}`,
      modelName: name,
      batteryCapacityKWh: capacity,
      officialRangeKm: range,
      ratingStandard: customStandard,
      customEfficiencyFactor: 1.0,
      maxDcChargeKW: maxDcKW,
      maxAcChargeKW: maxAcKW,
    };

    if (isEditing) {
      updateVehicle(profile);
    } else {
      addCustomVehicle(profile);
      setActiveVehicle(profile);
    }

    resetForm();
    onClose();
  };

  const renderVariantRow = (preset: EVPresetModel, showBrandPrefix: boolean, isLast: boolean) => {
    const isActive = activeVehicle.id === preset.id;
    const realKm = estimateRealMixedKm(preset);
    return (
      <TouchableOpacity
        key={preset.id}
        activeOpacity={0.75}
        onPress={() => handleSelectPreset(preset)}
        style={[
          styles.variantRow,
          !isLast && { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: t.border },
          isActive && { backgroundColor: t.brandDim },
        ]}
      >
        <View style={styles.variantMain}>
          <View style={styles.variantTitleRow}>
            <Text style={[styles.variantTitle, { color: t.textPrimary }]} numberOfLines={1}>
              {showBrandPrefix ? `${preset.brand} ${preset.model} · ${preset.variant}` : preset.variant}
            </Text>
            {preset.batteryChemistry && (
              <View style={[styles.chemChip, { backgroundColor: t.surfaceRaised }]}>
                <Text style={[styles.chemChipText, { color: t.textSecondary }]}>
                  {preset.batteryChemistry}
                </Text>
              </View>
            )}
          </View>

          <Text style={[styles.variantSpecLine, { color: t.textSecondary }]}>
            {preset.batteryCapacityKWh} kWh · {preset.officialRangeKm} km {preset.ratingStandard}
          </Text>

          <View style={styles.variantPillsRow}>
            <View style={[styles.miniPill, { backgroundColor: t.brandDim }]}>
              <Text style={[styles.miniPillText, { color: t.brand }]}>~{realKm} km real</Text>
            </View>
            <View style={[styles.miniPill, { backgroundColor: t.reserveDim }]}>
              <FontAwesome name="bolt" size={9} color={t.reserve} />
              <Text style={[styles.miniPillText, { color: t.reserve }]}>
                {preset.maxDcChargeKW} kW DC
              </Text>
            </View>
            <View style={[styles.miniPill, { backgroundColor: t.surfaceRaised }]}>
              <Text style={[styles.miniPillText, { color: t.textSecondary }]}>
                {preset.maxAcChargeKW} kW AC
              </Text>
            </View>
          </View>
        </View>

        <View style={styles.variantRight}>
          {isActive ? (
            <View style={[styles.checkCircle, { backgroundColor: t.brand }]}>
              <FontAwesome name="check" size={11} color="#ffffff" />
            </View>
          ) : (
            <FontAwesome name="angle-right" size={16} color={t.textTertiary} />
          )}
        </View>
      </TouchableOpacity>
    );
  };

  return (
    <SafeAreaView style={[styles.safeRoot, { backgroundColor: t.bg }]} edges={['top', 'bottom']}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={styles.flexOne}
      >
        {/* Top iOS Navigation Bar */}
        <View style={[styles.navBar, { borderBottomColor: t.borderSubtle }]}>
          {view === 'brands' ? (
            <View style={styles.navTitleWrap}>
              <Text style={[styles.navTitle, { color: t.textPrimary }]}>Select EV</Text>
              <Text style={[styles.navSubtitle, { color: t.textTertiary }]}>
                {brands.length} Brands · {PRESET_VEHICLES.length} Thailand Trims
              </Text>
            </View>
          ) : (
            <TouchableOpacity
              style={styles.backNavButton}
              onPress={() => {
                setView('brands');
                if (view === 'customForm') resetForm();
              }}
              activeOpacity={0.7}
            >
              <FontAwesome name="angle-left" size={22} color={t.info} />
              <Text style={[styles.backNavText, { color: t.info }]}>All Brands</Text>
            </TouchableOpacity>
          )}

          <View style={styles.navRightActions}>
            {view === 'brands' && (
              <TouchableOpacity
                style={[styles.addPillButton, { backgroundColor: t.brandDim }]}
                onPress={openNewCustomForm}
                activeOpacity={0.8}
              >
                <FontAwesome name="plus" size={11} color={t.brand} />
                <Text style={[styles.addPillText, { color: t.brand }]}>Custom</Text>
              </TouchableOpacity>
            )}
            <TouchableOpacity
              onPress={onClose}
              style={[styles.closeCircle, { backgroundColor: t.surfaceRaised }]}
              activeOpacity={0.75}
            >
              <FontAwesome name="close" size={14} color={t.textSecondary} />
            </TouchableOpacity>
          </View>
        </View>

        {/* Search Bar on Brands View */}
        {view === 'brands' && (
          <View style={[styles.searchSection, { backgroundColor: t.bg }]}>
            <View style={[styles.searchField, { backgroundColor: t.surfaceSunken, borderColor: t.borderSubtle }]}>
              <FontAwesome name="search" size={14} color={t.textTertiary} />
              <TextInput
                style={[styles.searchInput, { color: t.textPrimary }]}
                placeholder="Search brand, model, or trim (e.g. BYD, Seal, 800V)"
                placeholderTextColor={t.textTertiary}
                value={searchQuery}
                onChangeText={setSearchQuery}
                returnKeyType="search"
                clearButtonMode="while-editing"
              />
              {searchQuery.length > 0 && Platform.OS !== 'ios' && (
                <TouchableOpacity onPress={() => setSearchQuery('')} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
                  <FontAwesome name="times-circle" size={15} color={t.textTertiary} />
                </TouchableOpacity>
              )}
            </View>
          </View>
        )}

        <ScrollView
          ref={scrollRef}
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          {/* =============================================================== */}
          {/* VIEW 1: BRANDS OVERVIEW OR INSTANT SEARCH RESULTS               */}
          {/* =============================================================== */}
          {view === 'brands' && trimmedQuery.length > 0 && (
            <View>
              <Text style={[styles.sectionHeader, { color: t.textTertiary }]}>
                SEARCH RESULTS ({searchResults.length})
              </Text>
              {searchResults.length === 0 ? (
                <View style={[styles.emptyCard, { backgroundColor: t.surface, borderColor: t.borderSubtle }]}>
                  <FontAwesome name="search" size={20} color={t.textTertiary} />
                  <Text style={[styles.emptyTitle, { color: t.textPrimary }]}>No matching EV found</Text>
                  <Text style={[styles.emptyDesc, { color: t.textSecondary }]}>
                    Try another keyword or add your EV manually as a custom profile.
                  </Text>
                  <TouchableOpacity
                    style={[styles.emptyActionBtn, { backgroundColor: t.brand }]}
                    onPress={openNewCustomForm}
                  >
                    <Text style={styles.emptyActionText}>Add Custom EV</Text>
                  </TouchableOpacity>
                </View>
              ) : (
                <View style={[styles.groupedCard, { backgroundColor: t.surface, borderColor: t.borderSubtle }, elevation(themeMode, 'soft')]}>
                  {searchResults.map((preset, idx) =>
                    renderVariantRow(preset, true, idx === searchResults.length - 1)
                  )}
                </View>
              )}
            </View>
          )}

          {view === 'brands' && trimmedQuery.length === 0 && (
            <>
              {/* Active Vehicle Card */}
              <Text style={[styles.sectionHeader, { color: t.textTertiary }]}>CURRENT VEHICLE</Text>
              <View
                style={[
                  styles.activeBanner,
                  { backgroundColor: t.surface, borderColor: t.brand },
                  elevation(themeMode, 'soft'),
                ]}
              >
                <View style={[styles.activeIconCircle, { backgroundColor: `${vehicleColor}28` }]}>
                  <FontAwesome name="car" size={16} color={vehicleColor === '#F8FAFC' ? t.brand : vehicleColor} />
                </View>
                <View style={styles.flexOne}>
                  <Text style={[styles.activeModelTitle, { color: t.textPrimary }]} numberOfLines={1}>
                    {activeVehicle.modelName}
                  </Text>
                  <Text style={[styles.activeModelMeta, { color: t.textSecondary }]}>
                    {activeVehicle.batteryCapacityKWh} kWh · {activeVehicle.officialRangeKm} km {activeVehicle.ratingStandard} · {activeVehicle.maxDcChargeKW} kW DC
                  </Text>
                </View>
                {activePreset && (
                  <TouchableOpacity
                    style={[styles.switchTrimBtn, { backgroundColor: t.surfaceRaised }]}
                    onPress={() => openBrand(activePreset.brand)}
                    activeOpacity={0.75}
                  >
                    <Text style={[styles.switchTrimText, { color: t.info }]}>Trims</Text>
                  </TouchableOpacity>
                )}
              </View>

              {/* Car Paint Color Picker (syncs to Dynamic Island & Live Activity) */}
              <View style={[styles.colorPickerCard, { backgroundColor: t.surface, borderColor: t.borderSubtle }]}>
                <Text style={[styles.colorPickerLabel, { color: t.textSecondary }]}>
                  Car Color (Dynamic Island)
                </Text>
                <View style={styles.colorSwatchesRow}>
                  {CAR_PAINT_COLORS.map((c) => {
                    const selected = vehicleColor.toLowerCase() === c.hex.toLowerCase();
                    const isLightSwatch = c.hex === '#F8FAFC' || c.hex === '#FF8ABF';
                    return (
                      <TouchableOpacity
                        key={c.hex}
                        onPress={() => setVehicleColor(c.hex)}
                        activeOpacity={0.8}
                        accessibilityLabel={`Select ${c.name} car color`}
                        style={[
                          styles.colorSwatch,
                          {
                            backgroundColor: c.hex,
                            borderColor: selected ? t.brand : t.border,
                            borderWidth: selected ? 2.5 : 1,
                          },
                        ]}
                      >
                        {selected && (
                          <FontAwesome
                            name="check"
                            size={11}
                            color={isLightSwatch ? '#000000' : '#FFFFFF'}
                          />
                        )}
                      </TouchableOpacity>
                    );
                  })}
                </View>
              </View>

              {/* Quick Switch Recent Vehicles */}
              {recentVehicles.length > 1 && (
                <>
                  <Text style={[styles.sectionHeader, { color: t.textTertiary, marginTop: 18 }]}>
                    RECENTLY USED
                  </Text>
                  <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    contentContainerStyle={styles.recentScrollRow}
                  >
                    {recentVehicles.map((v) => {
                      const isActive = v.id === activeVehicle.id;
                      return (
                        <TouchableOpacity
                          key={v.id}
                          onPress={() => handleSelectProfile(v)}
                          activeOpacity={0.8}
                          style={[
                            styles.recentChip,
                            {
                              backgroundColor: isActive ? t.brandDim : t.surface,
                              borderColor: isActive ? t.brand : t.borderSubtle,
                            },
                          ]}
                        >
                          <Text
                            style={[styles.recentChipText, { color: isActive ? t.brand : t.textPrimary }]}
                            numberOfLines={1}
                          >
                            {v.modelName}
                          </Text>
                        </TouchableOpacity>
                      );
                    })}
                  </ScrollView>
                </>
              )}

              {/* User Custom Vehicles */}
              {savedVehicles.length > 0 && (
                <>
                  <Text style={[styles.sectionHeader, { color: t.textTertiary, marginTop: 18 }]}>
                    MY CUSTOM EVs
                  </Text>
                  <View style={[styles.groupedCard, { backgroundColor: t.surface, borderColor: t.borderSubtle }, elevation(themeMode, 'soft')]}>
                    {savedVehicles.map((vehicle, idx) => {
                      const isActive = activeVehicle.id === vehicle.id;
                      const isLast = idx === savedVehicles.length - 1;
                      return (
                        <View
                          key={vehicle.id}
                          style={[
                            styles.customRow,
                            !isLast && { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: t.border },
                            isActive && { backgroundColor: t.brandDim },
                          ]}
                        >
                          <TouchableOpacity
                            style={styles.flexOne}
                            onPress={() => handleSelectProfile(vehicle)}
                            activeOpacity={0.75}
                          >
                            <Text style={[styles.variantTitle, { color: t.textPrimary }]} numberOfLines={1}>
                              {vehicle.modelName}
                            </Text>
                            <Text style={[styles.variantSpecLine, { color: t.textSecondary }]}>
                              {vehicle.batteryCapacityKWh} kWh · {vehicle.officialRangeKm} km {vehicle.ratingStandard} · {vehicle.maxDcChargeKW} kW DC
                            </Text>
                          </TouchableOpacity>
                          <View style={styles.customRowActions}>
                            {isActive && (
                              <View style={[styles.checkCircle, { backgroundColor: t.brand }]}>
                                <FontAwesome name="check" size={10} color="#ffffff" />
                              </View>
                            )}
                            <TouchableOpacity
                              style={[styles.smallIconBtn, { backgroundColor: t.surfaceRaised }]}
                              onPress={() => handleStartEdit(vehicle)}
                            >
                              <FontAwesome name="pencil" size={12} color={t.textSecondary} />
                            </TouchableOpacity>
                            <TouchableOpacity
                              style={[styles.smallIconBtn, { backgroundColor: t.dangerDim }]}
                              onPress={() => handleDeleteVehicle(vehicle)}
                            >
                              <FontAwesome name="trash-o" size={12} color={t.danger} />
                            </TouchableOpacity>
                          </View>
                        </View>
                      );
                    })}
                  </View>
                </>
              )}

              {/* Thailand EV Brands Grid */}
              <Text style={[styles.sectionHeader, { color: t.textTertiary, marginTop: 20 }]}>
                BROWSE BY BRAND (THAILAND)
              </Text>
              <View style={styles.brandGrid}>
                {brands.map((item) => {
                  const hasActive = activePreset?.brand === item.brand;
                  return (
                    <TouchableOpacity
                      key={item.brand}
                      activeOpacity={0.78}
                      onPress={() => openBrand(item.brand)}
                      style={[
                        styles.brandCard,
                        {
                          backgroundColor: t.surface,
                          borderColor: hasActive ? t.brand : t.borderSubtle,
                        },
                        elevation(themeMode, 'soft'),
                      ]}
                    >
                      <View style={styles.brandCardTop}>
                        <View
                          style={[
                            styles.brandMonogram,
                            { backgroundColor: `${item.accent}1A` },
                          ]}
                        >
                          <Text style={[styles.brandMonogramText, { color: item.accent }]}>
                            {getBrandMonogram(item.brand)}
                          </Text>
                        </View>
                        <FontAwesome name="angle-right" size={15} color={t.textTertiary} />
                      </View>
                      <Text style={[styles.brandName, { color: t.textPrimary }]} numberOfLines={1}>
                        {item.brand}
                      </Text>
                      <Text style={[styles.brandMeta, { color: t.textTertiary }]} numberOfLines={1}>
                        {item.modelCount} {item.modelCount > 1 ? 'models' : 'model'} · {item.variantCount}{' '}
                        {item.variantCount > 1 ? 'trims' : 'trim'}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            </>
          )}

          {/* =============================================================== */}
          {/* VIEW 2: BRAND DETAIL -> MODELS & SUB-VARIANTS                   */}
          {/* =============================================================== */}
          {view === 'brandDetail' && selectedBrand && (
            <View>
              {(() => {
                const meta = THAILAND_BRAND_META[selectedBrand] ?? {
                  brand: selectedBrand,
                  country: 'Global',
                  accent: t.brand,
                };
                const sisters = (meta.sisterBrands ?? []).filter((b) =>
                  brands.some((item) => item.brand === b)
                );
                return (
                  <View style={styles.brandHeroWrap}>
                    <View style={styles.brandHero}>
                      <View style={[styles.brandHeroBadge, { backgroundColor: `${meta.accent}1A` }]}>
                        <Text style={[styles.brandHeroMonogram, { color: meta.accent }]}>
                          {getBrandMonogram(selectedBrand)}
                        </Text>
                      </View>
                      <View style={styles.flexOne}>
                        <Text style={[styles.brandHeroTitle, { color: t.textPrimary }]}>{selectedBrand}</Text>
                        <Text style={[styles.brandHeroSub, { color: t.textSecondary }]}>
                          {meta.country} · Select a model &amp; sub-variant below
                        </Text>
                      </View>
                    </View>
                    {sisters.length > 0 && (
                      <View style={styles.sisterBrandsRow}>
                        <Text style={[styles.sisterBrandsLabel, { color: t.textTertiary }]}>
                          In this group:
                        </Text>
                        {sisters.map((sister) => {
                          const sMeta = THAILAND_BRAND_META[sister];
                          return (
                            <TouchableOpacity
                              key={sister}
                              activeOpacity={0.78}
                              onPress={() => openBrand(sister)}
                              style={[
                                styles.sisterBrandPill,
                                {
                                  backgroundColor: `${sMeta?.accent ?? t.brand}16`,
                                  borderColor: `${sMeta?.accent ?? t.brand}44`,
                                },
                              ]}
                            >
                              <Text
                                style={[
                                  styles.sisterBrandPillText,
                                  { color: sMeta?.accent ?? t.brand },
                                ]}
                              >
                                {sister}
                              </Text>
                              <FontAwesome
                                name="angle-right"
                                size={12}
                                color={sMeta?.accent ?? t.brand}
                              />
                            </TouchableOpacity>
                          );
                        })}
                      </View>
                    )}
                  </View>
                );
              })()}

              {brandModels.map((group) => (
                <View key={group.model} style={styles.modelSection}>
                  <View style={styles.modelHeaderRow}>
                    <Text style={[styles.modelGroupTitle, { color: t.textPrimary }]}>{group.model}</Text>
                    {group.bodyType && (
                      <View style={[styles.bodyTypePill, { backgroundColor: t.surfaceRaised }]}>
                        <Text style={[styles.bodyTypeText, { color: t.textSecondary }]}>
                          {group.bodyType}
                        </Text>
                      </View>
                    )}
                  </View>

                  <View
                    style={[
                      styles.groupedCard,
                      { backgroundColor: t.surface, borderColor: t.borderSubtle },
                      elevation(themeMode, 'soft'),
                    ]}
                  >
                    {group.variants.map((variant, idx) =>
                      renderVariantRow(variant, false, idx === group.variants.length - 1)
                    )}
                  </View>
                </View>
              ))}
            </View>
          )}

          {/* =============================================================== */}
          {/* VIEW 3: ADD / EDIT CUSTOM EV FORM                               */}
          {/* =============================================================== */}
          {view === 'customForm' && (
            <View
              style={[
                styles.formCard,
                { backgroundColor: t.surface, borderColor: t.borderSubtle },
                elevation(themeMode, 'soft'),
              ]}
            >
              <Text style={[styles.formTitle, { color: t.textPrimary }]}>
                {isEditing ? 'Edit Custom EV' : 'Add Custom EV'}
              </Text>
              <Text style={[styles.formSubtitle, { color: t.textSecondary }]}>
                Enter your EV specs if your trim isn&apos;t in the Thailand catalog yet.
              </Text>

              <Text style={[styles.inputLabel, { color: t.textSecondary }]}>Model Name</Text>
              <TextInput
                style={[styles.input, { backgroundColor: t.surfaceSunken, color: t.textPrimary, borderColor: t.borderSubtle }]}
                placeholder="e.g., BYD Sealion 7 AWD"
                placeholderTextColor={t.textTertiary}
                value={customName}
                onChangeText={setCustomName}
              />

              <View style={styles.inputRow}>
                <View style={styles.flexHalf}>
                  <Text style={[styles.inputLabel, { color: t.textSecondary }]}>Battery (kWh)</Text>
                  <TextInput
                    style={[styles.input, { backgroundColor: t.surfaceSunken, color: t.textPrimary, borderColor: t.borderSubtle }]}
                    placeholder="e.g., 82.5"
                    placeholderTextColor={t.textTertiary}
                    keyboardType="numeric"
                    value={customCapacity}
                    onChangeText={setCustomCapacity}
                  />
                </View>
                <View style={[styles.flexHalf, { marginLeft: 12 }]}>
                  <Text style={[styles.inputLabel, { color: t.textSecondary }]}>Official Range (km)</Text>
                  <TextInput
                    style={[styles.input, { backgroundColor: t.surfaceSunken, color: t.textPrimary, borderColor: t.borderSubtle }]}
                    placeholder="e.g., 567"
                    placeholderTextColor={t.textTertiary}
                    keyboardType="numeric"
                    value={customRange}
                    onChangeText={setCustomRange}
                  />
                </View>
              </View>

              <View style={styles.inputRow}>
                <View style={styles.flexHalf}>
                  <Text style={[styles.inputLabel, { color: t.textSecondary }]}>Max DC Charge (kW)</Text>
                  <TextInput
                    style={[styles.input, { backgroundColor: t.surfaceSunken, color: t.textPrimary, borderColor: t.borderSubtle }]}
                    placeholder="e.g., 150"
                    placeholderTextColor={t.textTertiary}
                    keyboardType="numeric"
                    value={customMaxDcKW}
                    onChangeText={setCustomMaxDcKW}
                  />
                </View>
                <View style={[styles.flexHalf, { marginLeft: 12 }]}>
                  <Text style={[styles.inputLabel, { color: t.textSecondary }]}>Max AC Charge (kW)</Text>
                  <TextInput
                    style={[styles.input, { backgroundColor: t.surfaceSunken, color: t.textPrimary, borderColor: t.borderSubtle }]}
                    placeholder="e.g., 11"
                    placeholderTextColor={t.textTertiary}
                    keyboardType="numeric"
                    value={customMaxAcKW}
                    onChangeText={setCustomMaxAcKW}
                  />
                </View>
              </View>

              <Text style={[styles.inputLabel, { color: t.textSecondary }]}>Rating Standard</Text>
              <View style={[styles.segmentedTray, { backgroundColor: t.surfaceSunken }]}>
                {RATING_STANDARDS.map((std) => {
                  const selected = customStandard === std;
                  return (
                    <TouchableOpacity
                      key={std}
                      style={[
                        styles.segmentOption,
                        selected && { backgroundColor: t.segmentActive, ...elevation(themeMode, 'soft') },
                      ]}
                      onPress={() => setCustomStandard(std)}
                      activeOpacity={0.8}
                    >
                      <Text
                        style={[
                          styles.segmentText,
                          { color: selected ? t.textPrimary : t.textTertiary },
                        ]}
                      >
                        {std}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>

              <TouchableOpacity
                style={[styles.saveButton, { backgroundColor: isEditing ? t.reserve : t.brand }]}
                onPress={handleSaveVehicle}
                activeOpacity={0.88}
              >
                <FontAwesome name={isEditing ? 'check' : 'plus-circle'} size={15} color="#ffffff" />
                <Text style={styles.saveButtonText}>
                  {isEditing ? 'Save Changes' : 'Add & Select Vehicle'}
                </Text>
              </TouchableOpacity>
            </View>
          )}
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  safeRoot: {
    flex: 1,
  },
  flexOne: {
    flex: 1,
  },
  navBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 18,
    paddingVertical: 14,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  navTitleWrap: {
    flex: 1,
  },
  navTitle: {
    fontSize: 22,
    fontWeight: '700',
    letterSpacing: -0.4,
  },
  navSubtitle: {
    fontSize: 12,
    fontWeight: '500',
    marginTop: 1,
  },
  backNavButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingVertical: 4,
    paddingRight: 12,
  },
  backNavText: {
    fontSize: 16,
    fontWeight: '600',
  },
  navRightActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  addPillButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: radius.pill,
  },
  addPillText: {
    fontSize: 13,
    fontWeight: '600',
  },
  closeCircle: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  searchSection: {
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 6,
  },
  searchField: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: radius.md,
    borderWidth: 1,
    paddingHorizontal: 12,
    height: 40,
    gap: 8,
  },
  searchInput: {
    flex: 1,
    fontSize: 14,
    height: '100%',
  },
  scrollContent: {
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 40,
  },
  sectionHeader: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.7,
    marginBottom: 8,
    marginLeft: 4,
  },
  activeBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 14,
    borderRadius: radius.card,
    borderWidth: 1.5,
    gap: 12,
  },
  activeIconCircle: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  activeModelTitle: {
    fontSize: 15,
    fontWeight: '700',
  },
  activeModelMeta: {
    fontSize: 12,
    fontWeight: '500',
    marginTop: 2,
  },
  switchTrimBtn: {
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: radius.pill,
  },
  switchTrimText: {
    fontSize: 12,
    fontWeight: '600',
  },
  recentScrollRow: {
    gap: 8,
    paddingVertical: 2,
  },
  recentChip: {
    paddingHorizontal: 13,
    paddingVertical: 8,
    borderRadius: radius.pill,
    borderWidth: 1,
    maxWidth: 220,
  },
  recentChipText: {
    fontSize: 12,
    fontWeight: '600',
  },
  brandGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    rowGap: 10,
  },
  brandCard: {
    width: '48.6%',
    borderRadius: radius.lg,
    padding: 14,
    borderWidth: 1,
  },
  brandCardTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  brandMonogram: {
    width: 40,
    height: 40,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  brandMonogramText: {
    fontSize: 13,
    fontWeight: '800',
    letterSpacing: 0.4,
  },
  brandName: {
    fontSize: 15,
    fontWeight: '700',
    letterSpacing: -0.2,
  },
  brandMeta: {
    fontSize: 11,
    fontWeight: '500',
    marginTop: 3,
  },
  brandHeroWrap: {
    marginBottom: 18,
  },
  brandHero: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    paddingHorizontal: 4,
  },
  sisterBrandsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 8,
    marginTop: 12,
    paddingHorizontal: 4,
  },
  sisterBrandsLabel: {
    fontSize: 12,
    fontWeight: '600',
  },
  sisterBrandPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: radius.pill,
    borderWidth: 1,
  },
  sisterBrandPillText: {
    fontSize: 12,
    fontWeight: '700',
  },
  brandHeroBadge: {
    width: 52,
    height: 52,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  brandHeroMonogram: {
    fontSize: 16,
    fontWeight: '800',
  },
  brandHeroTitle: {
    fontSize: 22,
    fontWeight: '700',
    letterSpacing: -0.3,
  },
  brandHeroSub: {
    fontSize: 13,
    fontWeight: '500',
    marginTop: 2,
  },
  modelSection: {
    marginBottom: 18,
  },
  modelHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 8,
    marginLeft: 4,
  },
  modelGroupTitle: {
    fontSize: 16,
    fontWeight: '700',
    letterSpacing: -0.2,
  },
  bodyTypePill: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: radius.pill,
  },
  bodyTypeText: {
    fontSize: 11,
    fontWeight: '600',
  },
  groupedCard: {
    borderRadius: radius.card,
    borderWidth: 1,
    overflow: 'hidden',
  },
  variantRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 13,
    paddingHorizontal: 14,
  },
  variantMain: {
    flex: 1,
  },
  variantTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  variantTitle: {
    fontSize: 14,
    fontWeight: '700',
    flexShrink: 1,
  },
  chemChip: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
  },
  chemChipText: {
    fontSize: 10,
    fontWeight: '700',
  },
  variantSpecLine: {
    fontSize: 12,
    fontWeight: '500',
    marginTop: 3,
  },
  variantPillsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 7,
  },
  miniPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: radius.pill,
  },
  miniPillText: {
    fontSize: 11,
    fontWeight: '600',
  },
  variantRight: {
    marginLeft: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkCircle: {
    width: 24,
    height: 24,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  customRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 12,
    paddingHorizontal: 14,
    gap: 10,
  },
  customRowActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  smallIconBtn: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyCard: {
    borderRadius: radius.card,
    borderWidth: 1,
    padding: 28,
    alignItems: 'center',
    gap: 8,
  },
  emptyTitle: {
    fontSize: 16,
    fontWeight: '700',
    marginTop: 4,
  },
  emptyDesc: {
    fontSize: 13,
    textAlign: 'center',
    lineHeight: 19,
  },
  emptyActionBtn: {
    marginTop: 10,
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderRadius: radius.pill,
  },
  emptyActionText: {
    color: '#ffffff',
    fontSize: 13,
    fontWeight: '700',
  },
  formCard: {
    borderRadius: radius.card,
    borderWidth: 1,
    padding: 20,
  },
  formTitle: {
    fontSize: 19,
    fontWeight: '700',
    letterSpacing: -0.3,
  },
  formSubtitle: {
    fontSize: 13,
    marginTop: 4,
    marginBottom: 8,
    lineHeight: 18,
  },
  inputLabel: {
    fontSize: 12,
    fontWeight: '600',
    marginBottom: 6,
    marginTop: 14,
  },
  input: {
    borderRadius: radius.md,
    paddingVertical: 11,
    paddingHorizontal: 14,
    fontSize: 15,
    borderWidth: 1,
  },
  inputRow: {
    flexDirection: 'row',
  },
  flexHalf: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  segmentedTray: {
    flexDirection: 'row',
    borderRadius: radius.md,
    padding: 3,
    marginTop: 4,
    marginBottom: 20,
    gap: 3,
  },
  segmentOption: {
    flex: 1,
    paddingVertical: 8,
    alignItems: 'center',
    borderRadius: radius.sm,
  },
  segmentText: {
    fontWeight: '700',
    fontSize: 12,
  },
  saveButton: {
    flexDirection: 'row',
    gap: 8,
    borderRadius: radius.md,
    paddingVertical: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  saveButtonText: {
    color: '#ffffff',
    fontWeight: '700',
    fontSize: 15,
  },
  colorPickerCard: {
    marginTop: 10,
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderRadius: 18,
    borderWidth: 1,
    gap: 10,
  },
  colorPickerLabel: {
    fontSize: 12,
    fontWeight: '600',
  },
  colorSwatchesRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6,
  },
  colorSwatch: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
