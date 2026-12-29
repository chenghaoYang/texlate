import AppKit

let app = NSApplication.shared
let reader = Reader()
app.delegate = reader
app.setActivationPolicy(.regular)
app.run()
