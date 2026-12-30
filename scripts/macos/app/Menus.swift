import AppKit
import WebKit

/// 菜单栏与右键菜单。系统规定的部分写在这里，其余来自网页的命令表，跟着当前页面变。
/// 点了网页的命令，只把编号发回去，由网页执行。
final class Menus: NSObject, NSMenuItemValidation {
  private let page: Page
  private var sections: [String: Section] = [:]
  private var undo = NSMenuItem()
  private var redo = NSMenuItem()
  private var history: [String: [String: Any]] = [:]
  private var latest: [String: Any] = [:]

  /// 光标在网页的输入框里：撤销归输入框，否则归应用
  var typing = false
  /// 菜单栏里此刻不能用的命令
  private static let unavailable = -1

  init(page: Page) {
    self.page = page
  }

  /// 菜单里归网页的一段，内容随命令表更新，前后与固定项目用分隔线隔开
  private final class Section {
    let menu: NSMenu
    private let divided: Bool
    private let start = NSMenuItem.separator()
    private let end = NSMenuItem.separator()

    /// divided 为假时与前后的固定项目挨着，不画分隔线
    init(_ menu: NSMenu, divided: Bool = true) {
      self.menu = menu
      self.divided = divided
      menu.addItem(start)
      menu.addItem(end)
    }

    func fill(_ items: [NSMenuItem]) {
      let first = menu.index(of: start) + 1
      while menu.item(at: first) !== end { menu.removeItem(at: first) }
      for (offset, item) in items.enumerated() { menu.insertItem(item, at: first + offset) }
      let before = first > 1
      // 系统会在有的菜单末尾自己加项目，并带上它自己的分隔线
      let next = menu.index(of: end) + 1
      let after = next < menu.numberOfItems && menu.item(at: next)?.isSeparatorItem == false
      start.isHidden = !divided || items.isEmpty || !before
      end.isHidden = !divided || !after || (items.isEmpty && !before)
    }
  }

  /// 菜单栏。不带 ⌘ 和 ⌃ 的按键只归网页：网页没有接，是因为光标在输入框里、有对话框开着，
  /// 或者关掉了单字母快捷键，系统再来问菜单时不能又执行一遍。菜单里照样写着这些键，供人查看
  private final class Bar: NSMenu {
    override func performKeyEquivalent(with event: NSEvent) -> Bool {
      let held = event.modifierFlags
      // 方向键和功能键自己就带着 fn 标记
      let globe = held.contains(.function) && event.specialKey == nil
      guard globe || !held.isDisjoint(with: [.command, .control]) else { return false }
      return super.performKeyEquivalent(with: event)
    }
  }

