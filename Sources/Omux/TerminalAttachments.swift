import AppKit
import ImageIO
import UniformTypeIdentifiers

@MainActor
enum TerminalAttachments {
    private static let imageTypes: [NSPasteboard.PasteboardType] = [.png, .init(UTType.jpeg.identifier), .tiff]
    static let dragTypes = [.fileURL] + imageTypes + NSFilePromiseReceiver.readableDraggedTypes.map {
        NSPasteboard.PasteboardType($0)
    }

    private static let promiseQueue: OperationQueue = {
        let queue = OperationQueue()
        queue.qualityOfService = .userInitiated
        return queue
    }()

    static func files(from pasteboard: NSPasteboard) -> [URL]? {
        let files = pasteboard.readObjects(forClasses: [NSURL.self], options: [.urlReadingFileURLsOnly: true]) as? [URL]
        if let files, !files.isEmpty { return files }
        guard let type = pasteboard.availableType(from: imageTypes),
              let data = pasteboard.data(forType: type) else { return nil }
        return imageFile(data).map { [$0] }
    }

    private static func imageFile(_ data: Data) -> URL? {
        guard let source = CGImageSourceCreateWithData(data as CFData, nil),
              let sourceType = CGImageSourceGetType(source) as String?,
              let folder = makeTemporaryDirectory() else { return nil }
        let fileType = sourceType == UTType.jpeg.identifier ? UTType.jpeg : UTType.png
        let file = folder.appending(path: "Image").appendingPathExtension(fileType == .jpeg ? "jpg" : "png")
        if sourceType == fileType.identifier {
            if (try? data.write(to: file, options: .atomic)) != nil { return file }
        } else if let destination = CGImageDestinationCreateWithURL(file as CFURL, fileType.identifier as CFString, 1, nil) {
            CGImageDestinationAddImageFromSource(destination, source, 0, nil)
            if CGImageDestinationFinalize(destination) { return file }
        }
        try? FileManager.default.removeItem(at: folder)
        return nil
    }

    static func receive(_ promises: [NSFilePromiseReceiver], deliver: @escaping @MainActor @Sendable (URL) -> Void) -> Bool {
        var receiving = false
        for promise in promises {
            guard let directory = makeTemporaryDirectory() else { continue }
            receiving = true
            // AppKit calls this reader on promiseQueue, outside the main actor.
            promise.receivePromisedFiles(atDestination: directory, options: [:], operationQueue: promiseQueue) { @Sendable file, error in
                guard error == nil else { return }
                Task { @MainActor in deliver(file) }
            }
        }
        return receiving
    }

    static let sidebarTypes = [UTType.fileURL.identifier, UTType.image.identifier] + NSFilePromiseReceiver.readableDraggedTypes

    static func receiveDrop(_ providers: [NSItemProvider], into workspace: Workspace) -> Bool {
        guard !providers.isEmpty, let target = workspace.attachmentTarget else { return false }
        // Keep the drop bound to the original pane while the source prepares its files.
        let deliver: @MainActor @Sendable ([URL]) -> Void = { [weak target, weak workspace] files in
            guard let target, workspace?.attachmentTarget === target else { return }
            target.view.insertAttachmentPaths(files)
        }
        // The floating macOS screenshot thumbnail promises a file via AppKit.
        if let promises = NSPasteboard(name: .drag).readObjects(forClasses: [NSFilePromiseReceiver.self])
            as? [NSFilePromiseReceiver], !promises.isEmpty {
            return receive(promises) { deliver([$0]) }
        }

        let items = providers.compactMap { provider -> (NSItemProvider, String)? in
            for type in [UTType.fileURL.identifier, UTType.image.identifier] {
                if provider.hasItemConformingToTypeIdentifier(type) { return (provider, type) }
            }
            return nil
        }
        guard !items.isEmpty else { return false }
        // Start all loads during the drop and paste once, in the original drag order.
        var files = [URL?](repeating: nil, count: items.count)
        var remaining = items.count
        let loaded: @MainActor @Sendable (Int, URL?) -> Void = { index, file in
            files[index] = file
            remaining -= 1
            if remaining == 0 { deliver(files.compactMap { $0 }) }
        }
        for (index, item) in items.enumerated() {
            let (provider, type) = item
            provider.loadDataRepresentation(forTypeIdentifier: type) { data, _ in
                Task { @MainActor in
                    let file = data.flatMap { bytes in
                        type == UTType.fileURL.identifier
                            ? URL(dataRepresentation: bytes, relativeTo: nil) : imageFile(bytes)
                    }
                    loaded(index, file)
                }
            }
        }
        return true
    }

    static func pasteText(_ files: [URL], bracketed: Bool) -> String? {
        let paths = files.compactMap { file -> String? in
            guard file.isFileURL, file.host == nil || file.host == "" || file.host == "localhost" else { return nil }
            let path = file.path(percentEncoded: false)
            guard path.hasPrefix("/"), !path.unicodeScalars.contains(where: CharacterSet.controlCharacters.contains) else { return nil }
            return "'" + path.replacingOccurrences(of: "'", with: "'\\''") + "'"
        }
        guard !paths.isEmpty else { return nil }
        if bracketed {
            // Each image must arrive as a separate paste so the composer can identify it.
            return paths.map { "\u{1b}[200~\($0)\u{1b}[201~" }.joined(separator: " ")
        }
        return paths.joined(separator: " ")
    }

    private static func makeTemporaryDirectory() -> URL? {
        let directory = FileManager.default.temporaryDirectory.appending(path: "omux-drop-\(UUID().uuidString)")
        do {
            try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: false,
                                                    attributes: [.posixPermissions: 0o700])
            return directory
        } catch {
            return nil
        }
    }
}
