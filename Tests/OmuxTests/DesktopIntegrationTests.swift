import AppKit
import Foundation
import OmuxSessions
import Testing
@testable import Omux

@MainActor
@Test func terminalProfilesDecodeAppleGhosttyAndExistingPalettes() throws {
    let color = NSColor(srgbRed: 0.1, green: 0.2, blue: 0.3, alpha: 1)
    let archivedColor = try NSKeyedArchiver.archivedData(withRootObject: color, requiringSecureCoding: true)
    let mono = try #require(NSFont(name: "Menlo", size: 15))
    let archivedFont = try NSKeyedArchiver.archivedData(withRootObject: mono, requiringSecureCoding: true)
    let xml = try PropertyListSerialization.data(fromPropertyList: [
        "TextColor": archivedColor, "ANSIBlueColor": archivedColor, "Font": archivedFont,
        "CommandString": "would run in Apple Terminal",
    ], format: .xml, options: 0)
    let apple = try TerminalProfile.load(name: "Apple", extension: "terminal", data: xml)
    #expect(apple.fontSize == 15)
    #expect(apple.font(at: 16).fontName == mono.fontName)
    #expect(apple.foreground == apple.colors[4])
    #expect(apple.foreground != nil)

    let ghostty = try TerminalProfile.load(name: "Ghostty", extension: "conf",
        data: Data("palette = 255=#dbdbdb\nbackground = #141414\nfont-size = 17\npalette = 256=000000".utf8))
    #expect(ghostty.colors == [255: 0xdb_db_db])
    #expect(ghostty.fontSize == 17)
    #expect(ghostty.background == 0x14_14_14)
    #expect(TerminalProfile.stored(#"{"4":255}"#).colors == [4: 255])
}

@MainActor
@Test func terminalProfilesDecodeITermColors() throws {
    func swatch(_ red: Double, _ green: Double, _ blue: Double) -> [String: Any] {
        ["Color Space": "sRGB", "Red Component": red, "Green Component": green, "Blue Component": blue]
    }
    let settings: [String: Any] = [
        "Foreground Color": swatch(1, 0, 0),
        "Background Color": swatch(0, 1, 0),
        "Cursor Color": swatch(0, 0, 1),
        "Selection Color": swatch(1, 1, 0),
        "Ansi 0 Color": swatch(0, 1, 1),
        "Ansi 1 Color": ["Red Component": 1.0, "Green Component": 0.0],
        "Ansi 2 Color": swatch(0, 1.1, 0),
        "Ansi 15 Color": swatch(1, 0, 1),
    ]
    let data = try PropertyListSerialization.data(fromPropertyList: settings, format: .xml, options: 0)
    let profile = try TerminalProfile.load(name: "iTerm", extension: "itermcolors", data: data)
    #expect(profile.foreground == 0xff_00_00)
    #expect(profile.background == 0x00_ff_00)
    #expect(profile.cursor == 0x00_00_ff)
    #expect(profile.selection == 0xff_ff_00)
    #expect(profile.colors == [0: 0x00_ff_ff, 15: 0xff_00_ff])
}

@Test func sidebarHooksUpdateKeysIndependentlyAndKeepABoundedLog() throws {
    var state = LocalSidebarState()
    #expect(state.apply(LocalSidebarCommand(.status, key: "build", text: "Building")) == nil)
    #expect(state.apply(LocalSidebarCommand(.status, key: "deploy", text: "Queued")) == nil)
    #expect(state.apply(LocalSidebarCommand(.status, key: "build", text: "Done")) == nil)
    #expect(state.statuses.map(\.text) == ["Done", "Queued"])
    #expect(state.apply(LocalSidebarCommand(.progress, fraction: 1.5)) != nil)
    #expect(state.apply(LocalSidebarCommand(.progress, text: "Tests", fraction: 0.2)) == nil)
    for index in 0...100 { state.apply(LocalSidebarCommand(.log, key: "success", text: "Message \(index)")) }
    let decoded = try JSONDecoder().decode(LocalSidebarState.self, from: JSONEncoder().encode(state))
    #expect(decoded.progress?.fraction == 0.2)
    #expect(decoded.log.count == 100)
    #expect(decoded.log.first?.text == "Message 100")
}

@Test func additionalAgentProvidersValidateResumeIDs() {
    #expect(AgentProvider.pi.accepts(sessionID: "8a929af5-c021-41f0-aeb7-65a4b4e58157"))
    #expect(AgentProvider.amp.accepts(sessionID: "T-8a929af5-c021-41f0-aeb7-65a4b4e58157"))
    #expect(!AgentProvider.amp.accepts(sessionID: "--help"))
    #expect(!AgentProvider.pi.accepts(sessionID: "../session.jsonl"))
}

@Test func agentHookInstallerPreservesExistingSettingsAndIsIdempotent() throws {
    let folder = FileManager.default.temporaryDirectory.appending(path: "omux-hook-test-\(UUID().uuidString)")
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: false)
    defer { try? FileManager.default.removeItem(at: folder) }
    let file = folder.appending(path: "settings.json")
    let source = Data(#"{"model":"custom","hooks":{"Stop":[{"hooks":[{"type":"command","command":"existing hook"}]}]}}"#.utf8)
    try source.write(to: file)
    try FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: file.path)
    #expect(try AgentHookSettings.install(.claude, at: file))
    let installed = try Data(contentsOf: file)
    #expect(String(decoding: installed, as: UTF8.self).contains("existing hook"))
    #expect(String(decoding: installed, as: UTF8.self).contains("custom"))
    #expect(!(try AgentHookSettings.install(.claude, at: file)))
    #expect(try Data(contentsOf: file) == installed)
    #expect((try FileManager.default.attributesOfItem(atPath: file.path)[.posixPermissions] as? NSNumber)?.intValue == 0o600)
}

@Test func pullRequestStatusDecodesCheckRunsAndCommitStatuses() throws {
    let json = """
    {"number":4,"state":"OPEN","url":"https://github.com/example/project/pull/4",
     "title":"Example change","reviewDecision":"CHANGES_REQUESTED",
     "reviewRequests":[{"login":"reviewer"},{"name":"Core team","slug":"core"}],
     "statusCheckRollup":[
       {"name":"Unit tests","status":"COMPLETED","conclusion":"FAILURE","detailsUrl":"https://github.com/example/project/actions/runs/42"},
       {"name":"Optional checks","status":"COMPLETED","conclusion":"SKIPPED"},
       {"context":"Build","state":"PENDING","targetUrl":"http://example.invalid/build"},
       {"context":"Lint","state":"SUCCESS"}
     ]}
    """
    let pull = try JSONDecoder().decode(GitWorktree.PullRequest.self, from: Data(json.utf8))
    #expect(pull.reviewStatus == "Changes requested")
    #expect(pull.reviewRequests?.compactMap(\.label) == ["reviewer", "core"])
    #expect(pull.checks.map(\.outcome) == [.failed, .neutral, .pending, .passed])
    #expect(pull.checkSummary == "1 failed")
    #expect(pull.checks[0].url?.lastPathComponent == "42")
    #expect(pull.checks[2].url == nil)
}
