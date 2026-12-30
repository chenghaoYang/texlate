import AppKit
import WebKit

protocol PageHost: AnyObject {
  func pageReceived(_ type: String, _ body: [String: Any], reply: @escaping (Any?) -> Void)
  func popUp(_ body: [String: Any], reply: @escaping (Any?) -> Void)
  func pageWillReload()
  func pageUnreachable(_ seconds: TimeInterval)
  func receive(_ files: [URL])
  var fileInbox: Inbox { get }
}

/// 网页视图。标题栏的拖动与双击由网页判断位置，再用这里记下的鼠标事件交还给系统。
final class PageView: WKWebView {
  /// 标准工具栏的高度
  private static let bar: CGFloat = 52
  private var press: NSEvent?
  /// 有文件拖进来：一共几个，其中能翻译的几个
  var onFiles: ((_ all: Int, _ usable: Int) -> Void)?

  override func mouseDown(with event: NSEvent) {
    press = event
    super.mouseDown(with: event)
  }

  /// 窗口不在前台时，标题栏一带的第一下点击照样有效，与系统窗口一致
  override func acceptsFirstMouse(for event: NSEvent?) -> Bool {
    if let event, convert(event.locationInWindow, from: nil).y < Self.bar { return true }
    return super.acceptsFirstMouse(for: event)
  }

  /// 松手之前网页只看得到“有文件”，几个、能不能翻译由这里告诉它
  override func draggingEntered(_ sender: any NSDraggingInfo) -> NSDragOperation {
    let files =
      sender.draggingPasteboard.readObjects(
        forClasses: [NSURL.self], options: [.urlReadingFileURLsOnly: true]) as? [URL] ?? []
    if !files.isEmpty { onFiles?(files.count, files.filter(Inbox.takes).count) }
    return super.draggingEntered(sender)
  }

  func drag() {
    guard let window, let press, NSEvent.pressedMouseButtons & 1 == 1 else { return }
    window.performDrag(with: press)
    // 松开的那一下被窗口拖动收走了，补给网页，免得它以为还按着
    let up = NSEvent.mouseEvent(
      with: .leftMouseUp, location: press.locationInWindow, modifierFlags: press.modifierFlags,
      timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: press.windowNumber,
      context: nil, eventNumber: press.eventNumber, clickCount: press.clickCount, pressure: 0)
    if let up { super.mouseUp(with: up) }
  }

  /// 按“系统设置 > 桌面与程序坞”里双击标题栏的选择来。填满与缩放对这个窗口是一回事
  func titleDoubleClick() {
    switch UserDefaults.standard.string(forKey: "AppleActionOnDoubleClick") {
    case "None": break
    case "Minimize": window?.miniaturize(nil)
    default: window?.zoom(nil)
    }
  }
}

