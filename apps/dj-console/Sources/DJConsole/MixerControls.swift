import SwiftUI

extension EnvironmentValues {
    /// Which way strips, faders, and meters run. Rows are for a narrow pane beside the room.
    @Entry var stripAxis = Axis.vertical
}

/// The strips' own colors are equally soft, because they are always in view. Each one only tints its strip.
/// The switches' are stronger, and easy to read under their text.
enum StripColor {
    static let mic = "#6F93C8", music = "#5BA68F", speech = "#9A87CB", soundboard = "#CB9C5C", clips = "#C97F93"
    /// How much of its color a strip shows.
    static let tint = 0.2
    static let mute = "#BF403C", monitor = "#3B6BA8"
    /// Lit like a lamp, so its text is black.
    static let duck = "#F0B454"
}

/// What faders and knobs do under the pointer, as in most DAWs: drag to move, hold Shift or Command
/// for fine steps, and double-click or Option-click to reset.
private struct ValueDrag: ViewModifier {
    /// From 0 to 1.
    let position: Double
    /// Points of travel from 0 to 1.
    let travel: Double
    var axis = Axis.vertical
    let move: (Double) -> Void
    let reset: () -> Void

    func body(content: Content) -> some View {
        content
            .overlay(DragArea(position: position, travel: travel, axis: axis, move: move, reset: reset))
            .focusable(true, interactions: .activate)
            .onMoveCommand { direction in
                switch direction {
                case .up, .right: move(min(position + 0.01, 1))
                case .down, .left: move(max(position - 0.01, 0))
                @unknown default: break
                }
            }
    }
}

/// AppKit, because a SwiftUI drag on a fader starts late or not at all.
private struct DragArea: NSViewRepresentable {
    let position: Double
    let travel: Double
    let axis: Axis
    let move: (Double) -> Void
    let reset: () -> Void

    func makeNSView(context: Context) -> Area { Area() }
    func updateNSView(_ view: Area, context: Context) { view.control = self }

    final class Area: NSView {
        var control: DragArea?
        /// Where the pointer has taken it. The value itself may be rounded.
        private var dragged: Double?

        override var mouseDownCanMoveWindow: Bool { false }

        override func mouseDown(with event: NSEvent) {
            if event.clickCount > 1 || event.modifierFlags.contains(.option) {
                dragged = nil
                control?.reset()
            } else {
                dragged = control?.position
            }
        }

        override func mouseDragged(with event: NSEvent) {
            guard let from = dragged, let control else { return }
            let fine = !event.modifierFlags.isDisjoint(with: [.shift, .command])
            let moved = control.axis == .vertical ? -event.deltaY : event.deltaX
            let next = min(max(from + moved / max(control.travel, 1) * (fine ? 0.1 : 1), 0), 1)
            dragged = next
            control.move(next)
        }

        override func mouseUp(with event: NSEvent) { dragged = nil }

        override func menu(for event: NSEvent) -> NSMenu? {
            let menu = NSMenu()
            let item = menu.addItem(withTitle: "Reset", action: #selector(resetFromMenu), keyEquivalent: "")
            item.target = self
            return menu
        }

        @objc private func resetFromMenu() { control?.reset() }
    }
}

/// A number that becomes a text field when clicked.
struct NumberField: View {
    let text: String
    let label: String
    let commit: (String) -> Void
    @State private var editing = false
    @State private var typed = ""
    @FocusState private var focused: Bool

