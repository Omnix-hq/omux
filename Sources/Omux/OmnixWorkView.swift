import SwiftUI
import OmuxSessions

enum OmnixSection: String, CaseIterable {
    case tasks = "Tasks", github = "GitHub", decisions = "Decisions", initiatives = "Initiatives"

    func link(_ id: UUID) -> URL {
        URL(string: "https://www.omni-x.co.in/\(rawValue.lowercased())?id=\(id.uuidString.lowercased())")!
    }
}

struct WorkSpaceOption: Decodable, Identifiable {
    let id: UUID
    let name: String
    let parent_workspace_id: UUID?

    static func roots(_ spaces: [Self]) -> [Self] {
        spaces.filter { $0.parent_workspace_id == nil }
    }

    func path(in options: [Self]) -> String {
        var seen = Set<UUID>(), names = [String]()
        var current: Self? = self
        while let node = current, seen.insert(node.id).inserted {
            names.append(node.name)
            current = options.first { $0.id == node.parent_workspace_id }
        }
        return names.reversed().joined(separator: " / ")
    }
}

struct OmnixWorkView: View {
    let model: AppModel
    let workspace: Workspace
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        if let owner = model.account.identity?.id, let project = model.account.project,
           project.url == SupabaseProject.omnix?.url {
            OmnixWorkList(model: model, workspace: workspace, owner: owner).id(owner)
        } else {
            ContentUnavailableView {
                Label("Sign in to Omnix", systemImage: "person.crop.circle")
            } description: {
                Text("Use your Omnix account to see tasks, decisions and initiatives.")
            } actions: {
                Button("Account…") {
                    dismiss()
                    DispatchQueue.main.async { model.openAccount() }
                }
            }
        }
    }
}

private struct OmnixWorkList: View {
    struct Item: Decodable, Identifiable {
        let id, workspace_id: UUID
        let title: String
        let status, state, repository_full_name: String?
        let issue_number: Int?

        func destination(_ section: OmnixSection) -> URL? {
            guard section == .github else { return section.link(id) }
            guard let repo = repository_full_name, let number = issue_number, number > 0,
                  repo.range(of: #"^[A-Za-z0-9-]+/[A-Za-z0-9_.-]+$"#, options: .regularExpression) != nil,
                  !repo.hasSuffix("/.."), !repo.hasSuffix("/.") else { return nil }
            return URL(string: "https://github.com/\(repo)/issues/\(number)")
        }
        let owner_name: String?
        let owner_user_id: UUID?
    }

    let model: AppModel
    let workspace: Workspace
    let owner: UUID
    @Environment(\.dismiss) private var dismiss
    @ViewState private var spaces = [WorkSpaceOption]()
    @ViewState private var links = [OmnixProjectLink]()
    @ViewState private var changing = false
    @ViewState private var linkedOnly = false
    @ViewState private var pendingRemoval: OmnixProjectLink?
    @ViewState private var pendingSpace: WorkSpaceOption?
    private var api: OmnixProjectAPI { OmnixProjectAPI(account: model.account, owner: owner) }
    private var link: OmnixProjectLink? { links.first { $0.id == workspace.id } }
    @ViewState private var previewOnly = false
    @ViewState private var previewSpace: UUID?
    private var selected: WorkSpaceOption? {
        guard previewOnly || link?.active == true else { return nil }
        return spaces.first { $0.id == (previewOnly ? previewSpace : link?.workspace_id) }
    }
    private var root: UUID? { selected?.parent_workspace_id ?? selected?.id }
    private var canAssign: Bool { section == .tasks || section == .github }
    @ViewState private var section = OmnixSection.tasks
    @ViewState private var items = [Item]()
    @ViewState private var query = ""
    @ViewState private var mine = false
    @ViewState private var refresh = UUID()
    @ViewState private var loading = true
    @ViewState private var error = ""

    private var matches: [Item] {
        items.filter { (!linkedOnly || link?.contains($0.id, in: section) == true) &&
            (!mine || $0.owner_user_id == owner) && (query.isEmpty || $0.title.localizedStandardContains(query)) }
    }

