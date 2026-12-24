import Foundation
import OmuxSessions

struct OmnixProjectLink: Decodable, Identifiable {
    let project_id, workspace_id: UUID
    let task_ids, issue_ids: [UUID]
    let active: Bool
    var id: UUID { project_id }

    static func labels(_ links: [Self], spaces: [WorkSpaceOption]) -> [UUID: String] {
        var labels = [UUID: String]()
        for link in links where link.active {
            labels[link.id] = spaces.first { $0.id == link.workspace_id }?.path(in: spaces)
        }
        return labels
    }

    func contains(_ item: UUID, in section: OmnixSection) -> Bool {
        switch section {
        case .tasks: task_ids.contains(item)
        case .github: issue_ids.contains(item)
        default: false
        }
    }
}

struct OmnixProjectAPI {
    let account: BrowserAccount
    let owner: UUID

    enum Availability: Error { case notDeployed }

    struct Failure: LocalizedError {
        let message: String
        nonisolated var errorDescription: String? { message }
    }

    func get<T: Decodable>(_ path: String) async throws -> T {
        try JSONDecoder().decode(T.self, from: await request(path))
    }

    func change(project: UUID, from previous: UUID?, to space: UUID?,
                item: UUID? = nil, section: OmnixSection? = nil, assigned: Bool? = nil) async throws {
        var body: [String: Any] = ["workspace_id": space?.uuidString as Any? ?? NSNull()]
        body["previous_id"] = previous?.uuidString
        body["item_id"] = item?.uuidString
        body["kind"] = section?.rawValue
        body["assigned"] = assigned
        let data = try JSONSerialization.data(withJSONObject: body)
        _ = try await request("/omux/links/\(project.uuidString)", body: data)
    }

    private func request(_ path: String, body: Data? = nil) async throws -> Data {
        try Task.checkCancellation()
        let session = try await account.validSession()
        guard session.identity.id == owner, let project = account.project,
              project.url == SupabaseProject.omnix?.url else { throw URLError(.userAuthenticationRequired) }
        var request = URLRequest(url: URL(string: "https://api.omni-x.co.in" + path)!,
                                 cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 15)
        request.setValue("Bearer " + session.accessToken, forHTTPHeaderField: "Authorization")
        if let body {
            request.httpMethod = "POST"
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.httpBody = body
        }
        let (data, response) = try await SupabaseAuthAPI.secureData(for: request)
        try Task.checkCancellation()
        guard account.identity?.id == owner, account.project == project else {
            throw URLError(.userAuthenticationRequired)
        }
        switch (response as? HTTPURLResponse)?.statusCode {
        case 200: return data
        case 404 where path == "/omux/links": throw Availability.notDeployed
        case 403 where body != nil:
            throw Failure(message: "Free accounts can use two super spaces. Disconnect a space in Manage Links or upgrade.")
        case 409: throw Failure(message: "The link changed or is full. Refresh before trying again.")
        default: throw URLError(.badServerResponse)
        }
    }
}
