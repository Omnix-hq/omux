import AppKit
import SwiftUI
import Testing
@testable import Omux

@MainActor
@Test func terminalFocusWaitsForWindowAttachmentAndIgnoresCancelledRequests() async {
    _ = NSApplication.shared
    let frame = NSRect(x: 0, y: 0, width: 680, height: 400)
    let host = NativeSurface.Host(frame: frame)
    let terminal = ShellView(frame: frame)
    host.install(terminal)
    host.requestFocus(1)
    await drainMainQueue()

    let window = NSWindow(contentRect: frame, styleMask: .titled, backing: .buffered, defer: false)
    window.isReleasedWhenClosed = false
    defer { window.close() }
    window.contentView?.addSubview(host)
    await drainMainQueue()
    #expect(window.firstResponder === terminal)

    window.makeFirstResponder(window)
    host.requestFocus(2)
    host.requestFocus(nil)
    await drainMainQueue()
    #expect(window.firstResponder === window)
}

@MainActor
@Test func splitTerminalTabsRestoreFocusAndSendOrdinaryKeysToTheSelectedShell() async throws {
    _ = NSApplication.shared
    let folder = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: false)
    defer { try? FileManager.default.removeItem(at: folder) }
    let suite = "OmuxTerminalFocus-\(UUID())"
    let preferences = try #require(UserDefaults(suiteName: suite))
    defer { preferences.removePersistentDomain(forName: suite) }
    let helper = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
        .deletingLastPathComponent().deletingLastPathComponent().appending(path: ".build/debug/omux-pty")
    let model = AppModel(services: WorkspaceServices(preferences: preferences, terminalHelper: helper),
                         windowID: UUID(), directory: folder)
    let workspace = model.active
    var hosts: [PersistentTerminal] = []
    defer {
        model.shutdown()
        hosts.forEach { $0.stop() }
    }

    func trackActiveTerminal() throws -> TerminalSession {
        let terminal = try #require(model.activeTerminal)
        hosts.append(try #require(terminal.persistence, "The focus test needs the built Omux PTY helper."))
        return terminal
    }

    let left = workspace.focusedPane
    let leftTerminal = try trackActiveTerminal()
    model.split(.right, pane: left, workspace: workspace)
    let right = workspace.focusedPane
    let rightTerminal = try trackActiveTerminal()

    struct WorkspacePanes: View {
        let workspace: Workspace
        let model: AppModel

        var body: some View {
            PaneTreeView(tree: workspace.visibleTree, model: model, workspace: workspace)
                .coordinateSpace(name: workspace.id)
        }
    }

    let frame = NSRect(x: 0, y: 0, width: 1040, height: 440)
    let window = NSWindow(contentRect: frame, styleMask: .titled, backing: .buffered, defer: false)
    window.isReleasedWhenClosed = false
    defer { window.close() }
    let root = NSHostingView(rootView: WorkspacePanes(workspace: workspace, model: model))
    window.contentView = root

    func waitForFocus(_ terminal: TerminalSession) async -> Bool {
        for _ in 0..<50 {
            root.layoutSubtreeIfNeeded()
            if window.firstResponder === terminal.view { return true }
            try? await Task.sleep(for: .milliseconds(20))
        }
        return false
    }

    func prepareRead(in terminal: TerminalSession) async throws {
        let command = #"printf '\nOMUX_FOCUS_%s\n' READY; IFS= read -r value; printf '\nOMUX_FOCUS_REPLY=%s\n' "$value""#
        try model.sessions.send(Data((command + "\r").utf8), to: terminal.id)
        try #require(await waitForScreen(model.sessions, terminal.id, containing: "OMUX_FOCUS_READY"),
                     "The shell should be ready to accept typed input.")
    }

    func typeAndSubmit(_ character: String, keyCode: UInt16) throws {
        let responder = try #require(window.firstResponder)
        for (characters, code) in [(character, keyCode), ("\r", UInt16(36))] {
            let event = try #require(NSEvent.keyEvent(with: .keyDown, location: .zero, modifierFlags: [],
                                                     timestamp: 0, windowNumber: window.windowNumber, context: nil,
                                                     characters: characters, charactersIgnoringModifiers: characters,
                                                     isARepeat: false, keyCode: code))
            responder.keyDown(with: event)
        }
    }

    try #require(await waitForFocus(rightTerminal))
    try await prepareRead(in: leftTerminal)
    try await prepareRead(in: rightTerminal)
    leftTerminal.setTerminalTitle(source: leftTerminal.view, title: "Shell")
    rightTerminal.setTerminalTitle(source: rightTerminal.view, title: "Shell")
    #expect(workspace.accessibilityLabel(for: left.active, in: left) == "Shell, tab 1 of 1, Pane 1")
    #expect(workspace.accessibilityLabel(for: right.active, in: right) == "Shell, tab 1 of 1, Pane 2")

    model.addTab(.terminal, to: right, workspace: workspace)
    let newTerminal = try trackActiveTerminal()
    try #require(await waitForFocus(newTerminal), "Opening a tab should focus its terminal.")
    try await prepareRead(in: newTerminal)
    newTerminal.setTerminalTitle(source: newTerminal.view, title: "Shell")
    #expect(workspace.accessibilityLabel(for: right.active, in: right) == "Shell, tab 2 of 2, Pane 2")
    try typeAndSubmit("a", keyCode: 0)
    try #require(await waitForScreen(model.sessions, newTerminal.id, containing: "OMUX_FOCUS_REPLY=a"))

    model.closeActiveTab()
    #expect(model.closedTerminals.map(\.id) == [newTerminal.id])
    #expect(workspace.focusedPaneID == right.id)
    try #require(await waitForFocus(rightTerminal), "Closing the selected tab should focus its neighbor in the same pane.")
    try typeAndSubmit("b", keyCode: 11)
    try #require(await waitForScreen(model.sessions, rightTerminal.id, containing: "OMUX_FOCUS_REPLY=b"))

    model.addTab(.terminal, to: right, workspace: workspace)
    let disposableTerminal = try trackActiveTerminal()
    try #require(await waitForFocus(disposableTerminal))
    model.endActiveTerminal()
    try #require(await waitForFocus(rightTerminal))

    model.closeActiveTab()
    #expect(workspace.tree.panes.map(\.id) == [left.id])
    #expect(workspace.focusedPaneID == left.id)
    #expect(model.closedTerminals.map(\.id) == [newTerminal.id, rightTerminal.id])
    try #require(await waitForFocus(leftTerminal), "Closing the last tab in a split should focus the remaining pane.")
    try typeAndSubmit("c", keyCode: 8)
    try #require(await waitForScreen(model.sessions, leftTerminal.id, containing: "OMUX_FOCUS_REPLY=c"))
}

