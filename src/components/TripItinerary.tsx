import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Animated,
  NativeScrollEvent,
  NativeSyntheticEvent,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  Vibration,
  View,
} from 'react-native';
import { FontAwesome } from '@expo/vector-icons';
import { useShallow } from 'zustand/react/shallow';
import { SmartTripPlan } from '../features/tripPlanner/types';
import { Theme, radius } from '../theme/tokens';
import { openDirections } from '../utils/NavigationService';
import { formatMinutes } from '../utils/formatMinutes';
import { matchStationProvider } from '../constants/chargingProviders';
import { useEVStore } from '../store/useEVStore';

export interface PlanOption {
  index: 0 | 1;
  number: 1 | 2;
  label: string;
  tag: string;
  plan: SmartTripPlan;
}

const EnvironmentTelemetryStrip: React.FC<{ theme: Theme }> = ({ theme: t }) => {
  const { weatherSnapshot, routeElevation, language } = useEVStore(
    useShallow((s) => ({
      weatherSnapshot: s.weatherSnapshot,
      routeElevation: s.routeElevation,
      language: s.language,
    }))
  );

  if (!weatherSnapshot?.isLive && !routeElevation?.isLive) {
    return null;
  }

  const isTh = language === 'th';

  return (
    <View style={[styles.envStrip, { borderTopColor: t.borderSubtle }]}>
      {weatherSnapshot?.isLive && (
        <View style={styles.envChip}>
          <FontAwesome
            name={weatherSnapshot.precipitationMm >= 0.2 ? 'tint' : 'sun-o'}
            size={10.5}
            color={weatherSnapshot.precipitationMm >= 0.2 ? t.info : t.reserve}
          />
          <Text style={[styles.envText, { color: t.textSecondary }]} numberOfLines={1}>
            {weatherSnapshot.temperatureC}°C · {weatherSnapshot.conditionLabel}
          </Text>
        </View>
      )}
      {weatherSnapshot?.isLive && routeElevation?.isLive && (
        <View style={[styles.envDot, { backgroundColor: t.border }]} />
      )}
      {routeElevation?.isLive && (
        <View style={styles.envChip}>
          <FontAwesome name="area-chart" size={10} color={t.brand} />
          <Text style={[styles.envText, { color: t.textSecondary }]} numberOfLines={1}>
            {isTh ? 'ความชัน' : 'Elev'} +{routeElevation.totalAscentM}m / -{routeElevation.totalDescentM}m
          </Text>
        </View>
      )}
    </View>
  );
};

interface TripItineraryProps {
  plan: SmartTripPlan | null;
  isCalculating: boolean;
  theme: Theme;
  destinationLabel?: string;
  maxBodyHeight?: number;
  /** Currently previewed plan index (0 = Plan 1, 1 = Plan 2) while comparing plans. */
  previewPlanIndex: 0 | 1;
  onPreviewPlanIndexChange: (index: 0 | 1) => void;
  /** Called when the user confirms a plan — locks the active trip & pushes to Dynamic Island. */
  onConfirmPlan: (index: 0 | 1, chosenPlan: SmartTripPlan) => void;
}

/**
 * Swipeable multi-plan comparison view (Plan 1 vs Plan 2) with smooth animated segmented tabs
 * and a clear "Select Plan 1 / 2" confirmation button.
 */
