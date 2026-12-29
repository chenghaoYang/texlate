import AppKit

/// 主窗口。标题栏透明，网页铺满整个窗口；网页的侧栏是透明的，底下垫着系统侧栏材质。
/// 从下到上：侧栏材质、启动时的底色、网页、连不上服务时的说明。
final class ReaderWindow: NSWindow, NSWindowDelegate {
  /// 侧栏最宽 320，材质固定留宽一些，拖动侧栏时不必跟着改
  private static let backing: CGFloat = 340

  private let saved: Saved
  private let material = NSVisualEffectView()
  private let paper = NSBox()
  private let notice = Notice()
  private var revealed = false
  var onFullScreen: ((Bool) -> Void)?

  init(saved: Saved) {
    self.saved = saved
    super.init(
      contentRect: NSRect(x: 0, y: 0, width: 1440, height: 920),
      styleMask: [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView],
      backing: .buffered, defer: false)
    title = "TeXlate"
    titleVisibility = .hidden
    titlebarAppearsTransparent = true
    titlebarSeparatorStyle = .none
    // 空的标准工具栏把红绿灯放到系统规定的位置：左 19、上 19
    toolbar = NSToolbar(identifier: "main")
    toolbarStyle = .unified
    tabbingMode = .disallowed
    collectionBehavior = [.fullScreenPrimary]
    isReleasedWhenClosed = false
    minSize = NSSize(width: 720, height: 480)
    delegate = self
    if let screen = NSScreen.main?.visibleFrame.insetBy(dx: 20, dy: 20) {
      setContentSize(NSSize(width: min(screen.width, 1560), height: min(screen.height, 1000)))
    }
    center()
    setFrameAutosaveName("TeXlate Reader")
  }

  func show(_ page: NSView) {
    let root = NSView(frame: contentLayoutRect)
    material.material = .sidebar
    material.blendingMode = .behindWindow
    material.state = .followsWindowActiveState
    paper.boxType = .custom
    paper.borderWidth = 0
    for view in [material, paper, page, notice] {
      view.translatesAutoresizingMaskIntoConstraints = false
      root.addSubview(view)
    }
    for view in [material, paper, page] {
      view.topAnchor.constraint(equalTo: root.topAnchor).isActive = true
      view.bottomAnchor.constraint(equalTo: root.bottomAnchor).isActive = true
    }
    NSLayoutConstraint.activate([
      material.leadingAnchor.constraint(equalTo: root.leadingAnchor),
      material.widthAnchor.constraint(equalToConstant: Self.backing),
      paper.leadingAnchor.constraint(equalTo: root.leadingAnchor, constant: saved.sidebar),
      paper.trailingAnchor.constraint(equalTo: root.trailingAnchor),
      page.leadingAnchor.constraint(equalTo: root.leadingAnchor),
      page.trailingAnchor.constraint(equalTo: root.trailingAnchor),
      notice.centerXAnchor.constraint(equalTo: paper.centerXAnchor),
      notice.centerYAnchor.constraint(equalTo: root.centerYAnchor),
    ])
    contentView = root
    notice.isHidden = true
    material.isHidden = saved.sidebar == 0
    dress()
    makeKeyAndOrderFront(nil)
    makeFirstResponder(page)
  }

  /// 按记住的外观上色
  func dress() {
    appearance = saved.appearance
    backgroundColor = saved.paperColor
    paper.fillColor = saved.paperColor
  }

  func showSidebar(_ shown: Bool) { material.isHidden = !shown }

  /// 页面画好了，撤掉底色
  func reveal() {
    revealed = true
    notice.isHidden = true
    paper.isHidden = true
  }

  func cover() {
    revealed = false
    paper.isHidden = false
  }

  /// 连不上服务。页面已经在用时由页面自己提示，这里只管启动阶段
  func explain(waited: TimeInterval) {
    guard !revealed else { return }
    notice.isHidden = false
    notice.offerLog(waited > 8)
  }

  // MARK: 全屏

  /// 全屏时系统把工具栏单独留成一条，空工具栏会变成一道黑边，所以进出时收起与恢复
  func windowWillEnterFullScreen(_ notification: Notification) {
    toolbar?.isVisible = false
    onFullScreen?(true)
  }

  func windowWillExitFullScreen(_ notification: Notification) { onFullScreen?(false) }

  func windowDidExitFullScreen(_ notification: Notification) { toolbar?.isVisible = true }

  func windowDidFailToEnterFullScreen(_ window: NSWindow) {
    toolbar?.isVisible = true
    onFullScreen?(false)
  }
}

/// 启动时连不上本机服务的说明：一直在自动重试，不需要用户做什么
final class Notice: NSStackView {
  private let log = NSButton()
  private static let file = FileManager.default.homeDirectoryForCurrentUser
    .appending(path: "Library/Logs/TeXlate/web.log")

  init() {
    super.init(frame: .zero)
    orientation = .vertical
    spacing = 8
    let spinner = NSProgressIndicator()
    spinner.style = .spinning
    spinner.controlSize = .small
    spinner.startAnimation(nil)
    let title = NSTextField(labelWithString: say("正在等待 TeXlate 服务", "Waiting for the TeXlate service"))
    title.font = .systemFont(ofSize: 15, weight: .semibold)
    let detail = NSTextField(
      labelWithString: say("服务启动后会自动连上。", "It will connect as soon as the service starts."))
    detail.font = .systemFont(ofSize: 13)
    detail.textColor = .secondaryLabelColor
    log.title = say("查看服务日志", "Show Service Log")
    log.bezelStyle = .push
    log.target = self
    log.action = #selector(openLog)
    log.isHidden = true
    for view in [spinner, title, detail, log] { addArrangedSubview(view) }
    setCustomSpacing(16, after: spinner)
    setCustomSpacing(18, after: detail)
  }

  required init?(coder: NSCoder) { fatalError("不从界面文件加载") }

  func offerLog(_ on: Bool) {
    log.isHidden = !on || !FileManager.default.fileExists(atPath: Self.file.path)
  }

  @objc private func openLog() { NSWorkspace.shared.open(Self.file) }
}
