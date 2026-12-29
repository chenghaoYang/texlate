import AppKit

/// 代网页写剪贴板。从系统菜单里选了“复制”之后，网页已经不算在用户手势里，自己写会被拒绝。
enum Clipboard {
  /// 整张图按两倍精度也只有几 MB，超过这个大小多半是出了错
  private static let limit = 32 << 20
  private static let pngMark = Data([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A])

  /// 真机检查时换成私有的剪贴板，免得盖掉用户刚复制的内容
  static var board = NSPasteboard.general

  /// body 是 { text } 或 { png }，png 为 base64。答复是否写入；不合要求时原来的内容不动
  static func write(_ body: [String: Any]) -> Bool {
    let item = NSPasteboardItem()
    if let text = body["text"] as? String, text.utf8.count <= limit {
      item.setString(text, forType: .string)
    } else if let code = body["png"] as? String, code.utf8.count <= limit,
      let png = Data(base64Encoded: code), png.starts(with: pngMark)
    {
      item.setData(png, forType: .png)
    } else {
      return false
    }
    board.clearContents()
    return board.writeObjects([item])
  }
}
