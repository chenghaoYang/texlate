import AppKit

/// 网页的地址。正式版与开发版的差别只在 Info.plist 里。
enum Site {
  static let home = URL(string: Bundle.main.object(forInfoDictionaryKey: "TeXlateHome") as! String)!

  static func owns(_ url: URL) -> Bool { url.host == home.host && url.port == home.port }
}

/// 跟随系统语言；页面里另选了语言时以页面为准
func say(_ zh: String, _ en: String) -> String { Saved.chinese ? zh : en }

/// 下次启动要用的状态：上次的页面、外观与侧栏
final class Saved {
  private let store = UserDefaults.standard

  static var chinese: Bool {
    let chosen = UserDefaults.standard.string(forKey: "language")
    return (chosen ?? Locale.preferredLanguages.first ?? "zh").hasPrefix("zh")
  }

  /// 页面换了界面语言；答复是否与原来不同。chosen 表示用户指定了语言，不再跟随系统：
  /// 这时系统自己加的菜单项和文件面板也要换，它们按 AppleLanguages 取语言，下次启动生效
  static func speak(_ language: String, chosen: Bool) -> Bool {
    let store = UserDefaults.standard
    if chosen {
      store.set([language == "zh" ? "zh-Hans" : language], forKey: "AppleLanguages")
    } else {
      store.removeObject(forKey: "AppleLanguages")
    }
    guard language != store.string(forKey: "language") else { return false }
    store.set(language, forKey: "language")
    return true
  }

  /// 第一次启动进今日
  var page: URL {
    URL(string: store.string(forKey: "page") ?? "#/discover", relativeTo: Site.home)!.absoluteURL
  }

  func remember(_ url: URL) {
    guard Site.owns(url), let fragment = url.fragment(percentEncoded: true) else { return }
    // 带着问题的地址会再问一次，带着编号的地址会再开始一次翻译，今日里带着日期与故事的地址
    // 隔天就是旧的一期：都只记到所在的页
    let plain = ["/ask?": "/ask", "/arxiv/": "/", "/discover?": "/discover"]
    let page = plain.first { fragment.hasPrefix($0.key) }?.value ?? fragment
    store.set("#" + page, forKey: "page")
  }

  /// auto、light 或 dark
  var scheme: String {
    get { store.string(forKey: "scheme") ?? "auto" }
    set { store.set(newValue, forKey: "scheme") }
  }

  var appearance: NSAppearance? {
    switch scheme {
    case "light": NSAppearance(named: .aqua)
    case "dark": NSAppearance(named: .darkAqua)
    default: nil
    }
  }

  /// 页面底色，写成 #rrggbb。跟随系统时明暗可能在两次启动之间变了，分开记
  var paper: String {
    get { store.string(forKey: paperKey) ?? (dark ? "#1c1c1e" : "#ffffff") }
    set { store.set(newValue, forKey: paperKey) }
  }

  var paperColor: NSColor {
    let hex = paper.dropFirst()
    let full = hex.count == 3 ? hex.map { "\($0)\($0)" }.joined() : String(hex)
    guard let value = Int(full, radix: 16) else { return .textBackgroundColor }
    func part(_ shift: Int) -> CGFloat { CGFloat((value >> shift) & 0xff) / 255 }
    return NSColor(srgbRed: part(16), green: part(8), blue: part(0), alpha: 1)
  }

  private var dark: Bool {
    (appearance ?? NSApp.effectiveAppearance).bestMatch(from: [.aqua, .darkAqua]) == .darkAqua
  }
  private var paperKey: String { dark ? "paper-dark" : "paper-light" }

  /// 侧栏占用的宽度，收起时为 0
  var sidebar: Double {
    get { store.object(forKey: "sidebar") as? Double ?? 240 }
    set { store.set(newValue, forKey: "sidebar") }
  }
}
