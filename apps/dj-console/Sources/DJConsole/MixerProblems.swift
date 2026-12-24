import SwiftUI

/// Something wrong with the sound, and where to fix it.
struct MixerProblem: Identifiable, Equatable {
    enum Fix: Equatable { case setup, recordingFolder, privacy(String) }

    let text: String
    var fix: Fix?
    var id: String { text }
}

extension MixerModel {
    /// Everything that needs attention, the most serious first.
    func problems(recordingSpace: TimeInterval?) -> [MixerProblem] {
        guard let status else { return [] }
        var found: [MixerProblem] = []
        func add(_ text: String, _ fix: MixerProblem.Fix? = nil) { found.append(MixerProblem(text: text, fix: fix)) }

        if !error.isEmpty { add(error) }
        if let fault = status.fault { add(fault, .setup) }
        status.broadcast?.problems.forEach { add($0) }
        if let problem = status.recording.problem { add(problem) }
        // The folder cannot change during a recording.
        let chooseFolder: MixerProblem.Fix? = status.recording.active ? nil : .recordingFolder
        if let recordingSpace {
            if recordingSpace < RecordingSpace.low {
                add("The recording disk is nearly full. Free some space or choose another folder.", chooseFolder)
            }
        } else {
            add("The recording folder was not found. Its disk may not be connected.", chooseFolder)
        }

        if status.fault == nil {
            if usesDesk {
                if status.deskSilent == true {
                    add("Music is going out, but nothing is coming back. Check the mixer's levels and the inputs chosen here.", .setup)
                }
            } else if status.running, status.monitorDevice == nil {
                add("The chosen headphones are not connected, so you will not hear the mix.", .setup)
            } else if usesMacSpeakers {
                add("The mix plays through the Mac's speakers. An open mic will squeal, so choose headphones first.", .setup)
            }
        }

        if let problem = status.sendProblem { add("\(problem). Change it in Settings → Broadcast.") }

        if status.micPermission == .denied {
            add("Listening Room may not use the microphone.", .privacy(PrivacyLink.microphone))
        } else if !usesDesk, !mics.isEmpty, status.running, status.micDevice == nil, status.micPermission == .allowed {
            add("The chosen mic is not connected.", .setup)
        } else if status.micDevice != nil {
            // A missing device has its own warning.
            for mic in mics where !mic.strip.present { add("This device has no input \(mic.strip.input).", .setup) }
        }

        if let loss = musicLossDb, let channels = status.playerChannels {
            add(String(
                format: "Music arrives %.0f dB too quiet, because the Mac's sound output has %d channels. Choose a stereo output in System Settings → Sound.",
                loss, channels
            ))
        }
        if status.programmeSilent {
            add("A player is running but no sound arrives. Allow Listening Room under System Audio Recording.", .privacy(PrivacyLink.systemAudio))
        }
        for (player, name) in [("speech", "Speech"), ("ducked", "Voicemail and themes")] {
            if let problem = status.clips?[player]?.problem { add("\(name): \(problem)") }
        }
        if let dropouts = status.dropouts, dropouts > 0 {
            add("\(dropouts) \(dropouts == 1 ? "dropout" : "dropouts") since the devices opened. Choose a larger buffer if this keeps rising.", .setup)
        }
        return found
    }

    /// The strips that turn the music down.
    var sidechain: String {
        var names = mics.filter(\.strip.duckAudio).map(\.strip.title)
        if status?.clips?["speech"]?.duckAudio == true { names.append("Speech") }
        if status?.clips?["ducked"]?.duckAudio == true { names.append("VM + Themes") }
        if status?.clips?["soundboard"] != nil { names.append("Soundboard (per tile)") }
        return names.isEmpty ? "nothing" : names.joined(separator: ", ")
    }
}

struct ProblemList: View {
    @EnvironmentObject var model: AppModel
    let problems: [MixerProblem]
    /// Nil where the devices are already on the page.
    var openSetup: (() -> Void)?

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            ForEach(problems) { problem in
                HStack(alignment: .firstTextBaseline) {
                    Warning(problem.text).fixedSize(horizontal: false, vertical: true)
                    Spacer(minLength: 0)
                    switch problem.fix {
                    case .setup: if let openSetup { Button("Setup…", action: openSetup) }
                    case .recordingFolder: Button("Choose Folder…") { model.chooseRecordingFolder() }
                    case .privacy(let pane): PrivacyLink(pane: pane)
                    case nil: EmptyView()
                    }
                }
            }
        }
        .font(.callout)
        .controlSize(.small)
        .padding(8)
        .background(.orange.opacity(0.1), in: RoundedRectangle(cornerRadius: 6))
    }
}

struct PrivacyLink: View {
    static let microphone = "Privacy_Microphone"
    static let systemAudio = "Privacy_ScreenCapture"

    let pane: String

    var body: some View {
        if let url = URL(string: "x-apple.systempreferences:com.apple.preference.security?\(pane)") {
            Link("Privacy Settings…", destination: url)
        }
    }
}
