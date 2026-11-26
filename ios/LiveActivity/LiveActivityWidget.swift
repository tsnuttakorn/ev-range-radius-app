import ActivityKit
import SwiftUI
import WidgetKit

// NOTE: Keep `LiveActivityAttributes` and `ContentState` stored properties 100% identical to
// `node_modules/expo-live-activity/ios/LiveActivityAttributes.swift` for binary compatibility.
struct LiveActivityAttributes: ActivityAttributes {
  struct ContentState: Codable, Hashable {
    var title: String
    var subtitle: String?
    var timerEndDateInMilliseconds: Double?
    var progress: Double?
    var imageName: String?
    var dynamicIslandImageName: String?
  }

  var name: String
  var backgroundColor: String?
  var titleColor: String?
  var subtitleColor: String?
  var progressViewTint: String?
  var progressViewLabelColor: String?
  var deepLinkUrl: String?
  var timerType: DynamicIslandTimerType?
  var padding: Int?
  var paddingDetails: PaddingDetails?
  var imagePosition: String?
  var imageWidth: Int?
  var imageHeight: Int?
  var imageWidthPercent: Double?
  var imageHeightPercent: Double?
  var imageAlign: String?
  var contentFit: String?

  enum DynamicIslandTimerType: String, Codable {
    case circular
    case digital
  }

  struct PaddingDetails: Codable, Hashable {
    var top: Int?
    var bottom: Int?
    var left: Int?
    var right: Int?
    var vertical: Int?
    var horizontal: Int?
  }
}

// MARK: - EV Telemetry Parsing & Shared Visual Components

struct EVIslandTelemetry {
  let progress: Double
  let socPercent: Int
  let distanceText: String
  let distanceNumber: String
  let hasKmUnit: Bool
  let timeText: String
  let compactTimeText: String
  let subtitleText: String
  let statusBadgeText: String
  let isWarning: Bool
  let isChargingTrip: Bool
  let isRouting: Bool
  let carColorHex: String?

  init(state: LiveActivityAttributes.ContentState, carColorHex: String? = nil) {
    self.carColorHex = carColorHex
    let clamped = min(max(state.progress ?? 0.8, 0.02), 1.0)
    self.progress = clamped
    self.socPercent = Int((clamped * 100.0).rounded())

    let parts = state.title
      .components(separatedBy: " · ")
      .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
      .filter { !$0.isEmpty }

    let rawDistance = parts.first ?? state.title
    let rawTime = parts.count > 1 ? parts[1] : ""

    self.distanceText = rawDistance
    if rawDistance.lowercased().hasSuffix("km") {
      self.distanceNumber = rawDistance
        .replacingOccurrences(of: " km", with: "")
        .replacingOccurrences(of: "km", with: "")
        .trimmingCharacters(in: .whitespaces)
      self.hasKmUnit = true
    } else {
      self.distanceNumber = rawDistance
      self.hasKmUnit = false
    }

    let resolvedTime = rawTime.isEmpty ? "\(Int((clamped * 100.0).rounded()))%" : rawTime
    self.timeText = resolvedTime
    self.compactTimeText = resolvedTime
      .replacingOccurrences(of: "Routing", with: "...")
      .replacingOccurrences(of: "Low range", with: "Low")
      .replacingOccurrences(of: " ", with: "")
    self.subtitleText = state.subtitle ?? "EV Range"

    let combinedLower = "\(state.title) \(state.subtitle ?? "")".lowercased()
    self.isRouting = combinedLower.contains("routing") || combinedLower.contains("planning")
    self.isWarning = clamped <= 0.18 || combinedLower.contains("low") || combinedLower.contains("out of range")
    self.isChargingTrip = !self.isWarning && combinedLower.contains("stop")

    if self.isWarning {
      self.statusBadgeText = "Low"
    } else if self.isRouting {
      self.statusBadgeText = "Routing"
    } else if self.isChargingTrip {
      self.statusBadgeText = "Charge"
    } else if combinedLower.contains("direct") {
      self.statusBadgeText = "Direct"
    } else {
      self.statusBadgeText = "EV Live"
    }
  }

