import SwiftUI

/// The processors that sit in an insert slot.
enum MixerDevice: String {
    case ducker, maximizer

    var name: String { self == .ducker ? "Ducker" : "Maximizer" }
}

/// The settings of the open insert, below the strips.
struct DevicePanel: View {
    @ObservedObject var mixer: MixerModel
    let status: EngineStatus
    @Binding var device: MixerDevice?

    var body: some View {
        switch device {
        case .ducker:
            if let ducking = status.ducking { ducker(ducking) }
        case .maximizer:
            if let loudness = status.loudness { maximizer(loudness) }
        case nil: EmptyView()
        }
    }

    private func panel<Curve: View, Knobs: View>(
        _ title: String, on channel: String, detail: String, isOn: Binding<Bool>, help: String, reset: @escaping () -> Void, canReset: Bool,
        @ViewBuilder curve: () -> Curve, @ViewBuilder knobs: () -> Knobs
    ) -> some View {
        VStack(spacing: 0) {
            HStack(spacing: 8) {
                Toggle(isOn: isOn) { Text(title) }
                    .toggleStyle(.switch)
                    .controlSize(.mini)
                    .labelsHidden()
                    .help(help)
                (Text("\(channel)  ›  ").foregroundStyle(.secondary) + Text(title).fontWeight(.semibold))
                    .lineLimit(1)
                    .layoutPriority(1)
                Text(detail).font(.caption).foregroundStyle(.secondary).lineLimit(1).truncationMode(.tail).help(detail)
                Spacer(minLength: 0)
                Button("Reset", action: reset).controlSize(.small).disabled(!canReset).help("Back to the defaults")
                Button("Close", systemImage: "xmark") { device = nil }
                    .labelStyle(.iconOnly)
                    .buttonStyle(.borderless)
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 6)
            .background(.primary.opacity(0.08))
            HStack(alignment: .top, spacing: 16) {
                curve()
                LazyVGrid(columns: [GridItem(.adaptive(minimum: 66, maximum: 84), spacing: 4)], alignment: .leading, spacing: 8, content: knobs)
                    .disabled(!isOn.wrappedValue)
                    .opacity(isOn.wrappedValue ? 1 : 0.45)
            }
            .padding(12)
        }
        // A tray across the whole page, unlike the outlined cards of the channels.
        .background(.primary.opacity(0.07))
        .overlay(alignment: .top) { Rectangle().fill(.primary.opacity(0.2)).frame(height: 1) }
    }

    // MARK: Ducker

    private func ducker(_ ducking: EngineStatus.Ducking) -> some View {
        panel(
            "Ducker", on: "Music", detail: "Sidechain: \(mixer.sidechain)",
            isOn: Binding(get: { ducking.enabled }, set: { mixer.setDucking(\.enabled, "enabled", $0) }),
            help: "Turns the music down under everything set to Duck",
            reset: mixer.resetDucking, canReset: ducking != .normal
        ) {
            CurveView(
                levels: mixer.levels, inputs: -60...0, outputs: -40...0, threshold: ducking.thresholdDb,
                inputLabel: "Sidechain", outputLabel: "Music", reduction: \.gainReductionDb, dims: !ducking.enabled
            ) { -ducking.reduction(at: $0) }
        } knobs: {
            knob(ducking, \.thresholdDb, "thresholdDb", "Threshold", -60...0, 0.5, help: "The sidechain level where ducking starts") {
                String(format: "%.1f dB", $0)
            }
            knob(ducking, \.ratio, "ratio", "Ratio", 1...100, 0.1, isLog: true, help: "At 100:1 the music drops by as much as the voice is over the threshold") {
                String(format: $0 < 10 ? "%.1f:1" : "%.0f:1", $0)
            }
            knob(ducking, \.maxReductionDb, "maxReductionDb", "Range", 0...40, 0.5, help: "The most the music is turned down") {
                String(format: "%.1f dB", $0)
            }
            knob(ducking, \.attackMs, "attackMs", "Attack", 0.1...200, 0.1, isLog: true, read: Parameter.milliseconds) { Self.time($0) }
            knob(ducking, \.releaseMs, "releaseMs", "Release", 50...5000, 1, isLog: true, read: Parameter.milliseconds) { Self.time($0) }
            knob(ducking, \.kneeDb, "kneeDb", "Knee", 0...24, 0.5) { String(format: "%.1f dB", $0) }
            knob(ducking, \.lowCutHz, "lowCutHz", "SC HPF", 0...500, 5, help: "High-pass on the sidechain. Keeps rumble and mic bumps from ducking the music") {
                $0 == 0 ? "Off" : String(format: "%.0f Hz", $0)
            }
        }
    }

    private static func time(_ ms: Double) -> String {
        ms >= 1000 ? String(format: "%.2f s", ms / 1000) : String(format: ms < 10 ? "%.1f ms" : "%.0f ms", ms)
    }

    private func knob(
        _ ducking: EngineStatus.Ducking, _ setting: WritableKeyPath<EngineStatus.Ducking, Double>, _ name: String,
        _ title: String, _ range: ClosedRange<Double>, _ step: Double, isLog: Bool = false, help: String = "",
        read: @escaping (String) -> Double? = NumberField.number, text: @escaping (Double) -> String
    ) -> some View {
        Knob(parameter: Parameter(
            title: title, range: range, step: step, normal: EngineStatus.Ducking.normal[keyPath: setting],
            isLog: isLog, help: help, text: text, read: read
        ), value: ducking[keyPath: setting]) { mixer.setDucking(setting, name, $0) }
    }