  func install() {
    let bar = Bar()
    func menu(_ title: String, _ build: (NSMenu) -> Void) {
      let item = bar.addItem(withTitle: title, action: nil, keyEquivalent: "")
      let menu = NSMenu(title: title)
      item.submenu = menu
      build(menu)
    }
    menu("TeXlate") { menu in
      add(menu, say("关于 TeXlate", "About TeXlate"), #selector(NSApplication.orderFrontStandardAboutPanel(_:)))
      sections["app"] = Section(menu)
      let services = add(menu, say("服务", "Services"), nil)
      services.submenu = NSMenu()
      NSApp.servicesMenu = services.submenu
      menu.addItem(.separator())
      add(menu, say("隐藏 TeXlate", "Hide TeXlate"), #selector(NSApplication.hide(_:)), "⌘H")
      add(menu, say("隐藏其他", "Hide Others"), #selector(NSApplication.hideOtherApplications(_:)), "⌥⌘H")
      add(menu, say("全部显示", "Show All"), #selector(NSApplication.unhideAllApplications(_:)))
      menu.addItem(.separator())
      add(menu, say("退出 TeXlate", "Quit TeXlate"), #selector(NSApplication.terminate(_:)), "⌘Q")
    }
    menu(say("文件", "File")) { menu in
      sections["new"] = Section(menu, divided: false)
      add(menu, say("打开文件…", "Open File…"), #selector(openFile), "⌘O", self, "arrow.up.forward")
      sections["file"] = Section(menu)
      add(menu, say("在浏览器中打开", "Open in Browser"), #selector(openInBrowser), "⌥⌘O", self, "safari")
      menu.addItem(.separator())
      add(menu, say("关闭窗口", "Close Window"), #selector(NSWindow.performClose(_:)), "⌘W")
    }
    menu(say("编辑", "Edit")) { menu in
      undo = add(menu, say("撤销", "Undo"), #selector(undoStep), "⌘Z", self, "arrow.uturn.backward")
      redo = add(menu, say("重做", "Redo"), #selector(redoStep), "⇧⌘Z", self, "arrow.uturn.forward")
      menu.addItem(.separator())
      add(menu, say("剪切", "Cut"), #selector(NSText.cut(_:)), "⌘X")
      add(menu, say("拷贝", "Copy"), #selector(NSText.copy(_:)), "⌘C")
      add(menu, say("粘贴", "Paste"), #selector(NSText.paste(_:)), "⌘V")
      add(menu, say("粘贴并匹配样式", "Paste and Match Style"), #selector(NSTextView.pasteAsPlainText(_:)), "⌥⇧⌘V")
      add(menu, say("全选", "Select All"), #selector(NSText.selectAll(_:)), "⌘A")
      sections["edit"] = Section(menu)
    }
    menu(say("显示", "View")) { menu in
      sections["view"] = Section(menu)
      add(menu, say("重新载入", "Reload"), #selector(reload), "⌘R", self, "arrow.clockwise")
      menu.addItem(.separator())
      add(menu, say("进入全屏幕", "Enter Full Screen"), #selector(NSWindow.toggleFullScreen(_:)), "⌃⌘F")
    }
    menu(say("前往", "Go")) { sections["go"] = Section($0) }
    menu(say("论文", "Paper")) { sections["paper"] = Section($0) }
    menu(say("窗口", "Window")) { menu in
      add(menu, say("最小化", "Minimize"), #selector(NSWindow.performMiniaturize(_:)), "⌘M")
      add(menu, say("缩放", "Zoom"), #selector(NSWindow.performZoom(_:)))
      menu.addItem(.separator())
      add(menu, say("前置全部窗口", "Bring All to Front"), #selector(NSApplication.arrangeInFront(_:)))
      NSApp.windowsMenu = menu
    }
    menu(say("帮助", "Help")) { menu in
      sections["help"] = Section(menu)
      NSApp.helpMenu = menu
    }
    NSApp.mainMenu = bar
    refill()
  }

  /// symbol 只给系统不认识的动作写：macOS 26 起，标准的动作由系统配图标
  @discardableResult
  private func add(
    _ menu: NSMenu, _ title: String, _ action: Selector?, _ keys: String = "",
    _ target: AnyObject? = nil, _ symbol: String? = nil
  ) -> NSMenuItem {
    let (key, flags) = Self.shortcut(keys)
    let item = menu.addItem(withTitle: title, action: action, keyEquivalent: key)
    item.keyEquivalentModifierMask = flags
    item.target = target
    if #available(macOS 26, *), let symbol {
      item.image = NSImage(systemSymbolName: symbol, accessibilityDescription: nil)
    }
    return item
  }

  // MARK: 网页的命令

  /// body 是 { language, chosen, menus: [{ place, title?, items: [命令] }] }，见 web/src/shell/menubar.ts
  func update(_ body: [String: Any]) {
    latest = body
    let changed = Saved.speak(
      body["language"] as? String ?? "zh", chosen: body["chosen"] as? Bool ?? false)
    if changed { install() } else { refill() }
  }

  private func refill() {
    var filled: [String: [NSMenuItem]] = [:]
    history = [:]
    for part in latest["menus"] as? [[String: Any]] ?? [] {
      guard let place = part["place"] as? String else { continue }
      var entries = part["items"] as? [[String: Any]] ?? []
      // 撤销与重做放在系统规定的位置，不重复列出
      for id in ["undo", "redo"] {
        guard let at = entries.firstIndex(where: { $0["id"] as? String == id }) else { continue }
        history[id] = entries.remove(at: at)
      }
      if entries.isEmpty { continue }
      let title = (part["title"] as? String).map { NSMenuItem.sectionHeader(title: Self.short($0)) }
      let items = [title].compactMap { $0 } + commands(entries)
      let rest = filled[place] ?? []
      // 后登记的先送来。新建一类全应用都有的在前，挨着放
      if place == "new" {
        filled[place] = items + rest
      } else {
        filled[place] = rest.isEmpty ? items : rest + [.separator()] + items
      }
    }
    if filled["paper"] == nil {
      let none = NSMenuItem(title: say("没有选中论文", "No Paper Selected"), action: nil, keyEquivalent: "")
      filled["paper"] = [none]
    }
    for (place, section) in sections { section.fill(filled[place] ?? []) }
  }

  /// 一段命令，中间照网页写的加分隔线
  private func commands(_ entries: [[String: Any]]) -> [NSMenuItem] {
    entries.enumerated().flatMap { index, entry in
      let divided = index > 0 && entry["divided"] as? Bool ?? false
      return (divided ? [.separator()] : []) + [command(entry)]
    }
  }

  /// 论文题目可以很长，照写会把整个菜单撑宽
  private static func short(_ title: String) -> String {
    let font = [NSAttributedString.Key.font: NSFont.menuFont(ofSize: NSFont.smallSystemFontSize)]
    func fits(_ text: String) -> Bool { text.size(withAttributes: font).width <= 260 }
    if fits(title) { return title }
    var kept = title
    while !kept.isEmpty, !fits(kept + "…") { kept.removeLast() }
    return kept.trimmingCharacters(in: .whitespaces) + "…"
  }

  private func command(_ entry: [String: Any]) -> NSMenuItem {
    let item = Self.item(entry)
    item.tag = entry["disabled"] as? Bool ?? false ? Self.unavailable : 0
    if let inner = entry["items"] as? [[String: Any]] {
      let menu = NSMenu(title: item.title)
      commands(inner).forEach(menu.addItem)
      item.submenu = menu
    } else {
      item.action = #selector(run(_:))
      item.target = self
      item.representedObject = entry["id"]
    }
    return item
  }

  @objc private func run(_ item: NSMenuItem) { perform(item.representedObject as? String ?? "") }

  private func perform(_ id: String) {
    if NSApp.keyWindow == nil { NSApp.windows.first { $0 is ReaderWindow }?.makeKeyAndOrderFront(nil) }
    page.send(["type": "command", "id": id])
  }

  /// 程序坞图标的菜单：新翻译与各页入口
  func dock() -> NSMenu {
    let menu = NSMenu()
    for place in ["new", "go"] {
      for item in sections[place]?.menu.items ?? [] {
        guard let id = item.representedObject as? String, id == "translate" || id.hasPrefix("go-"),
          let copy = item.copy() as? NSMenuItem
        else { continue }
        menu.addItem(copy)
      }
    }
    return menu
  }

  // MARK: 固定项目

  /// 光标在输入框里时撤销刚打的字，否则撤销刚才对论文做的事
  @objc private func undoStep() {
    if typing { page.view.undoManager?.undo() } else { perform("undo") }
  }

  @objc private func redoStep() {
    if typing { page.view.undoManager?.redo() } else { perform("redo") }
  }

  func validateMenuItem(_ item: NSMenuItem) -> Bool {
    let isUndo = item === undo
    guard isUndo || item === redo else { return item.tag != Self.unavailable }
    if typing {
      let manager = page.view.undoManager
      item.title = (isUndo ? manager?.undoMenuItemTitle : manager?.redoMenuItemTitle) ?? ""
      if item.title.isEmpty { item.title = isUndo ? say("撤销", "Undo") : say("重做", "Redo") }
      return (isUndo ? manager?.canUndo : manager?.canRedo) ?? false
    }
    let entry = history[isUndo ? "undo" : "redo"]
    item.title = entry?["label"] as? String ?? (isUndo ? say("撤销", "Undo") : say("重做", "Redo"))
    return entry.map { !($0["disabled"] as? Bool ?? false) } ?? false
  }

  @objc private func reload() { page.reload() }

  @objc private func openInBrowser() { NSWorkspace.shared.open(page.view.url ?? Site.home) }

  @objc private func openFile() {
    let panel = NSOpenPanel()
    panel.allowsMultipleSelection = true
    panel.allowedContentTypes = Inbox.types
    panel.message = say("选择要翻译的论文", "Choose papers to translate")
    panel.prompt = say("翻译", "Translate")
    let done = { (answer: NSApplication.ModalResponse) in
      if answer == .OK { (NSApp.delegate as? Reader)?.receive(panel.urls) }
    }
    if let window = page.view.window, window.isVisible {
      panel.beginSheetModal(for: window, completionHandler: done)
    } else {
      done(panel.runModal())
    }
  }

  // MARK: 右键菜单

  /// body 是 { x, y, items }，items 里 null 为分隔线、带 group 的为一组，见 web/src/ui/menu.tsx
  func popUp(_ body: [String: Any], in view: NSView, reply: @escaping (Any?) -> Void) {
    let menu = NSMenu()
    menu.autoenablesItems = false
    let picker = Picker()
    func append(_ entry: [String: Any]) {
      let item = Self.item(entry)
      item.isEnabled = !(entry["disabled"] as? Bool ?? false)
      item.tag = entry["id"] as? Int ?? -1
      item.target = picker
      item.action = #selector(Picker.pick(_:))
      menu.addItem(item)
    }
    for entry in body["items"] as? [Any] ?? [] {
      guard let entry = entry as? [String: Any] else {
        menu.addItem(.separator())
        continue
      }
      if let group = entry["group"] as? String {
        menu.addItem(.sectionHeader(title: group))
        (entry["items"] as? [[String: Any]] ?? []).forEach(append)
      } else {
        append(entry)
      }
    }
    let point = NSPoint(x: body["x"] as? Double ?? 0, y: body["y"] as? Double ?? 0)
    // 菜单会一直占着主线程直到关闭，等这次消息处理完再弹
    DispatchQueue.main.async {
      menu.popUp(positioning: nil, at: point, in: view)
      // 选中的动作在菜单关闭之后才送到
      DispatchQueue.main.async { reply(picker.picked.map { $0 as Any } ?? NSNull()) }
    }
  }

  private final class Picker: NSObject {
    var picked: Int?
    @objc func pick(_ item: NSMenuItem) { picked = item.tag }
  }

  // MARK: 换算

  private static func item(_ entry: [String: Any]) -> NSMenuItem {
    let (key, flags) = shortcut(entry["keys"] as? String ?? "")
    let item = NSMenuItem(title: entry["label"] as? String ?? "", action: nil, keyEquivalent: key)
    item.keyEquivalentModifierMask = flags
    item.state = entry["checked"] as? Bool ?? false ? .on : .off
    item.image = MenuIcon.image(entry["icon"] as? String ?? "", hue: entry["hue"] as? Double)
    return item
  }

  /// 把网页的写法（⇧⌘Z、E、␣）换成菜单的快捷键
  static func shortcut(_ keys: String) -> (String, NSEvent.ModifierFlags) {
    let marks: [Character: NSEvent.ModifierFlags] = [
      "⌃": .control, "⌥": .option, "⇧": .shift, "⌘": .command,
    ]
    let named: [String: Int] = [
      "↩": 13, "⌫": 8, "⎋": 27, "␣": 32, "↑": NSUpArrowFunctionKey, "↓": NSDownArrowFunctionKey,
      "←": NSLeftArrowFunctionKey, "→": NSRightArrowFunctionKey,
    ]
    var flags: NSEvent.ModifierFlags = []
    var rest = keys[...]
    while rest.count > 1, let first = rest.first, let flag = marks[first] {
      flags.insert(flag)
      rest = rest.dropFirst()
    }
    let key = named[String(rest)].flatMap(UnicodeScalar.init).map { String($0) }
    return (key ?? (rest.count == 1 ? rest.lowercased() : ""), flags)
  }
}
