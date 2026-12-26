import AppKit
import Foundation
import OmuxSessions
import UniformTypeIdentifiers
import Testing
@testable import Omux

private final class PromisedImageReceiver: NSFilePromiseReceiver {
    override func receivePromisedFiles(
        atDestination destinationDir: URL,
        options: [AnyHashable: Any] = [:],
        operationQueue: OperationQueue,
        reader: @escaping (URL, (any Error)?) -> Void
    ) {
        let file = destinationDir.appending(path: "Dragged image.png")
        nonisolated(unsafe) let callback = reader
        operationQueue.addOperation {
            callback(file, nil)
        }
    }
}

@MainActor
@Test(.timeLimit(.minutes(1))) func terminalAttachmentsDeliverPromisedImagesOnMainActor() async throws {
    let (files, delivery) = AsyncStream<URL>.makeStream()
    let receiving = TerminalAttachments.receive([PromisedImageReceiver()]) { file in
        MainActor.preconditionIsolated()
        delivery.yield(file)
        delivery.finish()
    }
    try #require(receiving)
    var iterator = files.makeAsyncIterator()
    let received = await iterator.next()
    let file = try #require(received)
    defer { try? FileManager.default.removeItem(at: file.deletingLastPathComponent()) }
    #expect(file.lastPathComponent == "Dragged image.png")
}

@MainActor
@Test func terminalAttachmentsReadFinderFilesAndFrameEachPath() throws {
    let pasteboard = NSPasteboard.withUniqueName()
    defer { pasteboard.releaseGlobally() }
    let files = [URL(fileURLWithPath: "/tmp/first image.png"), URL(fileURLWithPath: "/tmp/O'Brien [2].png")]
    #expect(pasteboard.writeObjects(files.map { $0 as NSURL }))
    let received = try #require(TerminalAttachments.files(from: pasteboard))
    #expect(received.map(\.path) == files.map(\.path))
    #expect(TerminalAttachments.pasteText(received, bracketed: true) ==
            "\u{1b}[200~'/tmp/first image.png'\u{1b}[201~ \u{1b}[200~'/tmp/O'\\''Brien [2].png'\u{1b}[201~")
    #expect(TerminalAttachments.pasteText([URL(fileURLWithPath: "/tmp/unsafe\nname.png")], bracketed: false) == nil)
}

@MainActor
@Test func terminalAttachmentsStageAnImageFromTheClipboard() throws {
    let pasteboard = NSPasteboard.withUniqueName()
    defer { pasteboard.releaseGlobally() }
    let bitmap = try #require(NSBitmapImageRep(
        bitmapDataPlanes: nil, pixelsWide: 1, pixelsHigh: 1, bitsPerSample: 8,
        samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 4, bitsPerPixel: 32
    ))
    bitmap.setColor(.white, atX: 0, y: 0)
    let original = try #require(bitmap.representation(using: .png, properties: [:]))
    #expect(pasteboard.setData(original, forType: .png))
    let file = try #require(TerminalAttachments.files(from: pasteboard)?.first)
    defer { try? FileManager.default.removeItem(at: file.deletingLastPathComponent()) }
    #expect(file.pathExtension == "png")
    #expect(try Data(contentsOf: file) == original)
}

@MainActor
@Test(arguments: [false, true])
func workspaceDropDeliversOnlyToTheFocusedLocalTerminal(rawImage: Bool) async throws {
    let folder = FileManager.default.temporaryDirectory
    let id = UUID()
    let hub = SessionHub()
    func terminal() -> TerminalSession {
        TerminalSession(directory: folder, workspaceID: id, hub: hub,
                        localCommand: .init(executable: "/bin/sleep", arguments: ["60"]))
    }
    let first = terminal()
    let second = terminal()
    defer { first.close(); second.close() }
    let left = Pane(Surface(content: .terminal(first)))
    let right = Pane(Surface(content: .terminal(second)))
    let workspace = Workspace(id: id, folder: folder, tree: .split(UUID(), .right, .leaf(left), .leaf(right)),
                              focusedPaneIndex: 1)
    var received = ""
    first.view.externalInput = { _ in Issue.record("Attachment went to the wrong pane") }
    second.view.externalInput = { received += String(decoding: $0, as: UTF8.self) }
    let file = folder.appending(path: "O'Brien screen.png")
    let provider: NSItemProvider
    if rawImage {
        let data = try #require(NSImage(size: NSSize(width: 2, height: 2), flipped: false) { _ in true }.tiffRepresentation)
        provider = NSItemProvider(item: data as NSData, typeIdentifier: UTType.tiff.identifier)
    } else {
        provider = NSItemProvider(object: file as NSURL)
    }
    let other = folder.appending(path: "second image.png")
    let providers = rawImage ? [provider] : [provider, NSItemProvider(object: other as NSURL)]
    #expect(TerminalAttachments.receiveDrop(providers, into: workspace))
    for _ in 0..<50 where received.isEmpty { try await Task.sleep(for: .milliseconds(20)) }
    if rawImage {
        let url = URL(fileURLWithPath: String(received.dropFirst().dropLast()))
        #expect(url.lastPathComponent == "Image.png")
        #expect(NSImage(contentsOf: url) != nil)
        if url.deletingLastPathComponent().lastPathComponent.hasPrefix("omux-drop-") {
            try? FileManager.default.removeItem(at: url.deletingLastPathComponent())
        }
    } else {
        #expect(received == TerminalAttachments.pasteText([file, other], bracketed: false))
    }
    workspace.connection = .ssh(destination: "test.example", port: nil)
    #expect(!TerminalAttachments.receiveDrop([provider], into: workspace))
    workspace.connection = nil
    second.close()
    #expect(!TerminalAttachments.receiveDrop([provider], into: workspace))
}