@MainActor
private func drainMainQueue() async {
    await withCheckedContinuation { continuation in
        DispatchQueue.main.async { continuation.resume() }
    }
}

@MainActor
@Test func mouseReportingDoesNotReceiveNativeSelectionGestures() throws {
    let terminal = ShellView(frame: NSRect(x: 0, y: 0, width: 680, height: 400))
    terminal.feed(text: "\u{1b}[?1002h\u{1b}[?1006hLocal selection stays in Omux")
    var reported = ""
    terminal.externalInput = { reported += String(decoding: $0, as: UTF8.self) }

    func event(_ type: NSEvent.EventType, x: CGFloat, clicks: Int = 1,
               modifiers: NSEvent.ModifierFlags = []) throws -> NSEvent {
        try #require(NSEvent.mouseEvent(
            with: type, location: NSPoint(x: x, y: 392), modifierFlags: modifiers,
            timestamp: 0, windowNumber: 0, context: nil, eventNumber: 0,
            clickCount: clicks, pressure: type == .leftMouseUp ? 0 : 1
        ))
    }

    terminal.mouseDown(with: try event(.leftMouseDown, x: 4))
    terminal.mouseDragged(with: try event(.leftMouseDragged, x: 120))
    terminal.mouseUp(with: try event(.leftMouseUp, x: 120))
    #expect(terminal.selection.getSelectedText().contains("Local selection"))
    terminal.dataReceived(slice: Array(" streaming update".utf8)[...])
    #expect(terminal.selectionActive)
    #expect(reported.isEmpty)

    terminal.mouseDown(with: try event(.leftMouseDown, x: 24, clicks: 2))
    terminal.mouseUp(with: try event(.leftMouseUp, x: 24, clicks: 2))
    #expect(reported.isEmpty)

    terminal.mouseDown(with: try event(.leftMouseDown, x: 24))
    terminal.mouseUp(with: try event(.leftMouseUp, x: 24))
    #expect(reported.contains("M"))
    #expect(reported.contains("m"))

    reported = ""
    terminal.mouseDown(with: try event(.leftMouseDown, x: 24, modifiers: .option))
    terminal.mouseDragged(with: try event(.leftMouseDragged, x: 120, modifiers: .option))
    terminal.mouseUp(with: try event(.leftMouseUp, x: 120, modifiers: .option))
    #expect(reported.contains("[<40;"))
}

