import AppKit
import WebKit

/// 应用本身：启动、重新打开、接收文件，并把窗口、网页、菜单和通知接到一起。
final class Reader: NSObject, NSApplicationDelegate, PageHost {
  private let saved = Saved()
  private lazy var window = ReaderWindow(saved: saved)
  private lazy var page = Page(host: self)
  private lazy var menus = Menus(page: page)
  private let notices = Notices()
  private let inbox = Inbox()

  /// 页面还没准备好时先记着，准备好再发
  private var ready = false
  private var waiting: [[String: Any]] = []
  private var urlWatch: NSKeyValueObservation?
  private var titleWatch: NSKeyValueObservation?

  func applicationDidFinishLaunching(_ notification: Notification) {
    menus.install()
    notices.onOpen = { [weak self] href in self?.go(href) }
    window.show(page.view)
    window.onFullScreen = { [weak self] on in
      self?.send(["type": "fullscreen", "on": on])
    }
    // 地址变化包括页面内的跳转，下次启动从这里继续
    urlWatch = page.view.observe(\.url) { [weak self] view, _ in
      if let url = view.url { self?.saved.remember(url) }
    }
    titleWatch = page.view.observe(\.title) { [weak self] view, _ in
      if let title = view.title, !title.isEmpty { self?.window.title = title }
    }
    page.open(saved.page)
  }

  // MARK: 窗口的来去

  /// 关掉窗口后应用继续运行，翻译完成仍能通知；点程序坞图标窗口就回来
  func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { false }

  func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows: Bool) -> Bool {
    if !hasVisibleWindows { window.makeKeyAndOrderFront(nil) }
    return true
  }

  func applicationSupportsSecureRestorableState(_ app: NSApplication) -> Bool { true }

  func applicationDockMenu(_ sender: NSApplication) -> NSMenu? { menus.dock() }

  /// 从访达拖到程序坞图标上，或用“打开方式”打开
  func application(_ application: NSApplication, open urls: [URL]) {
    receive(urls.filter(\.isFileURL))
  }

  // MARK: 网页发来的消息

  func pageReceived(_ type: String, _ body: [String: Any], reply: @escaping (Any?) -> Void) {
    switch type {
    case "ready":
      ready = true
      window.reveal()
      if window.styleMask.contains(.fullScreen) { send(["type": "fullscreen", "on": true]) }
      waiting.forEach(page.send)
      waiting.removeAll()
    case "drag": page.view.drag()
    case "titleDoubleClick": page.view.titleDoubleClick()
    case "look":
      saved.scheme = body["scheme"] as? String ?? "auto"
      if let paper = body["paper"] as? String { saved.paper = paper }
      window.dress()
    case "sidebar":
      saved.sidebar = body["width"] as? Double ?? 0
      window.showSidebar(saved.sidebar > 0)
    case "menus": menus.update(body)
    case "typing": menus.typing = body["on"] as? Bool ?? false
    case "badge": notices.badge(body["count"] as? Int ?? 0)
    case "notify": return notices.post(body, reply: reply)
    case "permission": return notices.permission(ask: body["ask"] as? Bool ?? false, reply: reply)
    case "notificationSettings": notices.openSettings()
    case "reveal": return reply(reveal(body["path"] as? String ?? ""))
    case "version":
      return reply(Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString"))
    default: NSLog("网页发来了不认识的消息：%@", type)
    }
    reply(nil)
  }

  /// 在访达里选中它；那里没有东西就答 false
  private func reveal(_ path: String) -> Bool {
    guard FileManager.default.fileExists(atPath: path) else { return false }
    NSWorkspace.shared.activateFileViewerSelecting([URL(fileURLWithPath: path)])
    return true
  }

  /// 整页重新加载时，页面盖回启动时的底色，免得闪出系统材质
  func pageWillReload() {
    ready = false
    window.cover()
  }

  func pageUnreachable(_ seconds: TimeInterval) { window.explain(waited: seconds) }

  func popUp(_ body: [String: Any], reply: @escaping (Any?) -> Void) {
    menus.popUp(body, in: page.view, reply: reply)
  }

  // MARK: 发给网页

  func send(_ message: [String: Any]) {
    if ready { page.send(message) } else { waiting.append(message) }
  }

  func go(_ href: String) {
    NSApp.activate(ignoringOtherApps: true)
    window.makeKeyAndOrderFront(nil)
    send(["type": "go", "href": href])
  }

  func receive(_ files: [URL]) {
    guard !files.isEmpty else { return }
    window.makeKeyAndOrderFront(nil)
    send(["type": "files", "files": files.map(inbox.admit)])
  }

  var fileInbox: Inbox { inbox }
}
