import AppKit
import UserNotifications

/// 系统通知与程序坞角标。权限只在第一次真要发通知时请求。
final class Notices: NSObject, UNUserNotificationCenterDelegate {
  private let center = UNUserNotificationCenter.current()
  /// 点了通知，参数是要去的页面
  var onOpen: ((String) -> Void)?

  override init() {
    super.init()
    center.delegate = self
  }

  func badge(_ count: Int) {
    NSApp.dockTile.badgeLabel = count > 0 ? "\(count)" : nil
  }

  /// 答复是否已经交给系统；应用在前台时不发，由页面自己提示
  func post(_ body: [String: Any], reply: @escaping (Any?) -> Void) {
    guard !NSApp.isActive || !NSApp.windows.contains(where: \.isVisible) else {
      return reply(false)
    }
    center.requestAuthorization(options: [.alert, .sound]) { [center] granted, _ in
      guard granted else { return DispatchQueue.main.async { reply(false) } }
      let content = UNMutableNotificationContent()
      content.title = body["title"] as? String ?? ""
      content.body = body["body"] as? String ?? ""
      content.sound = .default
      content.userInfo = ["href": body["href"] as? String ?? ""]
      let request = UNNotificationRequest(
        identifier: body["id"] as? String ?? UUID().uuidString, content: content, trigger: nil)
      center.add(request) { error in DispatchQueue.main.async { reply(error == nil) } }
    }
  }

  /// 答复与网页通知权限同名的三种状态
  func permission(ask: Bool, reply: @escaping (Any?) -> Void) {
    let answer = { (state: String) in DispatchQueue.main.async { reply(state) } }
    center.getNotificationSettings { [center] settings in
      switch settings.authorizationStatus {
      case .notDetermined where ask:
        center.requestAuthorization(options: [.alert, .sound]) { granted, _ in
          answer(granted ? "granted" : "denied")
        }
      case .notDetermined: answer("default")
      case .denied: answer("denied")
      default: answer("granted")
      }
    }
  }

  func openSettings() {
    let id = Bundle.main.bundleIdentifier ?? ""
    NSWorkspace.shared.open(
      URL(string: "x-apple.systempreferences:com.apple.Notifications-Settings.extension?id=\(id)")!)
  }

  func userNotificationCenter(
    _ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse,
    withCompletionHandler done: @escaping () -> Void
  ) {
    let href = response.notification.request.content.userInfo["href"] as? String ?? ""
    DispatchQueue.main.async { self.onOpen?(href.isEmpty ? "#/tasks" : href) }
    done()
  }
}