    // MARK: Maximizer

    private func maximizer(_ loudness: EngineStatus.Loudness) -> some View {
        // Off, the engine still stops peaks at -1 dB.
        let (threshold, ceiling) = loudness.maximize ? (loudness.thresholdDb, loudness.ceilingDb) : (-1, -1)
        return panel(
            "Maximizer", on: "Master",
            detail: loudness.maximize
                ? String(format: "%+.1f dB into the limiter. Not in %@", loudness.raisedDb, mixer.usesDesk ? "what goes to the desk" : "your headphones")
                : "Bypassed. The safety limiter stays on at -1 dB",
            isOn: Binding(get: { loudness.maximize }, set: { mixer.setLoudness(\.maximize, "maximize", $0) }),
            help: "Raises the broadcast and recordings to the level people expect from a stream",
            reset: {
                mixer.setLoudness(\.thresholdDb, "thresholdDb", EngineStatus.Loudness.normal.thresholdDb)
                mixer.setLoudness(\.ceilingDb, "ceilingDb", EngineStatus.Loudness.normal.ceilingDb)
            },
            canReset: loudness.thresholdDb != EngineStatus.Loudness.normal.thresholdDb
                || loudness.ceilingDb != EngineStatus.Loudness.normal.ceilingDb
        ) {
            CurveView(
                levels: mixer.levels, inputs: -24...0, outputs: -24...0, threshold: threshold,
                inputLabel: "Mix", outputLabel: "Air", reduction: \.limited, dims: false
            ) { min($0 - threshold + ceiling, ceiling) }
        } knobs: {
            knob(loudness, \.thresholdDb, "thresholdDb", "Threshold", -20...0, "Lower is louder. Peaks above it are limited")
            knob(loudness, \.ceilingDb, "ceilingDb", "Ceiling", -6...(-0.1), "No peak goes above this")
        }
    }

    private func knob(
        _ loudness: EngineStatus.Loudness, _ setting: WritableKeyPath<EngineStatus.Loudness, Double>, _ name: String,
        _ title: String, _ range: ClosedRange<Double>, _ help: String
    ) -> some View {
        Knob(parameter: Parameter(
            title: title, range: range, step: 0.1, normal: EngineStatus.Loudness.normal[keyPath: setting], help: help
        ) { String(format: "%.1f dB", $0) }, value: loudness[keyPath: setting]) { mixer.setLoudness(setting, name, $0) }
    }
}

/// A transfer curve, its threshold, and how much it is turning down now.
private struct CurveView: View {
    @ObservedObject var levels: MixerLevels
    let inputs: ClosedRange<Double>
    let outputs: ClosedRange<Double>
    let threshold: Double
    let inputLabel: String
    let outputLabel: String
    let reduction: KeyPath<EngineLevels, Double>
    let dims: Bool
    let output: (Double) -> Double
    /// Smaller beside rows, so that the knobs fit on two lines.
    @Environment(\.stripAxis) private var axis

    var body: some View {
        let now = abs(levels.now[keyPath: reduction])
        VStack(spacing: 4) {
            Canvas { context, size in
                let x = { (db: Double) in (db - inputs.lowerBound) / (inputs.upperBound - inputs.lowerBound) * size.width }
                let y = { (db: Double) in (outputs.upperBound - db) / (outputs.upperBound - outputs.lowerBound) * size.height }
                var grid = Path()
                for part in [0.25, 0.5, 0.75] {
                    grid.move(to: CGPoint(x: size.width * part, y: 0)); grid.addLine(to: CGPoint(x: size.width * part, y: size.height))
                    grid.move(to: CGPoint(x: 0, y: size.height * part)); grid.addLine(to: CGPoint(x: size.width, y: size.height * part))
                }
                context.stroke(grid, with: .color(.white.opacity(0.12)), lineWidth: 0.5)
                var line = Path()
                line.move(to: CGPoint(x: x(threshold), y: 0))
                line.addLine(to: CGPoint(x: x(threshold), y: size.height))
                context.stroke(line, with: .color(.white.opacity(0.5)), style: StrokeStyle(lineWidth: 1, dash: [3]))
                var curve = Path()
                for step in 0...100 {
                    let db = inputs.lowerBound + (inputs.upperBound - inputs.lowerBound) * Double(step) / 100
                    let point = CGPoint(x: x(db), y: y(output(db)))
                    if step == 0 { curve.move(to: point) } else { curve.addLine(to: point) }
                }
                context.stroke(curve, with: .color(dims ? .gray : .orange), lineWidth: 2)
                context.draw(Text(outputLabel).font(.system(size: 9)).foregroundStyle(.white.opacity(0.6)), at: CGPoint(x: 4, y: 4), anchor: .topLeading)
                context.draw(Text(inputLabel).font(.system(size: 9)).foregroundStyle(.white.opacity(0.6)), at: CGPoint(x: size.width - 4, y: size.height - 4), anchor: .bottomTrailing)
            }
            .frame(width: axis == .vertical ? 130 : 96, height: 110)
            .background(Color(white: 0.12), in: RoundedRectangle(cornerRadius: 4))
            .clipShape(RoundedRectangle(cornerRadius: 4))
            Text(String(format: "GR %.1f dB", now))
                .font(.caption.monospacedDigit())
                .foregroundStyle(now > 0.05 ? .orange : .secondary)
        }
        .accessibilityElement()
        .accessibilityLabel("Gain reduction")
        .accessibilityValue(String(format: "%.0f dB", now))
    }
}