export const TripItinerary: React.FC<TripItineraryProps> = ({
  plan,
  isCalculating,
  theme: t,
  maxBodyHeight = 240,
  previewPlanIndex,
  onPreviewPlanIndexChange,
  onConfirmPlan,
}) => {
  const [containerWidth, setContainerWidth] = useState(0);
  const pagerRef = useRef<React.ComponentRef<typeof Animated.ScrollView>>(null);
  const scrollX = useRef(new Animated.Value(0)).current;

  const planOptions = useMemo<PlanOption[]>(() => {
    if (!plan || !plan.reachable) return [];
    const list: PlanOption[] = [
      {
        index: 0,
        number: 1,
        label: 'Plan 1',
        tag: plan.directRoute ? 'Direct' : 'Recommended',
        plan,
      },
    ];
    if (plan.alternative && plan.alternative.reachable) {
      const isBackup = plan.stops[0]?.station.status !== 'AVAILABLE';
      list.push({
        index: 1,
        number: 2,
        label: 'Plan 2',
        tag: isBackup ? 'Backup' : 'Alternative',
        plan: plan.alternative,
      });
    }
    return list;
  }, [plan]);

  // Reset pager smoothly to Plan 1 whenever a brand-new plan arrives
  useEffect(() => {
    if (containerWidth > 0 && pagerRef.current) {
      const targetIdx = previewPlanIndex < planOptions.length ? previewPlanIndex : 0;
      pagerRef.current.scrollTo({ x: targetIdx * containerWidth, animated: false });
      scrollX.setValue(targetIdx * containerWidth);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plan, containerWidth]);

  if (isCalculating) {
    return (
      <View style={styles.statusRow}>
        <ActivityIndicator size="small" color={t.brand} />
        <Text style={[styles.statusText, { color: t.textSecondary }]}>
          Finding the fastest EV route &amp; chargers…
        </Text>
      </View>
    );
  }

  if (!plan) {
    return (
      <View style={styles.statusRow}>
        <FontAwesome name="map-o" size={13} color={t.textTertiary} />
        <Text style={[styles.statusText, { color: t.textSecondary }]}>
          Search above or long-press anywhere on the map to plan a trip.
        </Text>
      </View>
    );
  }

  if (!plan.reachable) {
    return (
      <View style={[styles.alertCard, { backgroundColor: t.dangerDim }]}>
        <FontAwesome name="exclamation-triangle" size={14} color={t.danger} />
        <Text style={[styles.statusText, { color: t.danger }]}>
          Destination is out of reach — no viable charging path found within current battery settings.
        </Text>
      </View>
    );
  }

  const activeOption = planOptions[previewPlanIndex] ?? planOptions[0];
  const hasMultiplePlans = planOptions.length > 1;

  const handleTabPress = (index: 0 | 1) => {
    onPreviewPlanIndexChange(index);
    if (containerWidth > 0) {
      pagerRef.current?.scrollTo({ x: index * containerWidth, animated: true });
    }
  };

  const handleMomentumEnd = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    if (containerWidth <= 0) return;
    const rawIndex = Math.round(e.nativeEvent.contentOffset.x / containerWidth);
    const clampedIndex: 0 | 1 = rawIndex >= 1 && planOptions.length > 1 ? 1 : 0;
    if (clampedIndex !== previewPlanIndex) {
      onPreviewPlanIndexChange(clampedIndex);
    }
  };

  const tabWidth = containerWidth > 0 ? (containerWidth - 6) / Math.max(1, planOptions.length) : 0;
  const indicatorTranslateX =
    containerWidth > 0 && hasMultiplePlans
      ? scrollX.interpolate({
          inputRange: [0, containerWidth],
          outputRange: [0, tabWidth],
          extrapolate: 'clamp',
        })
      : 0;

  return (
    <View
      onLayout={(e) => {
        const w = Math.floor(e.nativeEvent.layout.width);
        if (w > 0 && Math.abs(w - containerWidth) > 1) {
          setContainerWidth(w);
        }
      }}
    >
      {/* Numbered Smooth Sliding Tab Bar: Plan 1 vs Plan 2 */}
      {hasMultiplePlans && (
        <View style={styles.tabHeaderWrap}>
          <View style={[styles.tabBar, { backgroundColor: t.surfaceSunken, borderColor: t.borderSubtle }]}>
            {tabWidth > 0 && (
              <Animated.View
                pointerEvents="none"
                style={[
                  styles.slidingTabPill,
                  {
                    width: tabWidth,
                    backgroundColor: t.segmentActive,
                    transform: [{ translateX: indicatorTranslateX }],
                  },
                ]}
              />
            )}
            {planOptions.map((opt) => {
              const isSelected = previewPlanIndex === opt.index;
              const optTime = opt.plan.directRoute
                ? opt.plan.totalDriveTimeMinutes
                : opt.plan.totalTripTimeMinutes;
              return (
                <TouchableOpacity
                  key={opt.number}
                  activeOpacity={0.85}
                  onPress={() => handleTabPress(opt.index)}
                  style={styles.tabButton}
                >
                  <View style={styles.tabTopLine}>
                    <View
                      style={[
                        styles.planNumBadge,
                        { backgroundColor: isSelected ? t.brand : t.surfaceRaised },
                      ]}
                    >
                      <Text
                        style={[
                          styles.planNumText,
                          { color: isSelected ? '#FFFFFF' : t.textSecondary },
                        ]}
                      >
                        {opt.number}
                      </Text>
                    </View>
                    <Text
                      style={[
                        styles.tabTitle,
                        { color: isSelected ? t.textPrimary : t.textSecondary },
                      ]}
                      numberOfLines={1}
                    >
                      {opt.label}
                    </Text>
                    <Text
                      style={[
                        styles.tabTag,
                        { color: isSelected ? t.brand : t.textTertiary },
                      ]}
                      numberOfLines={1}
                    >
                      {opt.tag}
                    </Text>
                  </View>
                  <Text
                    style={[
                      styles.tabSubStat,
                      { color: isSelected ? t.textSecondary : t.textTertiary },
                    ]}
                    numberOfLines={1}
                  >
                    {opt.plan.directRoute
                      ? `Direct · ${formatMinutes(optTime)}`
                      : `${opt.plan.stops.length} stop${opt.plan.stops.length > 1 ? 's' : ''} · ${formatMinutes(optTime)} · ${opt.plan.totalDistanceKm.toFixed(0)} km`}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>

          <View style={styles.swipeHintRow}>
            <View style={styles.dotRow}>
              {planOptions.map((opt) => (
                <View
                  key={opt.number}
                  style={[
                    styles.pageDot,
                    {
                      backgroundColor: previewPlanIndex === opt.index ? t.brand : t.border,
                      width: previewPlanIndex === opt.index ? 14 : 5,
                    },
                  ]}
                />
              ))}
            </View>
            <Text style={[styles.swipeHintText, { color: t.textTertiary }]}>
              Swipe left/right to compare Plan 1 &amp; 2
            </Text>
          </View>
        </View>
      )}

      {/* Horizontal Smooth Paged Plan Comparison */}
      {containerWidth > 0 && (
        <Animated.ScrollView
          ref={pagerRef}
          horizontal
          pagingEnabled
          nestedScrollEnabled
          decelerationRate="fast"
          showsHorizontalScrollIndicator={false}
          scrollEnabled={hasMultiplePlans}
          scrollEventThrottle={16}
          onScroll={Animated.event(
            [{ nativeEvent: { contentOffset: { x: scrollX } } }],
            { useNativeDriver: true }
          )}
          onMomentumScrollEnd={handleMomentumEnd}
          keyboardShouldPersistTaps="handled"
        >
          {planOptions.map((opt) => (
            <View key={opt.number} style={{ width: containerWidth }}>
              <ScrollView
                style={{ maxHeight: Math.max(150, maxBodyHeight) }}
                showsVerticalScrollIndicator={true}
                nestedScrollEnabled
                keyboardShouldPersistTaps="handled"
              >
                <PlanDetailBody option={opt} theme={t} />
              </ScrollView>
            </View>
          ))}
        </Animated.ScrollView>
      )}

      {/* Primary Confirmation CTA — locks active trip & activates Dynamic Island */}
      {activeOption && (
        <TouchableOpacity
          style={[styles.confirmPlanButton, { backgroundColor: t.mode === 'light' ? '#000000' : t.brand }]}
          activeOpacity={0.88}
          onPress={() => {
            Vibration.vibrate(12);
            onConfirmPlan(activeOption.index, activeOption.plan);
          }}
        >
          <FontAwesome name="check-circle" size={15} color="#FFFFFF" />
          <Text style={[styles.confirmPlanButtonText, { color: '#FFFFFF' }]}>
            {hasMultiplePlans
              ? `Select ${activeOption.label} (${activeOption.tag})`
              : activeOption.plan.directRoute
              ? 'Select Direct Plan'
              : 'Select Plan 1'}
          </Text>
        </TouchableOpacity>
      )}
    </View>
  );
};

/**
 * Compact, sleek Active Trip Summary Card displayed on HomeScreen once the user confirms a plan
 * (mirrors the rich summary feel of the expanded Pill + 1-tap Navigate + expandable full stops).
 */
export const ActiveTripSummaryCard: React.FC<{
  plan: SmartTripPlan;
  planNumber: 1 | 2;
  destinationLabel?: string;
  theme: Theme;
  maxStopsHeight?: number;
  onChangePlan: () => void;
  onEndTrip: () => void;
}> = ({
  plan,
  planNumber,
  destinationLabel,
  theme: t,
  maxStopsHeight = 200,
  onChangePlan,
  onEndTrip,
}) => {
  const [showAllStops, setShowAllStops] = useState(false);
  const firstStop = plan.stops[0];
  const firstStopBrand = firstStop ? matchStationProvider(firstStop.station) : null;
  const totalTimeMin = plan.directRoute ? plan.totalDriveTimeMinutes : plan.totalTripTimeMinutes;

  const openNavigation = () => {
    if (plan.legs.length === 0) return;
    const origin = plan.legs[0].from;
    const destination = plan.legs[plan.legs.length - 1].to;
    const waypoints = plan.stops.map((stop) => ({
      latitude: stop.station.latitude,
      longitude: stop.station.longitude,
    }));
    void openDirections(destination, {
      origin,
      waypoints,
      destinationLabel,
    });
  };

  const handleNavigatePress = () => {
    const hasSimulatedStop = plan.stops.some((stop) => stop.station.isSimulated);
    if (hasSimulatedStop) {
      Alert.alert(
        'Estimated Charging Location',
        "This route includes a simulated charging stop that isn't a confirmed real-world station — your maps app may not find an exact entrance. Continue anyway?",
        [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Continue', onPress: openNavigation },
        ]
      );
      return;
    }
    openNavigation();
  };

  return (
    <View>
      {/* Top Row: Live Plan Badge + Destination + Change/End Actions */}
      <View style={styles.activeHeaderRow}>
        <View style={styles.activeTitleGroup}>
          <View style={[styles.activePlanBadge, { backgroundColor: t.brandDim }]}>
            <View style={[styles.activeLiveDot, { backgroundColor: t.success }]} />
            <Text style={[styles.activePlanBadgeText, { color: t.brand }]}>
              Plan {planNumber}
            </Text>
          </View>
          <Text style={[styles.activeDestText, { color: t.textPrimary }]} numberOfLines={1}>
            {destinationLabel?.trim() || 'Active EV Trip'}
          </Text>
        </View>

        <View style={styles.activeHeaderActions}>
          <TouchableOpacity
            onPress={onChangePlan}
            style={[styles.activeGhostBtn, { backgroundColor: t.surfaceSunken }]}
            activeOpacity={0.8}
          >
            <FontAwesome name="exchange" size={10} color={t.textSecondary} />
            <Text style={[styles.activeGhostBtnText, { color: t.textSecondary }]}>Switch</Text>
          </TouchableOpacity>
          <TouchableOpacity
            onPress={onEndTrip}
            style={[styles.activeCloseBtn, { backgroundColor: t.dangerDim }]}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          >
            <FontAwesome name="close" size={11} color={t.danger} />
          </TouchableOpacity>
        </View>
      </View>

      {/* Core Metrics + Weather & Elevation unified card */}
      <View style={[styles.activeMetricsCard, { backgroundColor: t.surfaceSunken }]}>
        <View style={styles.activeMetricsInnerRow}>
          <View style={styles.activeMetricCell}>
            <Text style={[styles.activeMetricVal, { color: t.textPrimary }]}>
              {plan.totalDistanceKm.toFixed(0)} km
            </Text>
            <Text style={[styles.activeMetricLbl, { color: t.textTertiary }]}>Distance</Text>
          </View>
          <View style={[styles.activeMetricDiv, { backgroundColor: t.borderSubtle }]} />
          <View style={styles.activeMetricCell}>
            <Text style={[styles.activeMetricVal, { color: t.brand }]}>
              {formatMinutes(totalTimeMin)}
            </Text>
            <Text style={[styles.activeMetricLbl, { color: t.textTertiary }]}>
              {plan.directRoute ? 'Drive time' : `${plan.stops.length} stop${plan.stops.length > 1 ? 's' : ''}`}
            </Text>
          </View>
          <View style={[styles.activeMetricDiv, { backgroundColor: t.borderSubtle }]} />
          <View style={styles.activeMetricCell}>
            <Text style={[styles.activeMetricVal, { color: t.success }]}>
              ~{plan.finalArrivalSoC}%
            </Text>
            <Text style={[styles.activeMetricLbl, { color: t.textTertiary }]}>At Arrival</Text>
          </View>
        </View>
        <EnvironmentTelemetryStrip theme={t} />
      </View>

      {/* Next Charging Stop / Direct Status + 1-Tap Navigate CTA */}
      <View style={[styles.activeNextStopBox, { backgroundColor: t.surfaceSunken, borderColor: t.borderSubtle }]}>
        {plan.directRoute || !firstStop ? (
          <View style={{ flex: 1 }}>
            <Text style={[styles.activeNextLabel, { color: t.success }]}>DIRECT ROUTE · NO STOPS</Text>
            <Text style={[styles.activeNextTitle, { color: t.textPrimary }]} numberOfLines={1}>
              Ready to drive straight to destination
            </Text>
            <Text style={[styles.activeNextSub, { color: t.textSecondary }]} numberOfLines={1}>
              Dynamic Island live · arrive ~{plan.finalArrivalSoC}% SoC
            </Text>
          </View>
        ) : (
          <View style={{ flex: 1 }}>
            <View style={styles.activeNextLabelRow}>
              <Text style={[styles.activeNextLabel, { color: t.brand }]}>NEXT STOP 1 OF {plan.stops.length}</Text>
              {firstStopBrand && (
                <View style={[styles.miniBrandPill, { backgroundColor: firstStopBrand.color }]}>
                  <Text style={styles.miniBrandPillText}>{firstStopBrand.badgeText}</Text>
                </View>
              )}
            </View>
            <Text style={[styles.activeNextTitle, { color: t.textPrimary }]} numberOfLines={1}>
              {firstStop.station.name}
            </Text>
            <Text style={[styles.activeNextSub, { color: t.textSecondary }]} numberOfLines={1}>
              {firstStop.station.powerKW} kW {firstStop.station.type} · {firstStop.arrivalSoC}% → {firstStop.departureSoC}% ({formatMinutes(firstStop.chargeTimeMinutes)})
            </Text>
          </View>
        )}

        <TouchableOpacity
          style={[styles.activeNavigateBtn, { backgroundColor: t.info }]}
          onPress={handleNavigatePress}
          activeOpacity={0.86}
        >
          <FontAwesome name="location-arrow" size={13} color="#FFFFFF" />
          <Text style={styles.activeNavigateBtnText}>Navigate</Text>
        </TouchableOpacity>
      </View>

      {/* Optional Expandable Full Timeline */}
      {!plan.directRoute && plan.stops.length > 0 && (
        <>
          <TouchableOpacity
            onPress={() => setShowAllStops((prev) => !prev)}
            activeOpacity={0.75}
            style={styles.expandStopsToggle}
          >
            <Text style={[styles.expandStopsText, { color: t.textSecondary }]}>
              {showAllStops ? 'Hide full stop timeline' : `View all ${plan.stops.length} charging stops`}
            </Text>
            <FontAwesome
              name={showAllStops ? 'chevron-up' : 'chevron-down'}
              size={10}
              color={t.textTertiary}
            />
          </TouchableOpacity>

          {showAllStops && (
            <ScrollView
              style={{ maxHeight: maxStopsHeight, marginTop: 6 }}
              showsVerticalScrollIndicator={true}
              nestedScrollEnabled
            >
              <PlanTimelineList plan={plan} theme={t} />
            </ScrollView>
          )}
        </>
      )}
    </View>
  );
};

const PlanDetailBody: React.FC<{ option: PlanOption; theme: Theme }> = ({ option, theme: t }) => {
  const { plan } = option;

  if (plan.directRoute) {
    return (
      <View style={[styles.directBanner, { backgroundColor: t.successDim }]}>
        <FontAwesome name="check-circle" size={16} color={t.success} />
        <View style={{ flex: 1, marginLeft: 10 }}>
          <Text style={[styles.directTitle, { color: t.success }]}>
            {option.label} · Direct trip (No charging needed)
          </Text>
          <Text style={[styles.directMeta, { color: t.textSecondary }]}>
            {plan.totalDistanceKm.toFixed(0)} km · ~{formatMinutes(plan.totalDriveTimeMinutes)} · arrive with ~{plan.finalArrivalSoC}% battery
          </Text>
        </View>
      </View>
    );
  }

  return (
    <View>
      {/* Plan Summary Header */}
      <View style={[styles.summaryBanner, { backgroundColor: t.surfaceSunken }]}>
        <View style={[styles.summaryPlanBadge, { backgroundColor: t.brand }]}>
          <Text style={[styles.summaryPlanBadgeText, { color: t.brandText }]}>{option.number}</Text>
        </View>
        <View style={{ flex: 1 }}>
          <Text style={[styles.summaryText, { color: t.textPrimary }]}>
            {option.label} · {plan.stops.length} charging stop{plan.stops.length > 1 ? 's' : ''} · {plan.totalDistanceKm.toFixed(0)} km
          </Text>
          <Text style={[styles.summarySubText, { color: t.textSecondary }]}>
            ~{formatMinutes(plan.totalDriveTimeMinutes)} drive + {formatMinutes(plan.totalChargeTimeMinutes)} charge ·{' '}
            {formatMinutes(plan.totalTripTimeMinutes)} total
          </Text>
        </View>
      </View>

      <PlanTimelineList plan={plan} theme={t} />
    </View>
  );
};

const PlanTimelineList: React.FC<{ plan: SmartTripPlan; theme: Theme }> = ({ plan, theme: t }) => (
  <View style={styles.timeline}>
    {plan.legs.map((leg, index) => {
      const stop = plan.stops[index];
      const brand = stop ? matchStationProvider(stop.station) : null;
      return (
        <View key={index}>
          <View style={styles.legRow}>
            <View style={[styles.legLine, { backgroundColor: t.border }]} />
            <FontAwesome name="road" size={10} color={t.textTertiary} style={styles.legIcon} />
            <Text style={[styles.legText, { color: t.textSecondary }]}>
              Drive {leg.distanceKm.toFixed(0)} km · ~{formatMinutes(leg.driveTimeMinutes)}
            </Text>
          </View>

          {stop && (
            <View style={[styles.stopCard, { backgroundColor: t.surfaceSunken, borderColor: t.borderSubtle }]}>
              <View style={styles.stopRow}>
                <View style={[styles.stopBadge, { backgroundColor: brand?.color || t.brand }]}>
                  <Text style={styles.stopBadgeText}>{index + 1}</Text>
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.stopName, { color: t.textPrimary }]} numberOfLines={1}>
                    {stop.station.name}
                  </Text>
                  <Text style={[styles.stopMeta, { color: t.textSecondary }]}>
                    {stop.station.powerKW} kW {stop.station.type} · {stop.arrivalSoC}% → {stop.departureSoC}% (+{stop.energyAddedKWh} kWh)
                  </Text>
                  <View style={styles.laneBadgeRow}>
                    {stop.isPreferredProvider && (
                      <View style={[styles.lanePill, { backgroundColor: t.brandDim }]}>
                        <FontAwesome name="star" size={8} color={t.brand} />
                        <Text style={[styles.lanePillText, { color: t.brand }]}>
                          {stop.providerLabel || 'Preferred'}
                        </Text>
                      </View>
                    )}
                    {stop.isSameLane && !stop.isDeepSoi ? (
                      <View style={[styles.lanePill, { backgroundColor: t.successDim }]}>
                        <FontAwesome name="check" size={8} color={t.success} />
                        <Text style={[styles.lanePillText, { color: t.success }]}>
                          Same lane · {stop.detourKm && stop.detourKm > 0.15 ? `${stop.detourKm.toFixed(1)} km` : 'On highway'}
                        </Text>
                      </View>
                    ) : stop.isDeepSoi ? (
                      <View style={[styles.lanePill, { backgroundColor: t.reserveDim }]}>
                        <FontAwesome name="level-down" size={8} color={t.reserve} />
                        <Text style={[styles.lanePillText, { color: t.reserve }]}>
                          Side road +{stop.detourKm?.toFixed(1)} km
                        </Text>
                      </View>
                    ) : (
                      <View style={[styles.lanePill, { backgroundColor: t.reserveDim }]}>
                        <FontAwesome name="undo" size={8} color={t.reserve} />
                        <Text style={[styles.lanePillText, { color: t.reserve }]}>
                          Opposite side (U-turn)
                        </Text>
                      </View>
                    )}
                  </View>
                </View>
                <View style={[styles.chargeTimePill, { backgroundColor: t.reserveDim }]}>
                  <FontAwesome name="clock-o" size={10} color={t.reserve} />
                  <Text style={[styles.chargeTimeText, { color: t.reserve }]}>
                    {formatMinutes(stop.chargeTimeMinutes)}
                  </Text>
                </View>
              </View>
              {stop.station.status !== 'AVAILABLE' && (
                <View style={[styles.exceedNote, { borderTopColor: t.borderSubtle }]}>
                  <FontAwesome name="exclamation-triangle" size={10} color={t.danger} />
                  <Text style={[styles.exceedNoteText, { color: t.danger }]}>
                    Reported {stop.station.status.toLowerCase()}
                  </Text>
                </View>
              )}
              {stop.exceededPreferredLimit && (
                <View style={[styles.exceedNote, { borderTopColor: t.borderSubtle }]}>
                  <FontAwesome name="info-circle" size={10} color={t.textTertiary} />
                  <Text style={[styles.exceedNoteText, { color: t.textTertiary }]}>
                    Charged past preferred limit to safely reach the next leg
                  </Text>
                </View>
              )}
            </View>
          )}
        </View>
      );
    })}

    <View style={styles.legRow}>
      <FontAwesome name="flag-checkered" size={11} color={t.success} style={styles.legIcon} />
      <Text style={[styles.legText, { color: t.success, fontWeight: '700' }]}>
        Arrive with ~{plan.finalArrivalSoC}% battery remaining
      </Text>
    </View>
  </View>
);

const styles = StyleSheet.create({
  statusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 4,
  },
  statusText: {
    fontSize: 12.5,
    fontWeight: '600',
    marginLeft: 8,
    flex: 1,
    lineHeight: 18,
  },
  alertCard: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 12,
    borderRadius: radius.md,
  },

  // Numbered Swipeable Plan Tab Bar
  tabHeaderWrap: {
    marginBottom: 8,
  },
  tabBar: {
    flexDirection: 'row',
    borderRadius: radius.md,
    borderWidth: 1,
    padding: 3,
    position: 'relative',
  },
  slidingTabPill: {
    position: 'absolute',
    top: 3,
    bottom: 3,
    left: 3,
    borderRadius: radius.sm,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.14,
    shadowRadius: 3,
    elevation: 2,
  },
  tabButton: {
    flex: 1,
    paddingVertical: 7,
    paddingHorizontal: 8,
    zIndex: 2,
  },
  tabTopLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  planNumBadge: {
    width: 18,
    height: 18,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
  },
  planNumText: {
    fontSize: 10.5,
    fontWeight: '800',
  },
  tabTitle: {
    fontSize: 12.5,
    fontWeight: '700',
  },
  tabTag: {
    fontSize: 10,
    fontWeight: '600',
    flexShrink: 1,
  },
  tabSubStat: {
    fontSize: 10,
    fontWeight: '500',
    marginTop: 3,
    marginLeft: 23,
  },
  swipeHintRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 6,
    paddingHorizontal: 2,
  },
  dotRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  pageDot: {
    height: 5,
    borderRadius: 2.5,
  },
  swipeHintText: {
    fontSize: 10,
    fontWeight: '500',
  },

  confirmPlanButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    borderRadius: radius.md,
    paddingVertical: 12,
    marginTop: 10,
  },
  confirmPlanButtonText: {
    color: '#FFFFFF',
    fontSize: 13.5,
    fontWeight: '700',
  },

  // Active Confirmed Trip Summary Card (compact pill-style on HomeScreen)
  activeHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  activeTitleGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    flex: 1,
  },
  activePlanBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: radius.pill,
  },
  activeLiveDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  activePlanBadgeText: {
    fontSize: 11,
    fontWeight: '800',
  },
  activeDestText: {
    fontSize: 14,
    fontWeight: '700',
    flexShrink: 1,
  },
  activeHeaderActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  activeGhostBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 9,
    paddingVertical: 6,
    borderRadius: radius.pill,
  },
  activeGhostBtnText: {
    fontSize: 11,
    fontWeight: '600',
  },
  activeCloseBtn: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  activeMetricsCard: {
    borderRadius: radius.md,
    marginBottom: 10,
    overflow: 'hidden',
  },
  activeMetricsInnerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 10,
  },
  envStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    flexWrap: 'wrap',
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderTopWidth: 1,
  },
  envChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  envText: {
    fontSize: 11.5,
    fontWeight: '600',
  },
  envDot: {
    width: 3,
    height: 3,
    borderRadius: 1.5,
  },
  activeMetricsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: radius.md,
    paddingVertical: 8,
    paddingHorizontal: 6,
    marginTop: 9,
  },
  activeMetricCell: {
    flex: 1,
    alignItems: 'center',
  },
  activeMetricVal: {
    fontSize: 14,
    fontWeight: '800',
    letterSpacing: -0.3,
  },
  activeMetricLbl: {
    fontSize: 9.5,
    fontWeight: '600',
    marginTop: 1,
  },
  activeMetricDiv: {
    width: StyleSheet.hairlineWidth,
    height: 22,
  },
  activeNextStopBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderRadius: radius.md,
    borderWidth: 1,
    padding: 10,
    marginTop: 8,
  },
  activeNextLabelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  activeNextLabel: {
    fontSize: 9.5,
    fontWeight: '800',
    letterSpacing: 0.7,
  },
  miniBrandPill: {
    paddingHorizontal: 5,
    paddingVertical: 1.5,
    borderRadius: radius.pill,
  },
  miniBrandPillText: {
    color: '#FFFFFF',
    fontSize: 8.5,
    fontWeight: '800',
  },
  activeNextTitle: {
    fontSize: 13,
    fontWeight: '700',
    marginTop: 2,
  },
  activeNextSub: {
    fontSize: 11,
    fontWeight: '500',
    marginTop: 2,
  },
  activeNavigateBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 13,
    paddingVertical: 10,
    borderRadius: radius.pill,
  },
  activeNavigateBtnText: {
    color: '#FFFFFF',
    fontSize: 12.5,
    fontWeight: '800',
  },
  expandStopsToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingTop: 8,
    paddingBottom: 2,
  },
  expandStopsText: {
    fontSize: 11,
    fontWeight: '600',
  },

  // Plan Detail & Timeline
  directBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 12,
    borderRadius: radius.md,
  },
  directTitle: {
    fontSize: 13.5,
    fontWeight: '700',
  },
  directMeta: {
    fontSize: 11.5,
    fontWeight: '500',
    marginTop: 2,
  },
  summaryBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 10,
    borderRadius: radius.md,
    gap: 10,
  },
  summaryPlanBadge: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  summaryPlanBadgeText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '800',
  },
  summaryText: {
    fontSize: 13,
    fontWeight: '700',
  },
  summarySubText: {
    fontSize: 11,
    fontWeight: '500',
    marginTop: 2,
  },
  timeline: {
    marginTop: 8,
  },
  legRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 5,
  },
  legLine: {
    position: 'absolute',
    left: 12,
    top: -6,
    bottom: -6,
    width: 1,
  },
  legIcon: {
    width: 24,
    textAlign: 'center',
  },
  legText: {
    fontSize: 11.5,
    fontWeight: '600',
    marginLeft: 4,
  },
  stopCard: {
    borderRadius: radius.md,
    borderWidth: 1,
    padding: 10,
    marginLeft: 2,
    marginBottom: 4,
  },
  stopRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  exceedNote: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    marginTop: 7,
    paddingTop: 7,
    borderTopWidth: StyleSheet.hairlineWidth,
    gap: 6,
  },
  exceedNoteText: {
    fontSize: 10.5,
    fontWeight: '500',
    flex: 1,
    lineHeight: 15,
  },
  stopBadge: {
    width: 24,
    height: 24,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 10,
  },
  stopBadgeText: {
    color: '#ffffff',
    fontSize: 11,
    fontWeight: '800',
  },
  stopName: {
    fontSize: 12.5,
    fontWeight: '700',
  },
  stopMeta: {
    fontSize: 11,
    fontWeight: '500',
    marginTop: 2,
  },
  laneBadgeRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 5,
    marginTop: 4,
  },
  lanePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 7,
    paddingVertical: 2.5,
    borderRadius: radius.pill,
  },
  lanePillText: {
    fontSize: 9.5,
    fontWeight: '700',
  },
  chargeTimePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 4.5,
    borderRadius: radius.pill,
    marginLeft: 8,
  },
  chargeTimeText: {
    fontSize: 10.5,
    fontWeight: '700',
  },
});
