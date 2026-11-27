import React, { useMemo, useRef, useState } from 'react';
import {
  LayoutAnimation,
  Modal,
  PanResponder,
  Platform,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  TouchableOpacity,
  UIManager,
  View,
} from 'react-native';

if (Platform.OS === 'android' && UIManager.setLayoutAnimationEnabledExperimental) {
  UIManager.setLayoutAnimationEnabledExperimental(true);
}
import { FontAwesome } from '@expo/vector-icons';
import { CustomSlider as Slider } from './CustomSlider';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useShallow } from 'zustand/react/shallow';
import { useEVStore } from '../store/useEVStore';
import { getTheme, radius, spacing, elevation } from '../theme/tokens';
import { useResolvedThemeMode } from '../theme/useResolvedThemeMode';
import { formatMinutes } from '../utils/formatMinutes';
import { formatCompactDriveTime } from '../utils/LiveActivityService';
import { PRESET_VEHICLES } from '../constants/presetVehicles';
import { THAILAND_CHARGING_PROVIDERS } from '../constants/chargingProviders';
import { appTranslations } from '../i18n/translations';
import { DrivingMode } from '../types/ev';

const DRIVING_MODES: { mode: DrivingMode; label: string; icon: React.ComponentProps<typeof FontAwesome>['name'] }[] = [
  { mode: 'CITY', label: 'City', icon: 'building-o' },
  { mode: 'MIXED', label: 'Mixed', icon: 'road' },
  { mode: 'HIGHWAY', label: 'Highway', icon: 'tachometer' },
];

const SOC_PRESETS = [20, 50, 80, 100];

export interface IRangeControlPanelProps {
  onMaximize?: () => void;
  isWide?: boolean;
  isCompactLandscape?: boolean;
  maxPanelHeight?: number;
  isPlanning?: boolean;
  /** Incrementing this value smoothly collapses the sheet (e.g. when top trip sheet expands). */
  collapseTrigger?: number;
}

