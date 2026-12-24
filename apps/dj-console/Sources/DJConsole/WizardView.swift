import SwiftUI

/// Setup, one decision per step: who you are, what this Mac plays, what you hear and speak with, and the room.
struct WizardView: View {
    @EnvironmentObject var model: AppModel
    @State private var roomChoice = RoomChoice.new
    @State private var existingRoomId: String?

    private enum RoomChoice { case new, existing }

    private var step: SetupStep { model.user == nil ? .account : model.setupStep }

    var body: some View {
        VStack(spacing: 0) {
            stepHeader
            Divider()
            Form {
                switch step {
                case .account: accountStep
                case .sources: sourcesStep
                case .audio: AudioStep(mixer: model.mixer)
                case .room: roomStep
                }
            }
            .formStyle(.grouped)
            .frame(maxWidth: 640)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            Divider()
            footer
        }
        .messageBar()
        .navigationTitle("Set Up a Show")
        .task { await model.refreshLists() }
        .deleteRoomConfirmation()
    }

    // MARK: Chrome

    private var stepHeader: some View {
        HStack(spacing: 28) {
            ForEach(SetupStep.allCases) { item in
                Button {
                    move(to: item)
                } label: {
                    HStack(spacing: 8) {
                        Image(systemName: item.rawValue < step.rawValue ? "checkmark.circle.fill" : "\(item.rawValue + 1).circle\(item == step ? ".fill" : "")")
                        Text(item.title).fontWeight(item == step ? .semibold : .regular)
                    }
                    .foregroundStyle(item == step ? Color.accentColor : Color.secondary)
                }
                .buttonStyle(.plain)
                .disabled(model.user == nil && item != .account)
            }
        }
        .padding(.vertical, 14)
    }

    private var footer: some View {
        HStack {
            if !model.config.lastRoomId.isEmpty && model.user != nil {
                Button("Cancel") { model.showWizard = false }
                    .keyboardShortcut(.cancelAction)
            }
            Spacer()
            if model.busy { ProgressView().controlSize(.small) }
            if let previous = SetupStep(rawValue: step.rawValue - 1) {
                Button("Back") { model.setupStep = previous }
            }
            if let next = SetupStep(rawValue: step.rawValue + 1) {
                Button("Continue") { move(to: next) }
                    .keyboardShortcut(.defaultAction)
                    .disabled(model.user == nil || (step == .sources && !sourcesReady))
            } else {
                Button(roomChoice == .new ? "Create Room and Start" : "Use Room and Start", action: finish)
                    .keyboardShortcut(.defaultAction)
                    .disabled(!canFinish)
            }
        }
        .padding(16)
    }

    private var sourcesReady: Bool {
        if model.busy || model.selectedSources.isEmpty { return false }
        return !model.sourceLocal || model.libraryLoginNeeded == nil || model.libraryLogin.isComplete
    }

    /// Going on from Sources checks the local library first, so its login can be asked for here.
    private func move(to next: SetupStep) {
        guard step == .sources, next.rawValue > step.rawValue, model.sourceLocal else {
            model.setupStep = next
            return
        }
        Task {
            if await model.checkLibraryLogin(), model.setupStep == .sources { model.setupStep = next }
        }
    }

    private var selectedRoom: CreatedRoom? {
        model.rooms.first { $0.id == existingRoomId }
    }

    private var canFinish: Bool {
        guard !model.busy, !model.selectedSources.isEmpty else { return false }
        switch roomChoice {
        case .new: return !model.roomTitle.trimmingCharacters(in: .whitespaces).isEmpty
        case .existing: return selectedRoom != nil
        }
    }

    private func finish() {
        model.saveConfig()
        Task {
            if roomChoice == .new {
                await model.createAndStart()
            } else if let room = selectedRoom {
                await model.attachExisting(room)
            }
        }
    }

    // MARK: Steps

    @ViewBuilder
    private var accountStep: some View {
        Section("Server") { ServerFields() }
        if let user = model.user {
            Section("Signed In") {
                LabeledContent(user.name, value: user.email)
            }
        } else {
            Section("Sign In") {
                Button("Sign In with Google…") {
                    Task { await model.startGoogleSignIn() }
                }
                .buttonStyle(.borderedProminent)
                .disabled(model.busy)
            }
            Section("Or Use Email") {
                TextField("Email", text: $model.email)
                SecureField("Password", text: $model.password)
                Button("Sign In") {
                    Task { await model.signIn() }
                }
                .disabled(model.busy || model.email.isEmpty || model.password.isEmpty)
            }
        }
    }