    private func detail(_ item: Item) -> String {
        let status = (item.status ?? item.state ?? "").replacingOccurrences(of: "_", with: " ").capitalized
        let person = item.owner_user_id == owner ? "You" : item.owner_name
        return [item.repository_full_name, status, person].compactMap { $0 }.joined(separator: " · ")
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack {
                Menu {
                    ForEach(WorkSpaceOption.roots(spaces)) { option in
                        Button(option.name) { choose(option) }
                    }
                } label: {
                    Text(spaces.first { $0.id == root }?.name ?? "Choose super space")
                }
                if let root {
                    let children = spaces.filter { $0.parent_workspace_id == root }
                    if !children.isEmpty {
                        Menu {
                            if let parent = spaces.first(where: { $0.id == root }) {
                                Button("Use super space") { choose(parent) }
                            }
                            ForEach(children) { child in Button(child.name) { choose(child) } }
                        } label: {
                            Text(selected?.parent_workspace_id == nil ? "Subspaces" : selected?.name ?? "Subspaces")
                        }
                    }
                }
                if !links.isEmpty {
                    Menu("Manage Links") {
                        ForEach(links) { saved in
                            let name = spaces.first { $0.id == saved.workspace_id }?.path(in: spaces) ?? "Unavailable space"
                            let project = model.workspaces.first { $0.id == saved.id }?.title ?? String(saved.id.uuidString.prefix(8))
                            Button("Disconnect \(project) · \(name)") { pendingRemoval = saved }
                        }
                    }
                }
                Button("Refresh") { reload() }.disabled(loading)
            }
            .disabled(loading)
            if link?.active == false {
                Text("Space unavailable. Check membership or disconnect a project in Manage Links.").foregroundStyle(.secondary)
            } else if previewOnly {
                Text("Browse only. Account links require the Omnix server update.").foregroundStyle(.secondary)
            } else if let selected {
                Text("Linked to " + selected.path(in: spaces)).foregroundStyle(.secondary)
            }
            Picker("Show", selection: $section) {
                ForEach(OmnixSection.allCases, id: \.self) { Text($0.rawValue).tag($0) }
            }.pickerStyle(.segmented).labelsHidden()
            HStack {
                TextField("Filter by title", text: $query)
                if canAssign && !previewOnly { Toggle("Linked here", isOn: $linkedOnly) }
                if section == .tasks { Toggle("Assigned to me", isOn: $mine) }
            }
            if loading {
                ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
            } else if error.isEmpty && selected == nil && !spaces.isEmpty {
                Text(previewOnly ? "Choose a super space to browse." : "Choose a super space to link this project. You can then select a subspace.")
                    .foregroundStyle(.secondary).frame(maxWidth: .infinity, maxHeight: .infinity)
            } else if !error.isEmpty || matches.isEmpty {
                Text(!error.isEmpty ? error : spaces.isEmpty ? "No accessible workspaces." : "No matching \(section.rawValue.lowercased()).")
                    .foregroundStyle(.secondary).frame(maxWidth: .infinity, maxHeight: .infinity)
            } else {
                List(matches) { item in
                    HStack {
                        VStack(alignment: .leading, spacing: 4) {
                            if let url = item.destination(section) {
                                Link(item.title, destination: url)
                            }
                            Text(detail(item)).foregroundStyle(.secondary)
                        }
                        Spacer()
                        if canAssign, let link {
                            let assigned = link.contains(item.id, in: section)
                            Button(assigned ? "Unlink" : "Link here") {
                                change(project: workspace.id, previous: link.workspace_id, space: link.workspace_id,
                                       item: item.id, section: section, assigned: !assigned)
                            }
                        }
                        if let url = item.destination(section) {
                            ShareLink(item: url) { Image(systemName: "square.and.arrow.up") }
                        }
                        if section == .tasks {
                            Button("Workspace…") { start(item) }
                        }
                    }.padding(.vertical, 6)
                }
            }
            MobileReviewShare(model: model, workspace: workspace.id, kind: section.rawValue, content: matches.compactMap { item in
                guard let url = item.destination(section) else { return nil }
                return [url.absoluteString, item.title, detail(item)]
            })
        }
        .disabled(changing)
        .alert("Disconnect this project?", isPresented: Binding(get: { pendingRemoval != nil }, set: { if !$0 { pendingRemoval = nil } }),
               presenting: pendingRemoval) { saved in
            Button("Disconnect", role: .destructive) { change(project: saved.id, previous: saved.workspace_id, space: nil) }
            Button("Cancel", role: .cancel) {}
        } message: { _ in Text("This removes the project’s task and issue links across your devices. The original work stays in Omnix.") }
        .alert("Switch linked space?", isPresented: Binding(get: { pendingSpace != nil }, set: { if !$0 { pendingSpace = nil } }),
               presenting: pendingSpace) { next in
            Button("Switch") { change(project: workspace.id, previous: link?.workspace_id, space: next.id) }
            Button("Cancel", role: .cancel) {}
        } message: { _ in Text("Switching removes this project’s previous task and issue links.") }
        .onChange(of: section) { _, _ in mine = false; linkedOnly = false; query = ""; reload() }
        .task(id: refresh) { await load(refresh) }
    }