export const RangeControlPanel: React.FC<IRangeControlPanelProps> = ({
  onMaximize,
  isWide = false,
  isCompactLandscape = false,
  maxPanelHeight,
  isPlanning = false,
  collapseTrigger = 0,
}) => {
  const {
    activeVehicle,
    currentSoC,
    targetReserveSoC,
    preferredMaxChargeSoC,
    isAirConActive,
    drivingMode,
    rangeBoundarySource,
    preferredProviders,
    strictPreferredProviders,
    setCurrentSoC,
    setTargetReserveSoC,
    setPreferredMaxChargeSoC,
    toggleAirCon,
    setDrivingMode,
    togglePreferredProvider,
    clearPreferredProviders,
    setStrictPreferredProviders,
    getCalculationResult,
    weatherSnapshot,
    routeElevation,
    language,
    customConsumptionWhPerKm,
    setCustomConsumptionWhPerKm,
  } = useEVStore(
    useShallow((state) => ({
      activeVehicle: state.activeVehicle,
      currentSoC: state.currentSoC,
      targetReserveSoC: state.targetReserveSoC,
      preferredMaxChargeSoC: state.preferredMaxChargeSoC,
      isAirConActive: state.isAirConActive,
      drivingMode: state.drivingMode,
      rangeBoundarySource: state.rangeBoundarySource,
      preferredProviders: state.preferredProviders,
      strictPreferredProviders: state.strictPreferredProviders,
      setCurrentSoC: state.setCurrentSoC,
      setTargetReserveSoC: state.setTargetReserveSoC,
      setPreferredMaxChargeSoC: state.setPreferredMaxChargeSoC,
      toggleAirCon: state.toggleAirCon,
      setDrivingMode: state.setDrivingMode,
      togglePreferredProvider: state.togglePreferredProvider,
      clearPreferredProviders: state.clearPreferredProviders,
      setStrictPreferredProviders: state.setStrictPreferredProviders,
      getCalculationResult: state.getCalculationResult,
      weatherSnapshot: state.weatherSnapshot,
      routeElevation: state.routeElevation,
      language: state.language,
      customConsumptionWhPerKm: state.customConsumptionWhPerKm,
      setCustomConsumptionWhPerKm: state.setCustomConsumptionWhPerKm,
    }))
  );
  const str = appTranslations[language].range;
  const themeMode = useResolvedThemeMode();
  const insets = useSafeAreaInsets();

  const {
    safeRangeKm,
    maxBufferRangeKm,
    usableBatteryKWh,
    consumptionWhPerKm,
    hvacImpactKm,
    estimatedDriveTimeMinutes,
    estimatedChargeTimeMinutes,
    estimatedTotalTravelTimeMinutes,
  } = getCalculationResult();

  const [localSoC, setLocalSoC] = useState(currentSoC);
  const [localReserve, setLocalReserve] = useState(targetReserveSoC);
  const [localLimit, setLocalLimit] = useState(preferredMaxChargeSoC);
  const [consumptionModalVisible, setConsumptionModalVisible] = useState(false);
  const [consumptionUnit, setConsumptionUnit] = useState<'kwh100' | 'whkm' | 'kmkwh'>('kwh100');
  const [consumptionInput, setConsumptionInput] = useState('');
  const [consumptionError, setConsumptionError] = useState('');

  const isTh = language === 'th';

  const openConsumptionModal = () => {
    const baseWh = customConsumptionWhPerKm ?? (consumptionWhPerKm > 0 ? consumptionWhPerKm : 165);
    if (consumptionUnit === 'kwh100') {
      setConsumptionInput((baseWh / 10).toFixed(1));
    } else if (consumptionUnit === 'kmkwh') {
      setConsumptionInput((1000 / baseWh).toFixed(1));
    } else {
      setConsumptionInput(String(Math.round(baseWh)));
    }
    setConsumptionError('');
    setConsumptionModalVisible(true);
  };

  const switchConsumptionUnit = (nextUnit: 'kwh100' | 'whkm' | 'kmkwh') => {
    const currentParsed = parseFloat(consumptionInput);
    let currentWh = customConsumptionWhPerKm ?? (consumptionWhPerKm > 0 ? consumptionWhPerKm : 165);
    if (Number.isFinite(currentParsed) && currentParsed > 0) {
      if (consumptionUnit === 'kwh100') currentWh = currentParsed * 10;
      else if (consumptionUnit === 'kmkwh') currentWh = 1000 / currentParsed;
      else currentWh = currentParsed;
    }
    setConsumptionUnit(nextUnit);
    if (nextUnit === 'kwh100') setConsumptionInput((currentWh / 10).toFixed(1));
    else if (nextUnit === 'kmkwh') setConsumptionInput((1000 / currentWh).toFixed(1));
    else setConsumptionInput(String(Math.round(currentWh)));
    setConsumptionError('');
  };

  const applyCustomConsumption = () => {
    const val = parseFloat(consumptionInput);
    if (!Number.isFinite(val) || val <= 0) {
      setConsumptionError(isTh ? 'กรุณากรอกตัวเลขที่มากกว่า 0' : 'Please enter a positive number.');
      return;
    }
    const whPerKm =
      consumptionUnit === 'kwh100'
        ? val * 10
        : consumptionUnit === 'kmkwh'
        ? 1000 / val
        : val;

    if (whPerKm < 80 || whPerKm > 350) {
      setConsumptionError(
        isTh
          ? 'ค่าควรอยู่ระหว่าง 8.0–35.0 kWh/100km (80–350 Wh/km)'
          : 'Value should be between 80–350 Wh/km (8.0–35.0 kWh/100km).'
      );
      return;
    }
    setCustomConsumptionWhPerKm(whPerKm);
    setConsumptionModalVisible(false);
  };

  React.useEffect(() => {
    setLocalSoC(currentSoC);
  }, [currentSoC]);

  React.useEffect(() => {
    setLocalReserve(targetReserveSoC);
  }, [targetReserveSoC]);

  React.useEffect(() => {
    setLocalLimit(preferredMaxChargeSoC);
  }, [preferredMaxChargeSoC]);

  const presetInfo = PRESET_VEHICLES.find((pv) => pv.id === activeVehicle.id);
  const maxDc = activeVehicle.maxDcChargeKW ?? presetInfo?.maxDcChargeKW ?? 50;
  const maxAc = activeVehicle.maxAcChargeKW ?? presetInfo?.maxAcChargeKW ?? 7;

  const shouldStartExpanded = isWide && !isCompactLandscape && !isPlanning;
  const [minimized, setMinimized] = useState(!shouldStartExpanded);
  const [showAdvanced, setShowAdvanced] = useState(false);

  React.useEffect(() => {
    if (isPlanning || isCompactLandscape) {
      setMinimized(true);
    } else {
      setMinimized(!isWide);
    }
  }, [isWide, isCompactLandscape, isPlanning]);

  const t = getTheme(themeMode);

  const animateSheet = () => {
    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
  };

  React.useEffect(() => {
    if (collapseTrigger > 0) {
      animateSheet();
      setMinimized(true);
    }
  }, [collapseTrigger]);

  const minimizedRef = useRef(minimized);
  minimizedRef.current = minimized;
  const onMaximizeRef = useRef(onMaximize);
  onMaximizeRef.current = onMaximize;

  const toggleMinimized = () => {
    const next = !minimized;
    animateSheet();
    if (!next && onMaximize) {
      onMaximize();
    }
    setMinimized(next);
  };

  // Native-feeling vertical swipe gesture on grabber & header to expand/collapse
  const sheetPanResponder = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (_, gesture) =>
          Math.abs(gesture.dy) > 10 && Math.abs(gesture.dy) > Math.abs(gesture.dx) * 1.2,
        onPanResponderRelease: (_, gesture) => {
          if (gesture.dy < -24 && minimizedRef.current) {
            animateSheet();
            onMaximizeRef.current?.();
            setMinimized(false);
          } else if (gesture.dy > 24 && !minimizedRef.current) {
            animateSheet();
            setMinimized(true);
          }
        },
      }),
    []
  );

  const cycleDrivingMode = () => {
    const order: DrivingMode[] = ['CITY', 'MIXED', 'HIGHWAY'];
    const next = order[(order.indexOf(drivingMode) + 1) % order.length];
    setDrivingMode(next);
  };

  const currentModeInfo = DRIVING_MODES.find((m) => m.mode === drivingMode) ?? DRIVING_MODES[1];

  const boundaryLabel =
    rangeBoundarySource === 'ORS'
      ? 'Exact Road Isochrone'
      : rangeBoundarySource === 'OSRM'
      ? 'Live Road Network'
      : 'Offline Estimate';
  const isLiveBoundary = rangeBoundarySource !== 'OFFLINE';
  const drivingModeLabel =
    DRIVING_MODES.find((m) => m.mode === drivingMode)?.label ?? 'Mixed';
  const clampedLocalSoC = Math.max(0, Math.min(100, localSoC));
  const clampedLocalReserve = Math.max(0, Math.min(100, localReserve));
  const reserveFillPct = Math.min(clampedLocalSoC, clampedLocalReserve);
  const usableFillPct = Math.max(0, clampedLocalSoC - clampedLocalReserve);
  const isLowBattery = clampedLocalSoC <= clampedLocalReserve;

  const isScrollConstrained = Boolean(maxPanelHeight && (isCompactLandscape || !minimized));

  return (
    <View
      style={[
        styles.container,
        !isWide && styles.absoluteBottom,
        isWide && styles.splitContainer,
        !isWide && { marginBottom: Math.max(spacing.md, insets.bottom) },
        maxPanelHeight ? { maxHeight: maxPanelHeight } : null,
        {
          backgroundColor: themeMode === 'light' ? 'rgba(242, 242, 247, 0.97)' : t.surfaceGlass,
          borderColor: t.border,
        },
        elevation(themeMode, 'medium'),
      ]}
      // Hardware texture keeps touch routing above Android native MapView SurfaceView
      renderToHardwareTextureAndroid
    >
      {/* iOS Sheet Grabber Handle (tap or swipe up/down) */}
      <View {...sheetPanResponder.panHandlers}>
        <TouchableOpacity
          activeOpacity={0.85}
          onPressIn={() => {
            if (minimized) onMaximize?.();
          }}
          onPress={toggleMinimized}
          style={styles.grabberArea}
        >
          <View style={[styles.grabberPill, { backgroundColor: t.grabber }]} />
        </TouchableOpacity>
      </View>

      <ScrollView
        scrollEnabled={!minimized && isScrollConstrained}
        showsVerticalScrollIndicator={!minimized && isCompactLandscape}
        bounces={false}
        nestedScrollEnabled
        keyboardShouldPersistTaps="handled"
      >
      {/* Ultra-compact bar when planning a trip so map & search stay open and relaxed */}
      {minimized && isPlanning ? (
        <View {...sheetPanResponder.panHandlers}>
          <TouchableOpacity
            activeOpacity={0.9}
            onPress={toggleMinimized}
            style={[styles.compactPlanningBar, { backgroundColor: t.surface, borderColor: t.borderSubtle }]}
          >
            <View style={styles.compactPlanningLeft}>
              <Text style={[styles.compactPlanningRange, { color: t.textPrimary }]}>
                {safeRangeKm} <Text style={[styles.compactPlanningUnit, { color: t.textTertiary }]}>km</Text>
              </Text>
              <Text style={[styles.compactPlanningMode, { color: t.textSecondary }]}>
                · {drivingModeLabel}
              </Text>
            </View>
            <View style={styles.headerRightGroup}>
              <View style={[styles.statBadge, { backgroundColor: isLowBattery ? t.dangerDim : t.brandDim }]}>
                <Text style={[styles.statBadgeText, { color: isLowBattery ? t.danger : t.brand }]}>
                  {localSoC}% SoC
                </Text>
              </View>
              <FontAwesome name="chevron-up" size={12} color={t.textTertiary} />
            </View>
          </TouchableOpacity>
        </View>
      ) : (
      /* Main Summary Header (tap or swipe up/down to expand/collapse) */
      <View {...sheetPanResponder.panHandlers}>
      <TouchableOpacity
        activeOpacity={0.9}
        onPressIn={() => {
          if (minimized) onMaximize?.();
        }}
        onPress={toggleMinimized}
        style={[
          styles.summaryCard,
          {
            backgroundColor: themeMode === 'light' ? '#0042CC' : t.surfaceRaised,
            borderColor: themeMode === 'light' ? 'rgba(0, 66, 204, 0.20)' : t.borderSubtle,
          },
        ]}
      >
        <View style={styles.headerRow}>
          <View style={[styles.vehiclePill, { backgroundColor: themeMode === 'light' ? '#FFFFFF' : t.surface }]}>
            <FontAwesome name="car" size={11} color={themeMode === 'light' ? '#0042CC' : t.brand} />
            <Text style={[styles.vehiclePillText, { color: t.textPrimary }]} numberOfLines={1}>
              {activeVehicle.modelName}
            </Text>
          </View>
          <View style={styles.headerRightGroup}>
            <View
              style={[
                styles.liveBadge,
                { backgroundColor: themeMode === 'light' ? 'rgba(255, 255, 255, 0.18)' : isLiveBoundary ? t.successDim : t.surface },
              ]}
            >
              <View
                style={[
                  styles.liveDot,
                  { backgroundColor: isLiveBoundary ? (themeMode === 'light' ? '#FF8ABF' : t.success) : t.textTertiary },
                ]}
              />
              <Text
                style={[
                  styles.liveBadgeText,
                  { color: themeMode === 'light' ? '#FFFFFF' : isLiveBoundary ? t.success : t.textTertiary },
                ]}
              >
                {isLiveBoundary ? 'Live' : 'Est.'}
              </Text>
            </View>
            <FontAwesome
              name={minimized ? 'chevron-up' : 'chevron-down'}
              size={12}
              color={themeMode === 'light' ? 'rgba(255,255,255,0.8)' : t.textTertiary}
            />
          </View>
        </View>

        <View style={styles.mainMetricRow}>
          <View style={styles.mainMetricLeft}>
            <Text style={[styles.metricLabel, { color: themeMode === 'light' ? 'rgba(255,255,255,0.8)' : t.brand }]}>
              {str.safeRange} · {drivingModeLabel.toUpperCase()}
            </Text>
            <View style={styles.metricValueRow}>
              <Text style={[styles.metricValue, { color: '#FFFFFF' }]}>{safeRangeKm}</Text>
              <Text style={[styles.metricUnit, { color: 'rgba(255,255,255,0.78)' }]}>km</Text>
              {estimatedDriveTimeMinutes > 0 && (
                <View style={styles.inlineTimeChip}>
                  <FontAwesome name="clock-o" size={10.5} color="rgba(255,255,255,0.78)" />
                  <Text style={[styles.inlineTimeText, { color: 'rgba(255,255,255,0.84)' }]}>
                    ~{formatCompactDriveTime(estimatedDriveTimeMinutes)}
                  </Text>
                </View>
              )}
            </View>
          </View>

          <View style={styles.rightPillsCol}>
            <View
              style={[
                styles.statBadge,
                { backgroundColor: isLowBattery ? t.danger : '#FF8ABF' },
              ]}
            >
              <Text
                style={[
                  styles.statBadgeText,
                  { color: isLowBattery ? '#FFFFFF' : '#000000' },
                ]}
              >
                {localSoC}% SoC
              </Text>
            </View>
            {consumptionWhPerKm > 0 && (
              <TouchableOpacity
                onPress={openConsumptionModal}
                activeOpacity={0.75}
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 4,
                  paddingHorizontal: 7,
                  paddingVertical: 2,
                  borderRadius: 999,
                  backgroundColor:
                    customConsumptionWhPerKm !== null
                      ? 'rgba(255, 138, 191, 0.24)'
                      : 'rgba(255, 255, 255, 0.14)',
                }}
              >
                <Text style={[styles.whPerKmText, { color: 'rgba(255,255,255,0.92)' }]}>
                  {customConsumptionWhPerKm !== null ? 'Custom · ' : ''}
                  {consumptionWhPerKm} Wh/km
                </Text>
                <FontAwesome name="pencil" size={9.5} color="rgba(255,255,255,0.85)" />
              </TouchableOpacity>
            )}
          </View>
        </View>

        {/* Sleek dual-segment battery bar */}
        <View style={[styles.socBarTrack, { backgroundColor: themeMode === 'light' ? 'rgba(255, 255, 255, 0.22)' : t.surfaceSunken }]}>
          {reserveFillPct > 0 && (
            <View
              style={[
                styles.socBarReserve,
                {
                  width: `${reserveFillPct}%` as `${number}%`,
                  backgroundColor: isLowBattery ? t.danger : '#FF8ABF',
                },
              ]}
            />
          )}
          {usableFillPct > 0 && (
            <View
              style={[
                styles.socBarUsable,
                {
                  width: `${usableFillPct}%` as `${number}%`,
                  backgroundColor: themeMode === 'light' ? '#FFFFFF' : t.brand,
                },
              ]}
            />
          )}
        </View>

        {!minimized && (
          <>
            <View style={[styles.divider, { backgroundColor: themeMode === 'light' ? 'rgba(255,255,255,0.20)' : t.borderSubtle }]} />

            <View style={styles.subMetricsContainer}>
              <View style={styles.subMetricCol}>
                <Text style={[styles.subMetricLabel, { color: themeMode === 'light' ? 'rgba(255,255,255,0.72)' : t.textTertiary }]}>{str.usableEnergy}</Text>
                <Text style={[styles.subMetricValue, { color: '#FFFFFF' }]}>
                  {usableBatteryKWh} <Text style={[styles.subMetricUnit, { color: themeMode === 'light' ? 'rgba(255,255,255,0.72)' : t.textTertiary }]}>kWh</Text>
                </Text>
              </View>
              <View style={[styles.subMetricDivider, { backgroundColor: themeMode === 'light' ? 'rgba(255,255,255,0.20)' : t.borderSubtle }]} />
              <View style={styles.subMetricCol}>
                <Text style={[styles.subMetricLabel, { color: themeMode === 'light' ? 'rgba(255,255,255,0.72)' : t.textTertiary }]}>{str.fullChargeSafe}</Text>
                <Text style={[styles.subMetricValue, { color: '#FFFFFF' }]}>
                  {maxBufferRangeKm} <Text style={[styles.subMetricUnit, { color: themeMode === 'light' ? 'rgba(255,255,255,0.72)' : t.textTertiary }]}>km</Text>
                </Text>
              </View>
              <View style={[styles.subMetricDivider, { backgroundColor: themeMode === 'light' ? 'rgba(255,255,255,0.20)' : t.borderSubtle }]} />
              <View style={styles.subMetricCol}>
                <Text style={[styles.subMetricLabel, { color: themeMode === 'light' ? 'rgba(255,255,255,0.72)' : t.textTertiary }]}>{str.peakCharge}</Text>
                <Text style={[styles.subMetricValue, { color: '#FFFFFF' }]}>
                  {maxDc} <Text style={[styles.subMetricUnit, { color: themeMode === 'light' ? 'rgba(255,255,255,0.72)' : t.textTertiary }]}>kW</Text>
                </Text>
              </View>
            </View>

            <View style={[styles.metaStrip, { backgroundColor: themeMode === 'light' ? '#FFFFFF' : t.surfaceSunken }]}>
              <FontAwesome name="clock-o" size={11} color={themeMode === 'light' ? '#0042CC' : t.textSecondary} />
              <Text style={[styles.timeBudgetText, { color: themeMode === 'light' ? '#000000' : t.textSecondary }]} numberOfLines={1}>
                ~{formatMinutes(estimatedTotalTravelTimeMinutes)} · {formatMinutes(estimatedDriveTimeMinutes)} drive +{' '}
                {formatMinutes(estimatedChargeTimeMinutes)} charge · {maxAc} kW AC
              </Text>
            </View>

            <View style={styles.footerInfoRow}>
              <FontAwesome
                name={isLiveBoundary ? 'check-circle' : 'info-circle'}
                size={10}
                color={themeMode === 'light' ? '#FF8ABF' : isLiveBoundary ? t.success : t.textTertiary}
              />
              <Text style={[styles.footerInfoText, { color: themeMode === 'light' ? 'rgba(255,255,255,0.78)' : t.textTertiary }]} numberOfLines={1}>
                {boundaryLabel}
                {weatherSnapshot?.isLive ? ` · ${weatherSnapshot.temperatureC}°C ${weatherSnapshot.conditionLabel}` : ''}
                {routeElevation ? ` · +${routeElevation.totalAscentM}m climb` : ''}
              </Text>
            </View>
          </>
        )}
      </TouchableOpacity>
      </View>
      )}

      {/* Expanded Controls */}
      {!minimized && (
        <View style={styles.controlSection}>
          {/* Driving Mode iOS Segmented Control */}
          <View style={[styles.sliderContainer, styles.controlCard, { backgroundColor: t.surface, borderColor: t.borderSubtle }]}>
            <View style={[styles.sliderHeader, styles.modeHeader]}>
              <View style={styles.sliderLabelRow}>
                <View style={[styles.iconChip, { backgroundColor: t.infoDim }]}>
                  <FontAwesome name="map-signs" size={12} color={t.info} />
                </View>
                <Text style={[styles.sliderLabel, { color: t.textPrimary }]}>{str.drivingMode}</Text>
              </View>
            </View>
            <View style={[styles.modeRow, { backgroundColor: t.surfaceSunken }]}>
              {DRIVING_MODES.map(({ mode, label, icon }) => {
                const active = drivingMode === mode;
                return (
                  <TouchableOpacity
                    key={mode}
                    activeOpacity={0.8}
                    onPress={() => setDrivingMode(mode)}
                    style={[
                      styles.modeSegment,
                      active && {
                        backgroundColor: t.segmentActive,
                        ...elevation(themeMode, 'soft'),
                      },
                    ]}
                  >
                    <FontAwesome name={icon} size={12} color={active ? t.brand : t.textTertiary} />
                    <Text
                      style={[
                        styles.modeSegmentText,
                        { color: active ? t.textPrimary : t.textSecondary },
                      ]}
                    >
                      {mode === 'CITY' ? str.city : mode === 'MIXED' ? str.mixed : str.highway}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>
          </View>

          {/* Current SoC Slider + 1-tap Presets */}
          <View style={[styles.sliderContainer, styles.controlCard, { backgroundColor: t.surface, borderColor: t.borderSubtle }]}>
            <View style={styles.sliderHeader}>
              <View style={styles.sliderLabelRow}>
                <View style={[styles.iconChip, { backgroundColor: t.brandDim }]}>
                  <FontAwesome name="battery-3" size={12} color={t.brand} />
                </View>
                <Text style={[styles.sliderLabel, { color: t.textPrimary }]}>{str.batteryLevel}</Text>
              </View>
              <View style={[styles.badgeWrap, { backgroundColor: t.brandDim }]}>
                <Text style={[styles.badgeText, { color: t.brand }]}>{localSoC}%</Text>
              </View>
            </View>
            <View style={styles.sliderTrackWrapper}>
              <Slider
                style={styles.slider}
                minimumValue={0}
                maximumValue={100}
                step={1}
                value={localSoC}
                onValueChange={setLocalSoC}
                onSlidingComplete={setCurrentSoC}
                minimumTrackTintColor={t.brand}
                maximumTrackTintColor={t.surfaceSunken}
                thumbTintColor={t.brand}
              />
            </View>
            <View style={styles.presetChipsRow}>
              {SOC_PRESETS.map((pct) => {
                const active = localSoC === pct;
                return (
                  <TouchableOpacity
                    key={pct}
                    activeOpacity={0.75}
                    onPress={() => {
                      setLocalSoC(pct);
                      setCurrentSoC(pct);
                    }}
                    style={[
                      styles.presetChip,
                      {
                        backgroundColor: active ? t.brandDim : t.surfaceSunken,
                        borderColor: active ? t.brand : 'transparent',
                      },
                    ]}
                  >
                    <Text
                      style={[
                        styles.presetChipText,
                        { color: active ? t.brand : t.textSecondary },
                      ]}
                    >
                      {pct}%
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>
          </View>

          {/* Air Conditioning Toggle */}
          <View style={[styles.toggleRow, { backgroundColor: t.surface, borderColor: t.borderSubtle }]}>
            <View style={[styles.iconChip, { backgroundColor: t.infoDim }]}>
              <FontAwesome name="snowflake-o" size={12} color={t.info} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={[styles.toggleLabel, { color: t.textPrimary }]}>{str.airConditioning}</Text>
              {isAirConActive && hvacImpactKm > 0 && (
                <Text style={[styles.toggleSubLabel, { color: t.textTertiary }]}>
                  Uses ~{hvacImpactKm} km in current mode
                </Text>
              )}
            </View>
            <Switch
              value={isAirConActive}
              onValueChange={toggleAirCon}
              trackColor={{ false: t.surfaceSunken, true: t.brand }}
              thumbColor="#ffffff"
            />
          </View>

          {/* Collapsible Reserve & Charge Limit */}
          <TouchableOpacity
            activeOpacity={0.75}
            onPress={() => {
              animateSheet();
              setShowAdvanced((prev) => !prev);
            }}
            style={[styles.advancedToggleRow, { backgroundColor: t.surface, borderColor: t.borderSubtle, borderWidth: 1 }]}
          >
            <FontAwesome name="shield" size={12} color={t.reserve} />
            <Text style={[styles.advancedToggleText, { color: t.textSecondary }]}>
              Reserve {localReserve}% · Charge limit {localLimit}%
            </Text>
            <FontAwesome
              name={showAdvanced ? 'chevron-up' : 'chevron-down'}
              size={11}
              color={t.textTertiary}
            />
          </TouchableOpacity>

          {showAdvanced && (
            <View style={styles.advancedSection}>
              {/* Target Reserve SoC Slider */}
              <View style={styles.sliderContainer}>
                <View style={styles.sliderHeader}>
                  <View style={styles.sliderLabelRow}>
                    <View style={[styles.iconChip, { backgroundColor: t.reserveDim }]}>
                      <FontAwesome name="shield" size={12} color={t.reserve} />
                    </View>
                    <Text style={[styles.sliderLabel, { color: t.textPrimary }]}>Reserve Buffer</Text>
                  </View>
                  <View style={[styles.badgeWrap, { backgroundColor: t.reserveDim }]}>
                    <Text style={[styles.badgeText, { color: t.reserve }]}>{localReserve}%</Text>
                  </View>
                </View>
                <View style={styles.sliderTrackWrapper}>
                  <Slider
                    style={styles.slider}
                    minimumValue={0}
                    maximumValue={50}
                    step={1}
                    value={localReserve}
                    onValueChange={setLocalReserve}
                    onSlidingComplete={setTargetReserveSoC}
                    minimumTrackTintColor={t.reserve}
                    maximumTrackTintColor={t.surfaceSunken}
                    thumbTintColor={t.reserve}
                  />
                </View>
              </View>

              {/* Preferred Charge Limit Slider */}
              <View style={styles.sliderContainer}>
                <View style={styles.sliderHeader}>
                  <View style={styles.sliderLabelRow}>
                    <View style={[styles.iconChip, { backgroundColor: t.successDim }]}>
                      <FontAwesome name="plug" size={12} color={t.success} />
                    </View>
                    <Text style={[styles.sliderLabel, { color: t.textPrimary }]}>Charge Limit</Text>
                  </View>
                  <View style={[styles.badgeWrap, { backgroundColor: t.successDim }]}>
                    <Text style={[styles.badgeText, { color: t.success }]}>{localLimit}%</Text>
                  </View>
                </View>
                <View style={styles.sliderTrackWrapper}>
                  <Slider
                    style={styles.slider}
                    minimumValue={50}
                    maximumValue={100}
                    step={5}
                    value={localLimit}
                    onValueChange={setLocalLimit}
                    onSlidingComplete={setPreferredMaxChargeSoC}
                    minimumTrackTintColor={t.success}
                    maximumTrackTintColor={t.surfaceSunken}
                    thumbTintColor={t.success}
                  />
                </View>
              </View>
            </View>
          )}

          {/* Preferred Charging Providers */}
          <View style={[styles.providerCard, { backgroundColor: t.surface, borderColor: t.borderSubtle }]}>
            <View style={styles.sliderHeader}>
              <View style={styles.sliderLabelRow}>
                <View style={[styles.iconChip, { backgroundColor: t.reserveDim }]}>
                  <FontAwesome name="star" size={12} color={t.reserve} />
                </View>
                <Text style={[styles.sliderLabel, { color: t.textPrimary }]}>{str.preferredProviders}</Text>
              </View>
              <View
                style={[
                  styles.badgeWrap,
                  { backgroundColor: preferredProviders.length > 0 ? t.brandDim : t.surfaceSunken },
                ]}
              >
                <Text
                  style={[
                    styles.badgeText,
                    { color: preferredProviders.length > 0 ? t.brand : t.textTertiary },
                  ]}
                >
                  {preferredProviders.length > 0 ? `${preferredProviders.length} selected` : str.any}
                </Text>
              </View>
            </View>

            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.providerChipsRow}
            >
              <TouchableOpacity
                activeOpacity={0.8}
                onPress={clearPreferredProviders}
                style={[
                  styles.providerChip,
                  {
                    backgroundColor: preferredProviders.length === 0 ? t.brandDim : t.surfaceSunken,
                    borderColor: preferredProviders.length === 0 ? t.brand : t.borderSubtle,
                  },
                ]}
              >
                <Text
                  style={[
                    styles.providerChipText,
                    { color: preferredProviders.length === 0 ? t.brand : t.textSecondary },
                  ]}
                >
                  {str.allNetworks}
                </Text>
              </TouchableOpacity>

              {THAILAND_CHARGING_PROVIDERS.map((provider) => {
                const selected = preferredProviders.includes(provider.id);
                return (
                  <TouchableOpacity
                    key={provider.id}
                    activeOpacity={0.8}
                    onPress={() => togglePreferredProvider(provider.id)}
                    style={[
                      styles.providerChip,
                      {
                        backgroundColor: selected ? t.brandDim : t.surfaceSunken,
                        borderColor: selected ? provider.color : t.borderSubtle,
                      },
                    ]}
                  >
                    <View style={[styles.providerDot, { backgroundColor: provider.color }]} />
                    <Text
                      style={[
                        styles.providerChipText,
                        { color: selected ? t.textPrimary : t.textSecondary },
                      ]}
                    >
                      {provider.shortName}
                    </Text>
                    {selected && <FontAwesome name="check" size={9} color={provider.color} />}
                  </TouchableOpacity>
                );
              })}
            </ScrollView>

            {preferredProviders.length > 0 && (
              <View style={[styles.strictRow, { borderTopColor: t.borderSubtle }]}>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.strictLabel, { color: t.textSecondary }]}>
                    Prefer exclusively (filter map pins)
                  </Text>
                </View>
                <Switch
                  value={strictPreferredProviders}
                  onValueChange={setStrictPreferredProviders}
                  trackColor={{ false: t.surfaceSunken, true: t.brand }}
                  thumbColor="#ffffff"
                />
              </View>
            )}
          </View>
        </View>
      )}
      </ScrollView>

      <Modal
        visible={consumptionModalVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setConsumptionModalVisible(false)}
      >
        <View
          style={{
            flex: 1,
            backgroundColor: 'rgba(0,0,0,0.52)',
            justifyContent: 'center',
            padding: 20,
          }}
        >
          <View
            style={{
              backgroundColor: t.surface,
              borderRadius: radius.xl,
              padding: 18,
              borderWidth: 1,
              borderColor: t.border,
            }}
          >
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
              <Text style={{ fontSize: 16, fontWeight: '800', color: t.textPrimary }}>
                {isTh ? 'กำหนดอัตราสิ้นเปลืองเอง' : 'Custom Energy Consumption'}
              </Text>
              <TouchableOpacity onPress={() => setConsumptionModalVisible(false)} style={{ padding: 4 }}>
                <FontAwesome name="close" size={16} color={t.textSecondary} />
              </TouchableOpacity>
            </View>

            <Text style={{ fontSize: 12.5, lineHeight: 18, color: t.textSecondary, marginBottom: 12 }}>
              {isTh
                ? 'กรอกอัตราสิ้นเปลืองจริงจากหน้าปัดรถ (เช่น 16.5 kWh/100km หรือ 165 Wh/km) เพื่อให้วงกลมระยะทางตรงกับสไตล์การขับของคุณ กด "Auto" เพื่อกลับไปใช้ค่าคำนวณตามโหมดและสภาพอากาศ'
                : 'Enter real-world consumption from your car’s trip computer (e.g. 16.5 kWh/100km or 165 Wh/km) to match your driving style. Tap "Auto" to return to mode & weather calculation.'}
            </Text>

            <View style={{ flexDirection: 'row', gap: 6, marginBottom: 12 }}>
              {(
                [
                  { id: 'kwh100', label: 'kWh/100km' },
                  { id: 'whkm', label: 'Wh/km' },
                  { id: 'kmkwh', label: 'km/kWh' },
                ] as const
              ).map((u) => {
                const active = consumptionUnit === u.id;
                return (
                  <TouchableOpacity
                    key={u.id}
                    onPress={() => switchConsumptionUnit(u.id)}
                    style={{
                      flex: 1,
                      paddingVertical: 8,
                      borderRadius: radius.md,
                      alignItems: 'center',
                      backgroundColor: active ? t.brand : t.surfaceRaised,
                      borderWidth: 1,
                      borderColor: active ? t.brand : t.borderSubtle,
                    }}
                  >
                    <Text
                      style={{
                        fontSize: 12,
                        fontWeight: '700',
                        color: active ? '#FFFFFF' : t.textSecondary,
                      }}
                    >
                      {u.label}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>

            <TextInput
              value={consumptionInput}
              onChangeText={(txt) => {
                setConsumptionInput(txt);
                setConsumptionError('');
              }}
              keyboardType="decimal-pad"
              placeholder={consumptionUnit === 'kwh100' ? '16.5' : consumptionUnit === 'kmkwh' ? '6.1' : '165'}
              placeholderTextColor={t.textTertiary}
              style={{
                backgroundColor: t.surfaceRaised,
                borderWidth: 1,
                borderColor: consumptionError ? t.danger : t.borderSubtle,
                borderRadius: radius.md,
                paddingHorizontal: 14,
                paddingVertical: 11,
                fontSize: 18,
                fontWeight: '800',
                color: t.textPrimary,
                marginBottom: 8,
              }}
            />

            {consumptionError ? (
              <Text style={{ fontSize: 12, color: t.danger, marginBottom: 10 }}>{consumptionError}</Text>
            ) : (
              <Text style={{ fontSize: 11.5, color: t.textTertiary, marginBottom: 12 }}>
                {isTh
                  ? 'ช่วงแนะนำ: 8.0–35.0 kWh/100km (หรือ 80–350 Wh/km)'
                  : 'Valid range: 80–350 Wh/km (8.0–35.0 kWh/100km)'}
              </Text>
            )}

            <View style={{ flexDirection: 'row', gap: 10 }}>
              <TouchableOpacity
                onPress={() => {
                  setCustomConsumptionWhPerKm(null);
                  setConsumptionModalVisible(false);
                }}
                style={{
                  flex: 1,
                  paddingVertical: 11,
                  borderRadius: radius.md,
                  alignItems: 'center',
                  backgroundColor: t.surfaceRaised,
                  borderWidth: 1,
                  borderColor: t.borderSubtle,
                }}
              >
                <Text style={{ fontSize: 13.5, fontWeight: '700', color: t.textPrimary }}>
                  {isTh ? 'Auto (มาตรฐาน)' : 'Auto (Default)'}
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={applyCustomConsumption}
                style={{
                  flex: 1,
                  paddingVertical: 11,
                  borderRadius: radius.md,
                  alignItems: 'center',
                  backgroundColor: t.brand,
                }}
              >
                <Text style={{ fontSize: 13.5, fontWeight: '700', color: '#FFFFFF' }}>
                  {isTh ? 'ใช้ค่านี้' : 'Apply'}
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    borderRadius: radius.panel,
    marginHorizontal: spacing.md,
    marginBottom: spacing.md,
    paddingHorizontal: 14,
    paddingBottom: 14,
    paddingTop: 6,
    borderWidth: 1,
  },
  splitContainer: {
    marginHorizontal: 0,
    marginBottom: 0,
  },
  absoluteBottom: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    zIndex: 99,
  },
  grabberArea: {
    alignItems: 'center',
    paddingVertical: 6,
  },
  grabberPill: {
    width: 38,
    height: 4.5,
    borderRadius: 3,
  },
  summaryCard: {
    borderRadius: radius.card,
    padding: 14,
    borderWidth: 1,
  },
  headerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
    gap: 8,
  },
  headerRightGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  vehiclePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: radius.pill,
    flexShrink: 1,
  },
  vehiclePillText: {
    fontSize: 12,
    fontWeight: '600',
    flexShrink: 1,
  },
  liveBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: radius.pill,
  },
  liveDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  liveBadgeText: {
    fontSize: 10,
    fontWeight: '700',
  },
  mainMetricRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-end',
  },
  mainMetricLeft: {
    flexShrink: 1,
    marginRight: 8,
  },
  inlineTimeChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    marginLeft: 8,
    marginBottom: 7,
  },
  inlineTimeText: {
    fontSize: 12,
    fontWeight: '600',
  },
  socBarTrack: {
    height: 5,
    borderRadius: 3,
    flexDirection: 'row',
    overflow: 'hidden',
    marginTop: 8,
  },
  socBarReserve: {
    height: '100%',
  },
  socBarUsable: {
    height: '100%',
  },
  rightPillsCol: {
    alignItems: 'flex-end',
    gap: 4,
    marginBottom: 4,
  },
  statBadge: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: radius.pill,
  },
  statBadgeText: {
    fontSize: 12,
    fontWeight: '700',
  },
  whPerKmText: {
    fontSize: 11,
    fontWeight: '600',
  },
  metricLabel: {
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 1.1,
  },
  metricValueRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
  },
  metricValue: {
    fontSize: 36,
    fontWeight: '700',
    letterSpacing: -1,
  },
  metricUnit: {
    fontSize: 15,
    fontWeight: '600',
    marginLeft: 5,
    marginBottom: 6,
  },
  divider: {
    height: StyleSheet.hairlineWidth,
    marginVertical: 10,
  },
  subMetricsContainer: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  subMetricCol: {
    flex: 1,
  },
  subMetricDivider: {
    width: StyleSheet.hairlineWidth,
    height: 26,
    marginHorizontal: 10,
  },
  subMetricLabel: {
    fontSize: 10,
    fontWeight: '600',
    marginBottom: 3,
  },
  subMetricValue: {
    fontSize: 15,
    fontWeight: '700',
  },
  subMetricUnit: {
    fontSize: 11,
    fontWeight: '500',
  },
  metaStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 10,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: radius.sm,
  },
  timeBudgetText: {
    fontSize: 11,
    fontWeight: '500',
    flex: 1,
  },
  footerInfoRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    marginTop: 8,
  },
  footerInfoText: {
    fontSize: 10.5,
    fontWeight: '500',
  },
  controlSection: {
    marginTop: 12,
  },
  sliderContainer: {
    marginBottom: 8,
  },
  controlCard: {
    borderRadius: 16,
    borderWidth: 1,
    padding: 12,
  },
  sliderHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 2,
  },
  sliderLabelRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  iconChip: {
    width: 28,
    height: 28,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 10,
  },
  sliderLabel: {
    fontSize: 14,
    fontWeight: '600',
  },
  badgeWrap: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: radius.pill,
  },
  badgeText: {
    fontSize: 12,
    fontWeight: '700',
  },
  slider: {
    width: '100%',
    height: 32,
  },
  sliderTrackWrapper: {
    paddingHorizontal: 8,
  },
  modeHeader: {
    marginBottom: 8,
  },
  modeRow: {
    flexDirection: 'row',
    borderRadius: radius.md,
    padding: 3,
    gap: 3,
  },
  modeSegment: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingVertical: 8,
    paddingHorizontal: 6,
    borderRadius: radius.sm,
  },
  modeSegmentText: {
    fontSize: 12,
    fontWeight: '600',
  },
  toggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 4,
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: radius.lg,
    borderWidth: 1,
  },
  toggleLabel: {
    fontSize: 14,
    fontWeight: '600',
  },
  toggleSubLabel: {
    fontSize: 11,
    fontWeight: '500',
    marginTop: 1,
  },
  providerCard: {
    marginTop: 8,
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: radius.lg,
    borderWidth: 1,
  },
  providerChipsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingTop: 8,
    paddingBottom: 2,
  },
  providerChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: radius.pill,
    borderWidth: 1,
  },
  providerDot: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
  },
  providerChipText: {
    fontSize: 11.5,
    fontWeight: '600',
  },
  strictRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 8,
    paddingTop: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  strictLabel: {
    fontSize: 11.5,
    fontWeight: '500',
  },
  quickActionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 12,
  },
  quickChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: radius.pill,
  },
  quickChipRight: {
    marginLeft: 'auto',
  },
  quickChipText: {
    fontSize: 12,
    fontWeight: '600',
  },
  presetChipsRow: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 6,
  },
  presetChip: {
    flex: 1,
    paddingVertical: 7,
    borderRadius: radius.pill,
    borderWidth: 1,
    alignItems: 'center',
  },
  presetChipText: {
    fontSize: 12,
    fontWeight: '700',
  },
  advancedToggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 12,
    paddingVertical: 11,
    paddingHorizontal: 14,
    borderRadius: 14,
  },
  advancedToggleText: {
    flex: 1,
    fontSize: 12.5,
    fontWeight: '600',
  },
  advancedSection: {
    marginTop: 14,
  },
  compactPlanningBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderRadius: 18,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  compactPlanningLeft: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 4,
  },
  compactPlanningRange: {
    fontSize: 19,
    fontWeight: '700',
    letterSpacing: -0.4,
  },
  compactPlanningUnit: {
    fontSize: 12,
    fontWeight: '600',
  },
  compactPlanningMode: {
    fontSize: 12.5,
    fontWeight: '600',
  },
});