    @ViewBuilder
    private var sourcesStep: some View {
        Section {
            Toggle("Spotify", isOn: model.sourceBinding(\.sourceSpotify))
            if model.sourceSpotify {
                accountRow(linked: model.spotifyLinked, connect: model.openSpotifyConnect)
            }
        } footer: {
            Footnote("Spotify needs a Premium account.")
        }
        Section {
            Toggle("TIDAL", isOn: model.sourceBinding(\.sourceTidal))
            if model.sourceTidal {
                accountRow(linked: model.tidalLinked, connect: model.openTidalConnect)
            }
        }
        Section {
            Toggle("YouTube", isOn: model.sourceBinding(\.sourceYoutube))
        }
        Section {
            Toggle("Local library", isOn: model.sourceBinding(\.sourceLocal))
            if model.sourceLocal {
                FolderField(title: "Music folder", path: $model.config.musicFolder)
                if model.libraryLoginNeeded != nil {
                    TextField("Navidrome username", text: $model.libraryLogin.username, prompt: Text("Required"))
                    SecureField("Navidrome password", text: $model.libraryLogin.password, prompt: Text("Required"))
                }
            }
        } footer: {
            if model.sourceLocal, let needed = model.libraryLoginNeeded { Footnote(needed.explanation) }
        }
    }

    private func accountRow(linked: Bool, connect: @escaping () -> Void) -> some View {
        LabeledContent("Account") {
            HStack {
                Text(linked ? "Connected" : "Not connected").foregroundStyle(.secondary)
                Button(linked ? "Reconnect…" : "Connect…", action: connect)
            }
        }
    }

    @ViewBuilder
    private var roomStep: some View {
        Section {
            Picker("Room", selection: $roomChoice) {
                Text("New room").tag(RoomChoice.new)
                Text("Existing room").tag(RoomChoice.existing)
            }
            .pickerStyle(.segmented)
            .labelsHidden()
        }
        if roomChoice == .new {
            Section {
                TextField("Title", text: $model.roomTitle)
                Picker("Show", selection: $model.selectedShowId) {
                    Text("None").tag("")
                    ForEach(model.shows) { Text($0.title).tag($0.id) }
                }
                Toggle("List in lobby", isOn: $model.newRoomPublic)
            }
        } else {
            Section {
                if model.rooms.isEmpty {
                    Text("No rooms yet.").foregroundStyle(.secondary)
                }
                ForEach(model.rooms) { existingRow($0) }
            }
        }
        Section {
            Toggle("Show the room on this Mac", isOn: Binding(
                get: { model.config.showRoomView },
                set: { model.setShowRoomView($0) }
            ))
        } footer: {
            Footnote("Leave this off if you run the room from another computer. While it is on, this Mac counts as a listener.")
        }
    }

    private func existingRow(_ room: CreatedRoom) -> some View {
        HStack {
            Button {
                existingRoomId = room.id
            } label: {
                HStack {
                    Image(systemName: existingRoomId == room.id ? "largecircle.fill.circle" : "circle")
                        .foregroundStyle(existingRoomId == room.id ? Color.accentColor : Color.secondary)
                    Text(room.title.ifEmpty("Untitled room"))
                    if room.id == model.config.lastRoomId {
                        Text("Current").font(.caption).foregroundStyle(.secondary)
                    }
                    Spacer()
                    Text(room.isPublic ? "In lobby" : "Unlisted").foregroundStyle(.secondary)
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityAddTraits(existingRoomId == room.id ? .isSelected : [])
            Button("Delete \(room.title)", systemImage: "trash") {
                model.confirmDeleteRoomId = room.id
            }
            .labelStyle(.iconOnly)
            .buttonStyle(.borderless)
        }
    }
}

struct ServerFields: View {
    @EnvironmentObject var model: AppModel
    /// Custom starts from whatever URLs are set, so the preset alone cannot tell that it was chosen.
    @State private var editingCustom = false

    private var preset: ServerPreset {
        editingCustom ? .custom : .matching(api: model.config.apiBaseURL, web: model.config.webBaseURL)
    }

    var body: some View {
        Picker("Server", selection: Binding(
            get: { preset },
            set: { value in
                editingCustom = value == .custom
                Task { await model.setServer(value) }
            }
        )) {
            ForEach(ServerPreset.allCases) { Text($0.title).tag($0) }
        }
        if preset == .custom {
            TextField("API URL", text: $model.config.apiBaseURL)
                .onSubmit { Task { await model.serverChanged() } }
            TextField("Web URL", text: $model.config.webBaseURL)
                .onSubmit { Task { await model.serverChanged() } }
        }
    }
}
