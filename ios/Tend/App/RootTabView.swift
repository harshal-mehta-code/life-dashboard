import SwiftUI

struct RootTabView: View {
    @Environment(TabRouter.self) private var router
    @Environment(AppStore.self) private var store

    @State private var showLoadFailureAlert = false

    var body: some View {
        @Bindable var router = router
        TabView(selection: $router.selection) {
            NavigationStack { TodayView() }
                .tabItem { Label("Today", systemImage: "sun.max.fill") }
                .tag(AppTab.today)

            NavigationStack { PeopleView() }
                .tabItem { Label("People", systemImage: "person.2.fill") }
                .tag(AppTab.people)

            NavigationStack { ChoresView() }
                .tabItem { Label("Chores", systemImage: "arrow.triangle.2.circlepath") }
                .tag(AppTab.chores)

            NavigationStack { TasksView() }
                .tabItem { Label("Tasks", systemImage: "checklist") }
                .tag(AppTab.tasks)

            NavigationStack { GroceriesView() }
                .tabItem { Label("Groceries", systemImage: "basket.fill") }
                .tag(AppTab.groceries)
        }
        // Surfaces AppStore's load-failure invariant: if the saved data existed but failed to
        // decode, we never silently discard it. The user must explicitly choose to start fresh;
        // until then the store stays empty in-memory and persist() is suppressed.
        .onChange(of: store.loadFailure) { _, newValue in
            if newValue != nil { showLoadFailureAlert = true }
        }
        .onAppear {
            if store.loadFailure != nil { showLoadFailureAlert = true }
        }
        .alert("Couldn't load your data", isPresented: $showLoadFailureAlert) {
            Button("Start Fresh", role: .destructive) {
                store.acknowledgeLoadFailureAndStartFresh()
            }
            Button("Not Now", role: .cancel) {}
        } message: {
            Text(store.loadFailure ?? "")
        }
    }
}
