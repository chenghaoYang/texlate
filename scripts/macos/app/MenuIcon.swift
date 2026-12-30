import AppKit

/// 菜单项前面的图标：网页图标对应的 SF 符号，或论文分组的圆点
enum MenuIcon {
  /// 没有对应符号的不显示图标
  static func image(_ name: String, hue: Double?) -> NSImage? {
    if let hue { return dot(hue) }
    return symbols[name].flatMap { NSImage(systemSymbolName: $0, accessibilityDescription: nil) }
  }

  /// 明度与彩度同 tokens.css 的 --hue-mark
  private static func dot(_ hue: Double) -> NSImage {
    NSImage(size: NSSize(width: 12, height: 12), flipped: false) { box in
      let dark = NSAppearance.currentDrawing().bestMatch(from: [.aqua, .darkAqua]) == .darkAqua
      color(lightness: dark ? 0.69 : 0.6, chroma: dark ? 0.15 : 0.16, hue: hue).setFill()
      NSBezierPath(ovalIn: box.insetBy(dx: 1.5, dy: 1.5)).fill()
      return true
    }
  }

  /// OKLCH 换算成屏幕颜色。公式出自 Björn Ottosson 的 Oklab 说明
  private static func color(lightness: Double, chroma: Double, hue: Double) -> NSColor {
    let angle = hue * .pi / 180
    let (a, b) = (chroma * cos(angle), chroma * sin(angle))
    let l = pow(lightness + 0.3963377774 * a + 0.2158037573 * b, 3)
    let m = pow(lightness - 0.1055613458 * a - 0.0638541728 * b, 3)
    let s = pow(lightness - 0.0894841775 * a - 1.2914855480 * b, 3)
    func encode(_ value: Double) -> CGFloat {
      let v = min(max(value, 0), 1)
      return v <= 0.0031308 ? 12.92 * v : 1.055 * pow(v, 1 / 2.4) - 0.055
    }
    return NSColor(
      srgbRed: encode(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
      green: encode(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
      blue: encode(-0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s), alpha: 1)
  }

  private static let symbols = [
    "agent": "desktopcomputer", "archive": "archivebox", "arrowDown": "arrow.down",
    "arrowLeft": "chevron.left", "arrowRight": "chevron.right", "arrowUp": "arrow.up",
    "ask": "bubble.left", "atlas": "point.3.connected.trianglepath.dotted", "bell": "bell",
    "book": "book.closed", "bookmark": "bookmark", "bookmarks": "bookmark", "bookOpen": "book",
    "bookRefs": "text.book.closed", "brain": "brain", "calendar": "calendar",
    "cancel": "stop.circle", "chartBar": "chart.bar", "chartLine": "chart.xyaxis.line",
    "charts": "list.number", "check": "checkmark", "chevronDown": "chevron.down",
    "chevronLeft": "chevron.left", "chevronRight": "chevron.right", "chevronUp": "chevron.up",
    "chip": "cpu", "circle": "circle", "clock": "clock", "close": "xmark",
    "code": "chevron.left.forwardslash.chevron.right", "columns": "rectangle.split.2x1",
    "command": "command", "compass": "safari", "contrast": "circle.lefthalf.filled",
    "copy": "doc.on.doc", "cube": "cube", "done": "checkmark.circle",
    "download": "arrow.down.circle", "edit": "pencil",
    "expand": "arrow.up.left.and.arrow.down.right", "external": "arrow.up.right.square",
    "eye": "eye", "eyeOff": "eye.slash", "file": "doc", "filter": "line.3.horizontal.decrease",
    "fire": "flame", "flask": "flask", "focus": "scope", "folder": "folder", "folderOpen": "folder",
    "folderPlus": "folder.badge.plus", "formula": "function", "frame": "viewfinder",
    "gauge": "gauge.with.dots.needle.50percent", "glasses": "eyeglasses", "globe": "globe",
    "grid": "square.grid.2x2", "heart": "heart", "help": "questionmark.circle",
    "highlight": "highlighter", "history": "clock.arrow.circlepath", "idea": "lightbulb",
    "image": "photo", "info": "info.circle", "justify": "text.justify", "keyboard": "keyboard",
    "language": "character.book.closed", "lasso": "lasso", "layout": "rectangle.3.group",
    "library": "books.vertical", "lightning": "bolt", "link": "link", "list": "list.bullet",
    "lock": "lock", "map": "map", "minus": "minus", "moon": "moon", "moreHorizontal": "ellipsis",
    "note": "note.text", "package": "shippingbox", "palette": "paintpalette",
    "paperclip": "paperclip", "path": "point.topleft.down.to.point.bottomright.curvepath",
    "pause": "pause", "pdf": "doc.richtext", "person": "person.crop.circle", "pin": "pin",
    "play": "play", "plus": "plus", "power": "power", "quote": "quote.opening",
    "retry": "arrow.clockwise", "rows": "rectangle.split.1x2", "scatter": "chart.dots.scatter",
    "search": "magnifyingglass", "settings": "gearshape", "share": "square.and.arrow.up",
    "shrink": "arrow.down.right.and.arrow.up.left", "sidebar": "sidebar.left", "slim": "sparkle",
    "sort": "arrow.up.arrow.down", "sparkle": "sparkles", "stack": "square.stack", "star": "star",
    "stop": "stop", "sun": "sun.max", "swap": "arrow.left.arrow.right",
    "sync": "arrow.up.arrow.down", "table": "tablecells", "tag": "tag", "terminal": "terminal",
    "textSize": "textformat.size", "thumbDown": "hand.thumbsdown", "thumbUp": "hand.thumbsup",
    "today": "newspaper", "translate": "character.bubble", "trash": "trash",
    "tree": "arrow.triangle.branch", "trend": "chart.line.uptrend.xyaxis",
    "tune": "slider.horizontal.3", "undo": "arrow.uturn.backward",
    "upload": "square.and.arrow.down", "verified": "checkmark.seal", "versus": "scalemass",
    "warning": "exclamationmark.triangle", "zoomIn": "plus.magnifyingglass",
    "zoomOut": "minus.magnifyingglass",
  ]
}