    var body: some View {
        ZStack {
            if editing {
                TextField(label, text: $typed)
                    .textFieldStyle(.plain)
                    .labelsHidden()
                    .focused($focused)
                    .onAppear { focused = true }
                    .onSubmit(finish)
                    .onExitCommand { editing = false }
                    .onChange(of: focused) { _, now in if !now { finish() } }
            } else {
                Button {
                    typed = text
                    editing = true
                } label: {
                    Text(text).frame(maxWidth: .infinity, maxHeight: .infinity).contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel(label)
                .accessibilityValue(text)
                .help("Click to type a value")
            }
        }
        .multilineTextAlignment(.center)
        .lineLimit(1)
        .minimumScaleFactor(0.8)
        .font(.caption.monospacedDigit())
        .frame(height: 18)
        .background(Color(nsColor: .textBackgroundColor), in: RoundedRectangle(cornerRadius: 3))
        .overlay(RoundedRectangle(cornerRadius: 3).stroke(editing ? Color.accentColor : .secondary.opacity(0.25)))
    }

    private func finish() {
        guard editing else { return }
        editing = false
        if typed != text { commit(typed) }
    }

    /// The number in what was typed, such as "-6 dB" or "1,5". Nil when there is none.
    static func number(_ typed: String) -> Double? {
        let text = typed.lowercased().replacingOccurrences(of: ",", with: ".").replacingOccurrences(of: "−", with: "-")
        if text.contains("∞") || text.contains("inf") { return text.contains("-") ? -.infinity : .infinity }
        guard let found = text.range(of: #"[-+]?\d*\.?\d+"#, options: .regularExpression) else { return nil }
        return Double(text[found])
    }
}

// MARK: Fader

struct Fader: View {
    let label: String
    let gain: Double
    let change: (Double) -> Void
    /// The cap's size along the fader.
    static let cap = 26.0
    @Environment(\.stripAxis) private var axis

    private var db: Double { GainScale.db(gain: gain) }

    var body: some View {
        GeometryReader { geo in
            let isRow = axis == .horizontal
            let travel = (isRow ? geo.size.width : geo.size.height) - Self.cap
            let position = GainScale.position(db: db)
            ZStack(alignment: isRow ? .leading : .top) {
                Capsule().fill(.black.opacity(0.45))
                    .frame(width: isRow ? nil : 4, height: isRow ? 4 : nil)
                    .padding(isRow ? .horizontal : .vertical, Self.cap / 2)
                cap(isRow).offset(x: isRow ? travel * position : 0, y: isRow ? 0 : travel * (1 - position))
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .modifier(ValueDrag(position: position, travel: travel, axis: axis, move: { position in
                let next = (GainScale.db(position: position) * 10).rounded() / 10
                if next != db { change(GainScale.gain(db: next)) }
            }, reset: { change(1) }))
        }
        .help("Drag to set the level. Shift-drag for fine steps, double-click for 0 dB")
        .accessibilityRepresentation {
            Slider(value: Binding(get: { db }, set: { change(GainScale.gain(db: $0)) }), in: GainScale.range) { Text(label) }
                .accessibilityValue("\(GainScale.label(db: db)) dB")
        }
    }

    private func cap(_ isRow: Bool) -> some View {
        RoundedRectangle(cornerRadius: 3)
            .fill(LinearGradient(
                colors: [Color(white: 0.92), Color(white: 0.62)],
                startPoint: isRow ? .leading : .top, endPoint: isRow ? .trailing : .bottom
            ))
            .overlay(Rectangle().fill(.black.opacity(0.75)).frame(width: isRow ? 1.5 : nil, height: isRow ? nil : 1.5))
            .overlay(RoundedRectangle(cornerRadius: 3).stroke(.black.opacity(0.4), lineWidth: 0.5))
            .frame(width: isRow ? Self.cap : 24, height: isRow ? 18 : Self.cap)
            .shadow(color: .black.opacity(0.35), radius: 1.5, y: 1)
    }
}

/// The marks between a fader and its meter, for both.
struct LevelScale: View {
    private static let marks: [Double] = [12, 6, 0, -6, -12, -20, -30, -40, -60]
    /// The ones that keep their number on a short fader. The others become lines.
    private static let shortMarks: Set<Double> = [12, 0, -12, -30, -60]
    @Environment(\.stripAxis) private var axis

    var body: some View {
        Canvas { context, size in
            let isRow = axis == .horizontal
            let isShort = isRow && size.width < 140
            for db in Self.marks {
                let along = LevelScale.along(db, in: isRow ? size.width : size.height)
                if isShort, !Self.shortMarks.contains(db) {
                    let line = CGRect(x: CGFloat(along), y: size.height / 2, width: 0, height: 0).insetBy(dx: -0.5, dy: -3)
                    context.fill(Path(line), with: .color(.secondary))
                    continue
                }
                let text = db == -60 ? "∞" : String(format: "%.0f", abs(db))
                context.draw(
                    Text(text).font(.system(size: 9, weight: db == 0 ? .bold : .regular).monospacedDigit())
                        .foregroundStyle(db == 0 ? Color.primary : .secondary),
                    at: isRow ? CGPoint(x: along, y: size.height / 2) : CGPoint(x: size.width / 2, y: size.height - along)
                )
            }
        }
        .accessibilityHidden(true)
    }

    /// Points from the quiet end. Lines up with the middle of the fader's cap.
    static func along(_ db: Double, in length: Double) -> Double {
        Fader.cap / 2 + (length - Fader.cap) * GainScale.position(db: db)
    }

    /// Part of a meter, between two distances from the quiet end.
    static func bar(_ from: Double, _ to: Double, in size: CGSize, axis: Axis) -> Path {
        Path(axis == .horizontal
            ? CGRect(x: from, y: 0, width: to - from, height: size.height)
            : CGRect(x: 0, y: size.height - to, width: size.width, height: to - from))
    }
}

// MARK: Meters

/// Watches the levels itself, so the rest of the strip is not redrawn with it.
struct LevelMeter: View {
    @ObservedObject var levels: MixerLevels
    let meter: MeterID
    let label: String
    @Environment(\.stripAxis) private var axis

    private static let zones: [(from: Double, to: Double, color: Color)] = [
        (-60, -12, .green), (-12, -3, .yellow), (-3, 12, .red),
    ]

    var body: some View {
        let db = levels.now[meter]
        let line = levels.peaks[meter]?.line ?? EngineLevels.silent
        Canvas { context, size in
            let length = axis == .horizontal ? size.width : size.height
            func bar(_ from: Double, _ to: Double) -> Path {
                LevelScale.bar(LevelScale.along(from, in: length), LevelScale.along(to, in: length), in: size, axis: axis)
            }
            context.fill(bar(-60, 12), with: .color(Color(white: 0.1)))
            for zone in Self.zones {
                context.fill(bar(zone.from, zone.to), with: .color(zone.color.opacity(0.14)))
                if db > zone.from { context.fill(bar(zone.from, min(db, zone.to)), with: .color(zone.color)) }
            }
            if line > -60 {
                let color = Self.zones.last { line > $0.from }?.color ?? .green
                let along = LevelScale.along(line, in: length)
                context.fill(LevelScale.bar(along - 1, along + 1, in: size, axis: axis), with: .color(color))
            }
        }
        .accessibilityElement()
        .accessibilityLabel("\(label) meter")
        .accessibilityValue(db <= -60 ? "Silent" : String(format: "%.0f dB", db))
    }
}

/// How far something turns the sound down, from the loud end.
struct ReductionMeter: View {
    @ObservedObject var levels: MixerLevels
    let value: KeyPath<EngineLevels, Double>
    let label: String
    var fullScale = 30.0
    @Environment(\.stripAxis) private var axis

    var body: some View {
        let db = abs(levels.now[keyPath: value])
        Canvas { context, size in
            let end = (axis == .horizontal ? size.width : size.height) - Fader.cap / 2
            let travel = end - Fader.cap / 2
            context.fill(LevelScale.bar(end - travel, end, in: size, axis: axis), with: .color(Color(white: 0.1)))
            context.fill(LevelScale.bar(end - travel * min(db / fullScale, 1), end, in: size, axis: axis), with: .color(.orange))
        }
        .help("\(label): gain reduction, up to \(Int(fullScale)) dB")
        .accessibilityElement()
        .accessibilityLabel("\(label) gain reduction")
        .accessibilityValue(String(format: "%.0f dB", db))
    }
}

/// The highest level since it was last clicked. Red once it has gone over full scale.
struct PeakReadout: View {
    @ObservedObject var levels: MixerLevels
    let meter: MeterID
    let label: String

    var body: some View {
        let top = levels.peaks[meter]?.top ?? EngineLevels.silent
        Button {
            if NSEvent.modifierFlags.contains(.option) { levels.clearPeaks() } else { levels.clearPeak(meter) }
        } label: {
            Text(GainScale.label(db: top))
                .font(.caption.monospacedDigit())
                .lineLimit(1)
                .minimumScaleFactor(0.8)
                .frame(maxWidth: .infinity)
                .frame(height: 18)
                .foregroundStyle(top > 0 ? .white : .secondary)
                .background(top > 0 ? Color(hex: StripColor.mute) : .black.opacity(0.12), in: RoundedRectangle(cornerRadius: 3))
        }
        .buttonStyle(.plain)
        .help("Highest peak. Click to clear it, or Option-click to clear all")
        .accessibilityLabel("\(label) highest peak")
    }
}

// MARK: Knob

/// A setting with a range, and how to show and read it.
struct Parameter {
    let title: String
    let range: ClosedRange<Double>
    let step: Double
    let normal: Double
    /// Gives small values most of the travel. The range must start above 0.
    var isLog = false
    var help = ""
    let text: (Double) -> String
    /// Turns what was typed into a value.
    var read: (String) -> Double? = NumberField.number

    func position(_ value: Double) -> Double {
        let (low, high) = (range.lowerBound, range.upperBound)
        return isLog ? log(value / low) / log(high / low) : (value - low) / (high - low)
    }

    func value(at position: Double) -> Double {
        let (low, high) = (range.lowerBound, range.upperBound)
        return rounded(isLog ? low * pow(high / low, position) : low + position * (high - low))
    }

    func rounded(_ value: Double) -> Double {
        min(max((value / step).rounded() * step, range.lowerBound), range.upperBound)
    }

    static func milliseconds(_ typed: String) -> Double? {
        guard let number = NumberField.number(typed) else { return nil }
        let text = typed.lowercased()
        return text.contains("s") && !text.contains("ms") ? number * 1000 : number
    }
}

struct Knob: View {
    let parameter: Parameter
    let value: Double
    let change: (Double) -> Void

    var body: some View {
        VStack(spacing: 4) {
            Text(parameter.title).font(.caption).foregroundStyle(.secondary).lineLimit(1)
            dial
                .frame(width: 38, height: 38)
                .modifier(ValueDrag(position: parameter.position(value), travel: 160, move: { position in
                    let next = parameter.value(at: position)
                    if next != value { change(next) }
                }, reset: { change(parameter.normal) }))
                .accessibilityRepresentation {
                    Slider(value: Binding(get: { value }, set: { change(parameter.rounded($0)) }), in: parameter.range) {
                        Text(parameter.title)
                    }
                    .accessibilityValue(parameter.text(value))
                }
            NumberField(text: parameter.text(value), label: parameter.title) { typed in
                if let next = parameter.read(typed), next.isFinite { change(parameter.rounded(next)) }
            }
            .frame(width: 60)
        }
        .frame(width: 66)
        .help(parameter.help + (parameter.help.isEmpty ? "" : ". ") + "Double-click to reset")
    }

    private var dial: some View {
        let position = parameter.position(value)
        return ZStack {
            arc(1).stroke(.secondary.opacity(0.3), style: StrokeStyle(lineWidth: 3, lineCap: .round))
            arc(position).stroke(Color.accentColor, style: StrokeStyle(lineWidth: 3, lineCap: .round))
            Circle().fill(Color(nsColor: .controlColor)).shadow(color: .black.opacity(0.3), radius: 1, y: 0.5).padding(6)
            Capsule().fill(.primary).frame(width: 2, height: 9).offset(y: -7).rotationEffect(.degrees(-135 + 270 * position))
        }
    }

    /// Three quarters of a circle, open at the bottom.
    private func arc(_ to: Double) -> some Shape {
        Circle().inset(by: 2).trim(from: 0, to: 0.75 * to).rotation(.degrees(135))
    }
}

// MARK: Buttons

/// A lit button on a channel strip.
struct StripButton: ToggleStyle {
    let tint: Color
    var text = Color.white

    func makeBody(configuration: Configuration) -> some View {
        Button { configuration.isOn.toggle() } label: {
            configuration.label
                .font(.caption.weight(.semibold))
                .lineLimit(1)
                .frame(maxWidth: .infinity)
                .frame(height: 20)
                .foregroundStyle(configuration.isOn ? text : .primary)
                .background(configuration.isOn ? tint : Color(nsColor: .controlColor), in: RoundedRectangle(cornerRadius: 4))
                .overlay(RoundedRectangle(cornerRadius: 4).stroke(.secondary.opacity(0.25)))
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(.isToggle)
        .accessibilityValue(configuration.isOn ? "On" : "Off")
    }
}

/// A fader lying down, for places without a strip.
struct GainSlider: View {
    let title: String
    let gain: Double
    let change: (Double) -> Void

    var body: some View {
        LabeledContent(title) {
            HStack {
                Slider(
                    value: Binding(
                        get: { GainScale.position(db: GainScale.db(gain: gain)) },
                        set: { change(GainScale.gain(db: GainScale.db(position: $0))) }
                    ),
                    in: 0...1
                )
                .frame(minWidth: 160)
                Text("\(GainScale.label(db: GainScale.db(gain: gain))) dB")
                    .monospacedDigit()
                    .frame(width: 70, alignment: .trailing)
            }
        }
        .contextMenu { Button("Reset to 0 dB") { change(1) } }
        .help("Right-click to reset")
    }
}