@MainActor
@Test func restoredTerminalQueriesDoNotReachTheLiveShell() {
    let terminal = ShellView(frame: NSRect(x: 0, y: 0, width: 680, height: 400))
    var bells = 0
    terminal.onBell = { bells += 1 }
    let cursorQuery = Array("\u{7}\u{1b}[6n".utf8)
    var responses = 0
    terminal.externalInput = { _ in responses += 1 }
    terminal.replay = TerminalReplay(columns: nil, rows: nil)
    var header = [UInt32(cursorQuery.count), 0].withUnsafeBytes { Array($0) }
    header.append(contentsOf: cursorQuery)
    terminal.dataReceived(slice: header[...3])
    #expect(terminal.replay != nil)
    terminal.dataReceived(slice: header[4...])
    #expect(responses == 0)
    #expect(bells == 0)
    terminal.dataReceived(slice: cursorQuery[...])
    #expect(responses == 1)
    #expect(bells == 1)
}

@MainActor
@Test func codexShiftReturnUsesNewlineWhenExtendedKeysAreUnavailable() throws {
    let terminal = ShellView(frame: NSRect(x: 0, y: 0, width: 680, height: 400))
    var bytes: [UInt8] = []
    terminal.externalInput = { bytes.append(contentsOf: $0) }
    func event(_ modifiers: NSEvent.ModifierFlags) throws -> NSEvent {
        try #require(NSEvent.keyEvent(with: .keyDown, location: .zero, modifierFlags: modifiers,
                                      timestamp: 0, windowNumber: 0, context: nil, characters: "\r",
                                      charactersIgnoringModifiers: "\r", isARepeat: false, keyCode: 36))
    }
    let shift = try event(.shift)
    #expect(!terminal.handleShiftReturn(shift))
    terminal.codexActive = true
    #expect(terminal.handleShiftReturn(shift))
    #expect(bytes == [10])
    #expect(try !terminal.handleShiftReturn(event([])))
    terminal.feed(text: "\u{1b}[>1u")
    #expect(!terminal.handleShiftReturn(shift))
}

@MainActor
@Test func terminalReplaySeparatesLiveOutputAfterResizeAcrossChunks() throws {
    let beforeResize = Array("before".utf8)
    let afterResize = Array("-after".utf8)
    let liveBytes = Array("live-output".utf8)
    var block = [UInt32(beforeResize.count + afterResize.count), 1].withUnsafeBytes { Array($0) }
    block += withUnsafeBytes(of: UInt32(beforeResize.count)) { Array($0) }
    block += withUnsafeBytes(of: UInt16(100)) { Array($0) }
    block += withUnsafeBytes(of: UInt16(40)) { Array($0) }
    let splitIndex = block.count + 4
    block += beforeResize + afterResize

    let replay = TerminalReplay(columns: 80, rows: 24)
    #expect(replay.append(block[..<splitIndex]) == nil)

    var secondChunk = Array(block[splitIndex...])
    secondChunk += liveBytes
    let restored = try #require(replay.append(secondChunk[...]))

    try #require(restored.parts.count == 2)
    #expect(restored.parts[0].size?.columns == 80)
    #expect(restored.parts[0].size?.rows == 24)
    #expect(Array(restored.parts[0].bytes) == beforeResize)
    #expect(restored.parts[1].size?.columns == 100)
    #expect(restored.parts[1].size?.rows == 40)
    #expect(Array(restored.parts[1].bytes) == afterResize)
    #expect(Array(restored.live) == liveBytes)
}