/// 网页的加载、跳转、下载与对话框，以及与它互通的消息。
final class Page: NSObject, WKNavigationDelegate, WKUIDelegate, WKDownloadDelegate,
  WKScriptMessageHandlerWithReply
{
  let view: PageView
  private weak var host: PageHost?
  private var failing: Date?
  private var target: URL?

  init(host: PageHost) {
    self.host = host
    let config = WKWebViewConfiguration()
    // 按 Tab 也停在链接上，侧栏和设置的分类都是链接
    config.preferences.tabFocusesLinks = true
    config.setURLSchemeHandler(host.fileInbox, forURLScheme: Inbox.scheme)
    config.userContentController.addUserScript(
      WKUserScript(
        source: "document.documentElement.dataset.native = 'mac'",
        injectionTime: .atDocumentStart, forMainFrameOnly: true))
    view = PageView(frame: .zero, configuration: config)
    super.init()
    view.onFiles = { [weak self] all, usable in
      self?.send(["type": "dragging", "files": all, "usable": usable])
    }
    for name in ["shell", "menu", "clipboard"] {
      config.userContentController.addScriptMessageHandler(self, contentWorld: .page, name: name)
    }
    view.navigationDelegate = self
    view.uiDelegate = self
    view.allowsBackForwardNavigationGestures = true
    // 捏合交给页面处理：星图缩放、阅读器放大都在页面里
    view.allowsMagnification = false
    // 网页自己决定哪里透明，露出底下的侧栏材质
    view.setValue(false, forKey: "drawsBackground")
    view.underPageBackgroundColor = .clear
    view.isInspectable = true
  }

  func open(_ url: URL) {
    target = url
    view.load(URLRequest(url: url))
  }

  func reload() { open(view.url ?? target ?? Site.home) }

  /// 发成页面里的 texlate-mac 事件，由 web/src/shell/native.ts 接收
  func send(_ message: [String: Any]) {
    view.callAsyncJavaScript(
      "window.dispatchEvent(new CustomEvent('texlate-mac', { detail: message }))",
      arguments: ["message": message], in: nil, in: .page)
  }

  func userContentController(
    _ controller: WKUserContentController, didReceive message: WKScriptMessage,
    replyHandler: @escaping (Any?, String?) -> Void
  ) {
    let origin = message.frameInfo.securityOrigin
    guard message.frameInfo.isMainFrame, origin.host == Site.home.host,
      origin.port == Site.home.port ?? 0, let body = message.body as? [String: Any]
    else { return replyHandler(nil, "只接受 TeXlate 自己的页面") }
    switch message.name {
    case "menu": host?.popUp(body) { replyHandler($0, nil) }
    case "clipboard": replyHandler(Clipboard.write(body), nil)
    default: host?.pageReceived(body["type"] as? String ?? "", body) { replyHandler($0, nil) }
    }
  }

  // MARK: 加载与重试

  func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) { host?.pageWillReload() }

  func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) { failing = nil }

  func webView(
    _ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!,
    withError error: Error
  ) {
    let code = (error as NSError).code
    // 改去别处、转成下载都算取消，不是连不上
    guard code != NSURLErrorCancelled, code != 102 else { return }
    let since = failing ?? Date()
    failing = since
    let waited = Date().timeIntervalSince(since)
    host?.pageUnreachable(waited)
    DispatchQueue.main.asyncAfter(deadline: .now() + (waited < 10 ? 0.8 : 3)) { [weak self] in
      self?.reload()
    }
  }

  func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { reload() }

  // MARK: 跳转与下载

  func webView(
    _ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
    decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
  ) {
    guard let url = action.request.url else { return decisionHandler(.cancel) }
    if url.isFileURL {
      // 文件拖到页面上没人接的地方时，网页视图想直接打开它；改为交给翻译页
      host?.receive([url])
      decisionHandler(.cancel)
    } else if action.shouldPerformDownload || url.scheme == "blob" {
      decisionHandler(.download)
    } else if Site.owns(url), let frame = action.targetFrame {
      if frame.isMainFrame { target = url }
      decisionHandler(.allow)
    } else {
      // 别处的网页和邮件交给系统。论文里的 ftp、tel 这类地址谁也打不开，放行的话网页视图会
      // 报加载失败，被当成连不上服务，整页重来
      if ["http", "https", "mailto"].contains(url.scheme ?? "") { NSWorkspace.shared.open(url) }
      decisionHandler(.cancel)
    }
  }

  func webView(
    _ webView: WKWebView, decidePolicyFor response: WKNavigationResponse,
    decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void
  ) {
    let disposition =
      (response.response as? HTTPURLResponse)?.value(forHTTPHeaderField: "Content-Disposition")
      ?? ""
    decisionHandler(
      disposition.hasPrefix("attachment") || !response.canShowMIMEType ? .download : .allow)
  }

  func webView(
    _ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload
  ) { download.delegate = self }

  func webView(
    _ webView: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload
  ) { download.delegate = self }

  func download(
    _ download: WKDownload, decideDestinationUsing response: URLResponse, suggestedFilename: String,
    completionHandler: @escaping (URL?) -> Void
  ) {
    let save = NSSavePanel()
    save.nameFieldStringValue = suggestedFilename
    present(save) { completionHandler($0 == .OK ? save.url : nil) }
  }

  // MARK: 网页要求的对话框

  func webView(
    _ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters,
    initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping ([URL]?) -> Void
  ) {
    let open = NSOpenPanel()
    open.allowsMultipleSelection = parameters.allowsMultipleSelection
    open.canChooseDirectories = parameters.allowsDirectories
    present(open) { completionHandler($0 == .OK ? open.urls : nil) }
  }

  func webView(
    _ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String,
    initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void
  ) {
    let alert = NSAlert()
    alert.messageText = message
    alert.addButton(withTitle: say("继续", "Continue"))
    alert.addButton(withTitle: say("取消", "Cancel"))
    guard let window = view.window else {
      return completionHandler(alert.runModal() == .alertFirstButtonReturn)
    }
    alert.beginSheetModal(for: window) { completionHandler($0 == .alertFirstButtonReturn) }
  }

  private func present(_ panel: NSSavePanel, _ done: @escaping (NSApplication.ModalResponse) -> Void)
  {
    if let window = view.window {
      panel.beginSheetModal(for: window, completionHandler: done)
    } else {
      done(panel.runModal())
    }
  }
}
