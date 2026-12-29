import AppKit
import UniformTypeIdentifiers
import WebKit

/// 把用户从访达交来的文件转给网页。网页只能取到这里登记过的文件，每个只能取一次。
final class Inbox: NSObject, WKURLSchemeHandler {
  static let scheme = "texlate-file"
  /// 与翻译页接受的格式一致
  static let types = ["pdf", "tex", "tar", "gz", "tgz", "zip", "docx", "epub"]
    .compactMap { UTType(filenameExtension: $0) }

  private var files: [String: URL] = [:]

  func admit(_ file: URL) -> [String: String] {
    let ticket = UUID().uuidString.lowercased()
    files[ticket] = file
    return ["name": file.lastPathComponent, "url": "\(Self.scheme)://\(ticket)/"]
  }

  func webView(_ webView: WKWebView, start task: any WKURLSchemeTask) {
    guard let url = task.request.url, let ticket = url.host, let file = files[ticket] else {
      return task.didFailWithError(URLError(.fileDoesNotExist))
    }
    files[ticket] = nil
    do {
      let data = try Data(contentsOf: file, options: .mappedIfSafe)
      let type = UTType(filenameExtension: file.pathExtension)?.preferredMIMEType
      task.didReceive(
        HTTPURLResponse(
          url: url, statusCode: 200, httpVersion: nil,
          headerFields: [
            "Content-Type": type ?? "application/octet-stream",
            "Content-Length": "\(data.count)",
            "Access-Control-Allow-Origin":
              task.request.value(forHTTPHeaderField: "Origin") ?? Site.home.absoluteString,
          ])!)
      task.didReceive(data)
      task.didFinish()
    } catch {
      task.didFailWithError(error)
    }
  }

  func webView(_ webView: WKWebView, stop task: any WKURLSchemeTask) {}
}
