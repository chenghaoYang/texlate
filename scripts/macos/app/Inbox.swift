import AppKit
import UniformTypeIdentifiers
import WebKit

/// 把用户从访达交来的文件转给网页。网页只能取到这里登记过的文件，每个只能取一次。
final class Inbox: NSObject, WKURLSchemeHandler {
  static let scheme = "texlate-file"
  /// 与翻译页接受的格式一致
  private static let formats = ["pdf", "tex", "tar", "gz", "tgz", "zip", "docx", "epub"]
  static let types = formats.compactMap { UTType(filenameExtension: $0) }
  static func takes(_ file: URL) -> Bool { formats.contains(file.pathExtension.lowercased()) }

  private var files: [String: URL] = [:]
  /// 网页还等着的请求。它不再要了，读完也不能答复
  private var waiting: Set<ObjectIdentifier> = []

  func admit(_ file: URL) -> [String: String] {
    let ticket = UUID().uuidString.lowercased()
    files[ticket] = file
    return ["name": file.lastPathComponent, "url": "\(Self.scheme)://\(ticket)/"]
  }

  func webView(_ webView: WKWebView, start task: any WKURLSchemeTask) {
    guard let url = task.request.url, let ticket = url.host,
      let file = files.removeValue(forKey: ticket)
    else { return task.didFailWithError(URLError(.fileDoesNotExist)) }
    let id = ObjectIdentifier(task)
    waiting.insert(id)
    // 放在 iCloud 里的文件要到读的时候才下载，不能让窗口等着
    DispatchQueue.global(qos: .userInitiated).async {
      let read = Result { try Data(contentsOf: file, options: .mappedIfSafe) }
      DispatchQueue.main.async { [self] in
        guard waiting.remove(id) != nil else { return }
        switch read {
        case .success(let data): answer(task, at: url, with: data, of: file)
        case .failure(let error): task.didFailWithError(error)
        }
      }
    }
  }

  private func answer(_ task: any WKURLSchemeTask, at url: URL, with data: Data, of file: URL) {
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
  }

  func webView(_ webView: WKWebView, stop task: any WKURLSchemeTask) {
    waiting.remove(ObjectIdentifier(task))
  }
}