@MainActor
@Test func coalescedShellDragCopiesFromPressAndSurvivesRedraw() throws {
    let view = ShellView(frame: NSRect(x: 0, y: 0, width: 680, height: 400))
    let board = NSPasteboard.withUniqueName()
    defer { board.releaseGlobally() }
    view.feed(text: "first word and more text")
    func mouse(_ type: NSEvent.EventType, _ x: CGFloat) throws -> NSEvent {
        try #require(NSEvent.mouseEvent(with: type, location: .init(x: x, y: 392), modifierFlags: [],
            timestamp: 0, windowNumber: 0, context: nil, eventNumber: 0, clickCount: 1, pressure: 1))
    }
    for (from, to) in [(CGFloat(2), CGFloat(110)), (110, 2)] {
        view.mouseDown(with: try mouse(.leftMouseDown, from))
        view.mouseDragged(with: try mouse(.leftMouseDragged, to))
        view.mouseUp(with: try mouse(.leftMouseUp, to))
        view.copySelection(to: board)
        #expect(board.string(forType: .string)?.hasPrefix("first word") == true)
    }
    let before = board.string(forType: .string)
    view.dataReceived(slice: Array("\rchanged on redraw".utf8)[...])
    view.copySelection(to: board)
    #expect(board.string(forType: .string) == before)
    view.mouseDown(with: try mouse(.leftMouseDown, 4))
    view.mouseUp(with: try mouse(.leftMouseUp, 4))
    let revision = board.changeCount
    view.copySelection(to: board)
    #expect(board.changeCount == revision)
}

@MainActor
@Test func interactiveShellRestoresColorAfterAutomationLaunch() {
    let environment = TerminalSession.interactiveEnvironment(["TERM": "dumb", "CODEX_CI": "1", "NO_COLOR": "1"])
    #expect(environment["TERM"] == "xterm-256color")
    #expect(environment["COLORTERM"] == "truecolor")
    #expect(environment["NO_COLOR"] == nil)
    #expect(environment["CODEX_CI"] == nil)
    #expect(TerminalSession.interactiveEnvironment(["NO_COLOR": "1"])["NO_COLOR"] == "1")
    let view = ShellView(frame: NSRect(x: 0, y: 0, width: 680, height: 400))
    view.feed(text: "\u{1b}[38;2;12;140;235mblue\u{1b}[0m")
    let appearance = TerminalScreenColors.capture(view, profile: TerminalProfile())
    #expect(appearance?.runs.first?.foreground == 0x0c8ceb)
}

@MainActor
@Test func dimTerminalColorsRoundEachChannelIndependently() {
    let view = ShellView(frame: NSRect(x: 0, y: 0, width: 680, height: 400))
    view.feed(text: "\u{1b}[2;38;2;255;2;0;48;2;0;4;1mtext\u{1b}[0m")
    let appearance = TerminalScreenColors.capture(view, profile: TerminalProfile())
    #expect(appearance?.runs.first?.foreground == 0x800301)
    #expect(appearance?.runs.first?.background == 0x000401)
}

@MainActor
@Test func paneResizeAppliesOnlySettledGridAndKeepsWrappedOutput() async throws {
    let host = NativeSurface.Host(frame: NSRect(x: 0, y: 0, width: 720, height: 432))
    let shell = ShellView(frame: host.bounds)
    host.install(shell)
    host.layoutSubtreeIfNeeded()
    let start = shell.getTerminal().cols
    let sample = "begin-" + String(repeating: "0123456789", count: 14) + "-end"
    shell.feed(text: sample + "\r\nready")
    for width in [460, 180, 32, 510] {
        host.setFrameSize(.init(width: width, height: 432))
        host.needsLayout = true
        host.layoutSubtreeIfNeeded()
        #expect(shell.getTerminal().cols == start)
    }
    for _ in 0..<50 where shell.frame.size != host.bounds.size {
        try await Task.sleep(for: .milliseconds(25))
    }
    #expect(shell.frame.size == host.bounds.size)
    #expect(shell.getTerminal().cols < start)
    shell.selectAll()
    #expect(shell.getSelection()?.contains(sample) == true)
}