  var carColor: Color {
    Color(hex: carColorHex ?? "#FF8ABF")
  }

  /// Trail behind the car reflects distance from the battery:
  /// far (comfortable) = calm emerald green, midway = amber, close to battery = danger red.
  var proximityTrailColor: Color {
    if socPercent <= 25 || isWarning { return Color(hex: "#FF453A") }
    if socPercent <= 55 { return Color(hex: "#F59E0B") }
    return Color(hex: "#34D399")
  }

  var accentColor: Color {
    if isWarning { return Color(hex: "#FF453A") }
    if isChargingTrip { return Color(hex: "#FF9F0A") }
    return carColor
  }

  var batteryFillColor: Color {
    if socPercent <= 18 || isWarning { return Color(hex: "#FF453A") }
    if socPercent <= 35 { return Color(hex: "#FF9F0A") }
    return Color(hex: "#3B7BFF")
  }

  /// Normalized car travel ratio along the highway track toward the battery on the right:
  /// full battery starts cleanly on the left; as charge drops, the car glides smoothly closer
  /// toward the charging battery on the right.
  var carTrackRatio: CGFloat {
    let spent = min(max(1.0 - progress, 0.0), 1.0)
    return CGFloat(0.05 + spent * 0.62)
  }
}

func evAppDeepLinkURL(from raw: String?) -> URL? {
  if let raw = raw, !raw.isEmpty {
    if raw.contains("://") {
      return URL(string: raw)
    }
    return URL(string: "com.nuttakornt.evrangeradiusapp://\(raw)")
  }
  return URL(string: "com.nuttakornt.evrangeradiusapp://home")
}

/// Cute right-facing EV car with electric motion speed-lines behind it and a soft headlight glow ahead.
struct EVCuteCarGraphic: View {
  let carColor: Color
  let trailColor: Color
  let compact: Bool

  var body: some View {
    HStack(spacing: compact ? 1.0 : 2.5) {
      // Cute motion wind streaks behind the car (color reflects proximity to battery)
      VStack(alignment: .trailing, spacing: compact ? 1.5 : 2.2) {
        Capsule()
          .fill(trailColor.opacity(0.9))
          .frame(width: compact ? 3.5 : 8.0, height: compact ? 1.2 : 1.8)
        Capsule()
          .fill(trailColor.opacity(0.55))
          .frame(width: compact ? 5.5 : 12.0, height: compact ? 1.2 : 1.8)
        if !compact {
          Capsule()
            .fill(trailColor.opacity(0.28))
            .frame(width: 6.0, height: 1.8)
        }
      }

      // Car silhouette flipped horizontally so SF Symbol `car.side.fill` drives RIGHT toward the battery
      ZStack(alignment: .trailing) {
        if !compact {
          Ellipse()
            .fill(
              LinearGradient(
                colors: [Color(hex: "#FFF3B0").opacity(0.85), carColor.opacity(0.0)],
                startPoint: .leading,
                endPoint: .trailing
              )
            )
            .frame(width: 11, height: 7)
            .offset(x: 6, y: 1)
        }

        Image(systemName: "car.side.fill")
          .font(.system(size: compact ? 10.5 : 16, weight: .semibold))
          .foregroundStyle(
            LinearGradient(
              colors: [Color.white, carColor],
              startPoint: .top,
              endPoint: .bottom
            )
          )
          .scaleEffect(x: -1, y: 1)
          .shadow(color: carColor.opacity(0.4), radius: compact ? 1.5 : 4, x: 0, y: 0)
      }
      .padding(.trailing, compact ? 0 : 4)
    }
  }
}

/// Cute rounded EV battery icon with dynamic liquid fill level, terminal nub, and bolt accent.
struct EVCuteBatteryCapsule: View {
  let progress: Double
  let fillColor: Color
  let compact: Bool