    private func start(_ item: Item) {
        guard let task = OmnixTaskLink(section.link(item.id).absoluteString) else { return }
        let panel = NSOpenPanel()
        panel.canChooseFiles = false
        panel.canChooseDirectories = true
        panel.directoryURL = workspace.folder
        panel.prompt = "Open Task Workspace"
        guard panel.runModal() == .OK, let folder = panel.url else { return }
        model.openOmnixTask(task, in: folder)
        dismiss()
    }

    private func reload() {
        items = []
        error = ""
        loading = true
        refresh = UUID()
    }

    private func choose(_ space: WorkSpaceOption) {
        if previewOnly {
            previewSpace = space.id
            query = ""
            reload()
            return
        }
        if space.id == link?.workspace_id { return }
        if let link, !link.task_ids.isEmpty || !link.issue_ids.isEmpty { pendingSpace = space }
        else { change(project: workspace.id, previous: link?.workspace_id, space: space.id) }
    }

    private func change(project: UUID, previous: UUID?, space: UUID?, item: UUID? = nil,
                        section: OmnixSection? = nil, assigned: Bool? = nil) {
        guard !changing, !loading else { return }
        changing = true
        Task {
            defer { changing = false }
            do {
                try await api.change(project: project, from: previous, to: space,
                                     item: item, section: section, assigned: assigned)
                if item == nil { query = ""; linkedOnly = false }
                reload()
            } catch {
                self.error = (error as? OmnixProjectAPI.Failure)?.message ?? "Couldn’t save the link. Refresh and try again."
            }
        }
    }

    private func load(_ generation: UUID) async {
        defer { if refresh == generation { loading = false } }
        do {
            let options: [WorkSpaceOption] = try await api.get("/workspaces")
            let records: [OmnixProjectLink]
            do {
                records = try await api.get("/omux/links")
                previewOnly = false
            } catch OmnixProjectAPI.Availability.notDeployed {
                records = []
                previewOnly = true
            }
            guard refresh == generation else { return }
            spaces = options
            links = records
            model.omnixLabels = OmnixProjectLink.labels(records, spaces: options)
            guard let selection = selected?.id else { return }
            let id = selection.uuidString.lowercased()
            let path = section == .github ? "/integrations/github/issues?workspace_id=" + id
                : "/workspaces/\(id)/\(section.rawValue.lowercased())"
            let result: [Item] = try await api.get(path)
            guard refresh == generation else { return }
            items = result.filter { $0.workspace_id == selection && $0.destination(section) != nil }
        } catch {
            if refresh == generation && !Task.isCancelled {
                self.error = "Couldn’t load Omnix work. Check your account and connection, then refresh."
            }
        }
    }
}