@MainActor
@Test func codexRepaintMovesSelectionWithTextAndPreservesCopy() throws {
    let view = ShellView(frame: NSRect(x: 0, y: 0, width: 680, height: 400))
    view.feed(text: "\u{1b}[?1049h\u{1b}[?1002hfirst\r\nhello 🌍\r\nsecond line\r\nlast")
    let board = NSPasteboard.withUniqueName()
    defer { board.releaseGlobally() }
    let release = try #require(NSEvent.mouseEvent(with: .leftMouseUp, location: .init(x: 2, y: 380),
        modifierFlags: [], timestamp: 0, windowNumber: 0, context: nil, eventNumber: 0, clickCount: 1, pressure: 0))

    view.selection.setSelection(start: .init(col: 6, row: 2), end: .init(col: 1, row: 1))
    view.mouseUp(with: release)
    let original = try #require(view.getSelection())
    #expect(original.contains("ello 🌍"))
    #expect(original.contains("second"))
    // A synchronized redraw may arrive as multiple PTY reads.
    view.dataReceived(slice: Array("\u{1b}[?2026h\u{1b}[2J\u{1b}[Hnew\r\nfirst".utf8)[...])
    view.dataReceived(slice: Array("\r\nhello 🌍\r\nsecond line\r\nlast\u{1b}[?2026l".utf8)[...])
    #expect(view.selection.start.row == 3)
    #expect(view.selection.end.row == 2)
    #expect(view.getSelection() == original)
    view.copySelection(to: board)
    #expect(board.string(forType: .string) == original)

    view.dataReceived(slice: Array("\u{1b}[2J\u{1b}[Hhello 🌍\r\nsecond line\r\nlast".utf8)[...])
    #expect(view.selection.start.row == 1)
    #expect(view.selection.end.row == 0)
    #expect(view.getSelection() == original)
    view.dataReceived(slice: Array("\u{1b}[2J\u{1b}[Hunrelated output".utf8)[...])
    #expect(!view.selectionActive)
    #expect(view.selectedCommand == nil)
}

@MainActor
@Test func terminalSelectionContrastFollowsTheProfile() {
    let view = ShellView(frame: NSRect(x: 0, y: 0, width: 680, height: 400))
    TerminalProfile().applyColors(to: view)
    #expect(view.selectedTextForegroundColor == .white)
    TerminalProfile(selection: 0xffee99).applyColors(to: view)
    #expect(view.selectedTextForegroundColor == .black)
    TerminalProfile(selection: 0x102040).applyColors(to: view)
    #expect(view.selectedTextForegroundColor == .white)
}

@MainActor
@Test func codexSelectionClipsAtComposerAndRestoresOnScrollBack() throws {
    let view = ShellView(frame: NSRect(x: 0, y: 0, width: 680, height: 400))
    let original = "alpha\r\nbeta\r\ngamma\r\nAsk Codex"
    view.feed(text: "\u{1b}[?1049h" + original)
    view.selection.setSelection(start: .init(col: 1, row: 0), end: .init(col: 3, row: 2))
    view.mouseUp(with: try #require(NSEvent.mouseEvent(with: .leftMouseUp, location: .init(x: 2, y: 380),
        modifierFlags: [], timestamp: 0, windowNumber: 0, context: nil, eventNumber: 0, clickCount: 1, pressure: 0)))
    let text = try #require(view.getSelection())
    func paint(_ content: String) {
        view.dataReceived(slice: Array(("\u{1b}[2J\u{1b}[H" + content).utf8)[...])
    }
    paint("earlier\r\nalpha\r\nbeta\r\nAsk Codex")
    #expect(view.selection.start.row == 1)
    #expect(view.selection.end.row == 2)
    #expect(view.getSelection()?.contains("Ask Codex") == false)
    #expect(view.selectedCommand == text)
    paint("beta\r\ngamma\r\nlater\r\nAsk Codex")
    #expect(view.selection.start == .init(col: 0, row: 0))
    #expect(view.selection.end == .init(col: 3, row: 1))
    #expect(view.selectedCommand == text)
    paint(original)
    #expect(view.getSelection() == text)
    view.dataReceived(slice: Array("\u{1b}[?1049l".utf8)[...])
    #expect(!view.selectionActive)
}

@MainActor
@Test func repaintDoesNotChooseBetweenDuplicateCommands() {
    let view = ShellView(frame: NSRect(x: 0, y: 0, width: 680, height: 400))
    view.feed(text: "\u{1b}[?1049hrepeated")
    view.selection.setSelection(start: .init(col: 0, row: 0), end: .init(col: 8, row: 0))
    view.dataReceived(slice: Array("\u{1b}[2J\u{1b}[Hnew\r\nrepeated\r\nrepeated".utf8)[...])
    #expect(!view.selectionActive)
}