  var body: some View {
    let bodyWidth: CGFloat = compact ? 16.5 : 26
    let bodyHeight: CGFloat = compact ? 9.5 : 14
    let innerInset: CGFloat = compact ? 1.4 : 1.6
    let innerMaxWidth = max(2, bodyWidth - innerInset * 2)
    let fillWidth = max(2.5, innerMaxWidth * CGFloat(min(max(progress, 0.05), 1.0)))

    HStack(spacing: 1.0) {
      ZStack(alignment: .leading) {
        RoundedRectangle(cornerRadius: compact ? 2.8 : 4.2, style: .continuous)
          .fill(Color.white.opacity(0.12))
          .overlay(
            RoundedRectangle(cornerRadius: compact ? 2.8 : 4.2, style: .continuous)
              .stroke(Color.white.opacity(0.45), lineWidth: 0.9)
          )
          .frame(width: bodyWidth, height: bodyHeight)

        RoundedRectangle(cornerRadius: compact ? 1.8 : 2.8, style: .continuous)
          .fill(
            LinearGradient(
              colors: [fillColor.opacity(0.85), fillColor],
              startPoint: .leading,
              endPoint: .trailing
            )
          )
          .frame(width: fillWidth, height: bodyHeight - innerInset * 2)
          .padding(.leading, innerInset)
          .animation(.spring(response: 0.55, dampingFraction: 0.78), value: progress)

        Image(systemName: "bolt.fill")
          .font(.system(size: compact ? 5.5 : 7.5, weight: .black))
          .foregroundStyle(Color.white.opacity(0.95))
          .shadow(color: Color.black.opacity(0.55), radius: 1, x: 0, y: 0)
          .frame(width: bodyWidth, height: bodyHeight)
      }

      // Battery positive terminal nub
      RoundedRectangle(cornerRadius: 1.0, style: .continuous)
        .fill(Color.white.opacity(0.55))
        .frame(width: compact ? 1.6 : 2.4, height: compact ? 4.2 : 6.0)
    }
  }
}

/// Centerpiece cute road track: EV car on the left driving with speed trails along a dashed highway
/// toward the glowing battery gauge on the right.
struct EVDrivingRoadTrackView: View {
  let telemetry: EVIslandTelemetry
  let compactHeight: Bool
  var showPercent: Bool = true

