import SwiftUI
import WidgetKit

#if canImport(ActivityKit)

  /// Compact, sleek Lock Screen & StandBy Live Activity banner featuring our cute right-facing
  /// EV car cruising along a glowing dashed highway toward the live battery gauge, paired with
  /// crisp non-wrapping distance (km) and travel time badges.
  struct LiveActivityView: View {
    let contentState: LiveActivityAttributes.ContentState
    let attributes: LiveActivityAttributes

    var body: some View {
      let telemetry = EVIslandTelemetry(state: contentState)

      ZStack {
        LinearGradient(
          colors: [
            Color(hex: "#000000"),
            Color(hex: "#081229"),
          ],
          startPoint: .topLeading,
          endPoint: .bottomTrailing
        )

        RadialGradient(
          colors: [
            telemetry.accentColor.opacity(0.16),
            Color.clear,
          ],
          center: .topTrailing,
          startRadius: 8,
          endRadius: 140
        )

        VStack(alignment: .leading, spacing: 10) {
          // Top Header: Vehicle / Trip summary (truncates gracefully) + non-wrapping km & time pill
          HStack(alignment: .center, spacing: 8) {
            HStack(spacing: 6) {
              ZStack {
                Circle()
                  .fill(telemetry.accentColor.opacity(0.18))
                  .frame(width: 24, height: 24)
                Image(systemName: "bolt.car.fill")
                  .font(.system(size: 11.5, weight: .bold))
                  .foregroundStyle(telemetry.accentColor)
              }

              Text(telemetry.subtitleText)
                .font(.system(size: 12.5, weight: .semibold, design: .rounded))
                .foregroundStyle(Color.white.opacity(0.92))
                .lineLimit(1)
                .truncationMode(.tail)
            }
            .layoutPriority(0)

            Spacer(minLength: 6)

            // Crisp km + time pill (protected with layoutPriority(1) + fixedSize so it never drops/wraps)
            HStack(spacing: 5) {
              HStack(spacing: 3) {
                Image(systemName: "location.fill")
                  .font(.system(size: 9, weight: .bold))
                  .foregroundStyle(telemetry.accentColor)
                Text(telemetry.distanceText)
                  .font(.system(size: 13, weight: .bold, design: .rounded))
                  .monospacedDigit()
                  .foregroundStyle(.white)
                  .lineLimit(1)
                  .fixedSize(horizontal: true, vertical: false)
                  .contentTransition(.numericText())
              }

              Text("·")
                .font(.system(size: 12, weight: .bold))
                .foregroundStyle(Color.white.opacity(0.38))

              HStack(spacing: 3) {
                Image(systemName: "clock.fill")
                  .font(.system(size: 9, weight: .semibold))
                  .foregroundStyle(telemetry.accentColor.opacity(0.9))
                Text(telemetry.timeText)
                  .font(.system(size: 12.5, weight: .semibold, design: .rounded))
                  .monospacedDigit()
                  .foregroundStyle(telemetry.accentColor)
                  .lineLimit(1)
                  .fixedSize(horizontal: true, vertical: false)
                  .contentTransition(.numericText())
              }
            }
            .padding(.horizontal, 9)
            .padding(.vertical, 4.5)
            .background(
              Capsule()
                .fill(Color.white.opacity(0.08))
                .overlay(
                  Capsule()
                    .stroke(telemetry.accentColor.opacity(0.28), lineWidth: 0.8)
                )
            )
            .layoutPriority(1)
          }

          // Hero Road Track: Cute EV car on left gliding along dashed road toward battery on right
          EVDrivingRoadTrackView(telemetry: telemetry, compactHeight: false, showPercent: true)
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 12)
      }
    }
  }

#endif
