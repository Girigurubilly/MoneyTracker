import SwiftUI

@main
struct MyMoneyTrackerApp: App {
    var body: some Scene {
        WindowGroup {
            RootView()
        }
    }
}

struct RootView: View {
    var body: some View {
        WebShell(url: AppSite.home)
            .ignoresSafeArea()
            .background(Color(red: 0.965, green: 0.945, blue: 0.906))
    }
}