  var body: some View {
    HStack(spacing: 8) {
      GeometryReader { geo in
        let trackWidth = max(geo.size.width, 60)
        let carWidth: CGFloat = 34
        let travelSpace = max(trackWidth - carWidth - 4, 8)
        let carOffsetX = travelSpace * telemetry.carTrackRatio
        let trailWidth = max(14, carOffsetX + 12)

        ZStack(alignment: .leading) {
          // Sleek dark road base
          Capsule()
            .fill(Color.white.opacity(0.08))
            .frame(height: compactHeight ? 16 : 18)

          // Cute dashed center road markings
          Path { path in
            let midY = geo.size.height / 2
            path.move(to: CGPoint(x: 8, y: midY))
            path.addLine(to: CGPoint(x: trackWidth - 8, y: midY))
          }
          .stroke(
            Color.white.opacity(0.22),
            style: StrokeStyle(lineWidth: 1.4, lineCap: .round, dash: [4.5, 4.5])
          )

          // Glowing energy trail behind the EV car (calm green far from battery -> amber -> red close to battery)
          Capsule()
            .fill(
              LinearGradient(
                colors: [
                  telemetry.proximityTrailColor.opacity(0.14),
                  telemetry.proximityTrailColor.opacity(0.70),
                ],
                startPoint: .leading,
                endPoint: .trailing
              )
            )
            .frame(width: min(trailWidth, trackWidth), height: compactHeight ? 12 : 14)
            .animation(.spring(response: 0.55, dampingFraction: 0.78), value: telemetry.progress)

          // Cute driving EV car gliding smoothly along the highway toward the battery
          EVCuteCarGraphic(
            carColor: telemetry.carColor,
            trailColor: telemetry.proximityTrailColor,
            compact: false
          )
            .offset(x: carOffsetX, y: -1)
            .animation(.spring(response: 0.55, dampingFraction: 0.78), value: telemetry.progress)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
      }
      .frame(height: compactHeight ? 24 : 28)

      // Destination battery capsule (+ optional crisp SoC percentage) on the right
      HStack(spacing: 5) {
        EVCuteBatteryCapsule(
          progress: telemetry.progress,
          fillColor: telemetry.batteryFillColor,
          compact: false
        )
        if showPercent {
          Text("\(telemetry.socPercent)%")
            .font(.system(size: compactHeight ? 12 : 13, weight: .bold, design: .rounded))
            .monospacedDigit()
            .foregroundStyle(telemetry.batteryFillColor)
            .fixedSize(horizontal: true, vertical: false)
            .contentTransition(.numericText())
        }
      }
    }
  }
}

// MARK: - Live Activity & Dynamic Island Widget Configuration

struct LiveActivityWidget: Widget {
  var body: some WidgetConfiguration {
    ActivityConfiguration(for: LiveActivityAttributes.self) { context in
      LiveActivityView(contentState: context.state, attributes: context.attributes)
        .activityBackgroundTint(Color(hex: context.attributes.backgroundColor ?? "#000000"))
        .activitySystemActionForegroundColor(Color.white)
        .widgetURL(evAppDeepLinkURL(from: context.attributes.deepLinkUrl))
    } dynamicIsland: { context in
      let telemetry = EVIslandTelemetry(
        state: context.state,
        carColorHex: context.attributes.progressViewLabelColor
      )
      let deepLink = evAppDeepLinkURL(from: context.attributes.deepLinkUrl)

      return DynamicIsland {
        // EXPANDED LEADING: Compact vehicle / next-stop header cleanly left of the camera cutout
        DynamicIslandExpandedRegion(.leading) {
          HStack(spacing: 6) {
            ZStack {
              Circle()
                .fill(telemetry.accentColor.opacity(0.18))
                .frame(width: 22, height: 22)
              Image(systemName: "bolt.car.fill")
                .font(.system(size: 11, weight: .bold))
                .foregroundStyle(telemetry.accentColor)
            }
            Text(telemetry.subtitleText)
              .font(.system(size: 12, weight: .semibold, design: .rounded))
              .foregroundStyle(.white)
              .lineLimit(1)
          }
          .padding(.leading, 4)
          .padding(.top, 2)
          .widgetURL(deepLink)
        }

        // EXPANDED TRAILING: Compact SoC % + cute battery pill cleanly right of the camera cutout
        DynamicIslandExpandedRegion(.trailing) {
          HStack(spacing: 5) {
            Text("\(telemetry.socPercent)%")
              .font(.system(size: 13, weight: .bold, design: .rounded))
              .monospacedDigit()
              .foregroundStyle(telemetry.batteryFillColor)
              .fixedSize(horizontal: true, vertical: false)
              .contentTransition(.numericText())

            EVCuteBatteryCapsule(
              progress: telemetry.progress,
              fillColor: telemetry.batteryFillColor,
              compact: false
            )
          }
          .padding(.trailing, 4)
          .padding(.top, 2)
          .widgetURL(deepLink)
        }

        // EXPANDED BOTTOM: Full-width clean km + time header ABOVE the hero cute car-to-battery road
        DynamicIslandExpandedRegion(.bottom) {
          VStack(spacing: 8) {
            HStack(alignment: .center, spacing: 8) {
              HStack(spacing: 4) {
                Image(systemName: "location.fill")
                  .font(.system(size: 10, weight: .bold))
                  .foregroundStyle(telemetry.accentColor)
                Text(telemetry.distanceText)
                  .font(.system(size: 15, weight: .bold, design: .rounded))
                  .monospacedDigit()
                  .foregroundStyle(.white)
                  .fixedSize(horizontal: true, vertical: false)
                  .contentTransition(.numericText())
              }

              Text("·")
                .font(.system(size: 14, weight: .bold))
                .foregroundStyle(Color.white.opacity(0.38))

              HStack(spacing: 4) {
                Image(systemName: "clock.fill")
                  .font(.system(size: 10, weight: .semibold))
                  .foregroundStyle(telemetry.accentColor)
                Text(telemetry.timeText)
                  .font(.system(size: 14, weight: .semibold, design: .rounded))
                  .monospacedDigit()
                  .foregroundStyle(telemetry.accentColor)
                  .fixedSize(horizontal: true, vertical: false)
                  .contentTransition(.numericText())
              }

              Spacer(minLength: 4)

              Text(telemetry.statusBadgeText)
                .font(.system(size: 10, weight: .bold, design: .rounded))
                .foregroundStyle(telemetry.accentColor)
                .padding(.horizontal, 7)
                .padding(.vertical, 3)
                .background(
                  Capsule()
                    .fill(telemetry.accentColor.opacity(0.16))
                )
                .fixedSize(horizontal: true, vertical: false)
            }

            EVDrivingRoadTrackView(telemetry: telemetry, compactHeight: true, showPercent: false)
          }
          .padding(.horizontal, 6)
          .padding(.top, 4)
          .padding(.bottom, 2)
          .widgetURL(deepLink)
        }
      } compactLeading: {
        // COMPACT LEFT: Tight speed-lined EV car + atomic single-line km (never wraps or clips)
        HStack(spacing: 2.5) {
          EVCuteCarGraphic(
            carColor: telemetry.carColor,
            trailColor: telemetry.proximityTrailColor,
            compact: true
          )
          compactDistanceLabel(telemetry)
            .lineLimit(1)
            .minimumScaleFactor(0.72)
            .fixedSize(horizontal: true, vertical: false)
            .contentTransition(.numericText())
        }
        .padding(.leading, 1)
        .widgetURL(deepLink)
      } compactTrailing: {
        // COMPACT RIGHT: Single-line travel time + mini cute battery capsule (never wraps or clips)
        HStack(spacing: 3) {
          Text(telemetry.compactTimeText)
            .font(.system(size: 10.5, weight: .bold, design: .rounded))
            .monospacedDigit()
            .foregroundStyle(telemetry.accentColor)
            .lineLimit(1)
            .minimumScaleFactor(0.72)
            .fixedSize(horizontal: true, vertical: false)
            .contentTransition(.numericText())

          EVCuteBatteryCapsule(
            progress: telemetry.progress,
            fillColor: telemetry.batteryFillColor,
            compact: true
          )
        }
        .padding(.trailing, 1)
        .widgetURL(deepLink)
      } minimal: {
        // MINIMAL: Cute circular battery ring around right-facing EV car
        ZStack {
          Circle()
            .stroke(Color.white.opacity(0.2), lineWidth: 2)
          Circle()
            .trim(from: 0, to: CGFloat(telemetry.progress))
            .stroke(
              telemetry.batteryFillColor,
              style: StrokeStyle(lineWidth: 2, lineCap: .round)
            )
            .rotationEffect(.degrees(-90))
          Image(systemName: "car.side.fill")
            .font(.system(size: 8.5, weight: .bold))
            .foregroundStyle(telemetry.carColor)
            .scaleEffect(x: -1, y: 1)
        }
        .padding(2)
        .widgetURL(deepLink)
      }
      .keylineTint(telemetry.accentColor)
    }
  }

  private func compactDistanceLabel(_ telemetry: EVIslandTelemetry) -> Text {
    let num = Text(telemetry.distanceNumber)
      .font(.system(size: 10.5, weight: .bold, design: .rounded))
      .foregroundColor(.white)
    if telemetry.hasKmUnit {
      let unit = Text("km")
        .font(.system(size: 8.5, weight: .semibold, design: .rounded))
        .foregroundColor(Color.white.opacity(0.75))
      return (num + unit).monospacedDigit()
    }
    return num.monospacedDigit()
  }
}
