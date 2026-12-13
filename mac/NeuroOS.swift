// NeuroOS for Mac: a native window around the UI, with on-device speech recognition, real full screen
// for the intro, and a FreeGen window that can hand its picture to your brain. Built by mac/build.sh.
import AVFoundation
import Cocoa
import Speech
import WebKit

let root = URL(fileURLWithPath: Bundle.main.object(forInfoDictionaryKey: "NeuronRoot") as? String ?? "")

func port() -> Int {
    let env = (try? String(contentsOf: root.appendingPathComponent(".env"), encoding: .utf8)) ?? ""
    for l in env.split(separator: "\n") where l.hasPrefix("PORT=") { return Int(l.dropFirst(5).prefix { $0.isNumber }) ?? 5757 }
    return 5757
}

final class Ear {
    private let engine = AVAudioEngine()
    private var request: SFSpeechAudioBufferRecognitionRequest?
    private var task: SFSpeechRecognitionTask?
    private var asked = 0
    var heard: (String) -> Void = { _ in }
    var ended: (String) -> Void = { _ in }

    func start(_ lang: String) {
        stop(quiet: true)
        asked += 1; let mine = asked
        SFSpeechRecognizer.requestAuthorization { s in
            AVCaptureDevice.requestAccess(for: .audio) { mic in
                DispatchQueue.main.async {
                    guard mine == self.asked else { return }
                    guard s == .authorized, mic else { self.ended("Allow NeuroOS in System Settings → Privacy & Security → Microphone and Speech Recognition"); return }
                    self.run(lang)
                }
            }
        }
    }
    private func run(_ lang: String) {
        guard let r = SFSpeechRecognizer(locale: Locale(identifier: lang)) ?? SFSpeechRecognizer(), r.isAvailable else { ended("Speech recognition is not available right now"); return }
        let q = SFSpeechAudioBufferRecognitionRequest(); q.shouldReportPartialResults = true; q.addsPunctuation = true
        if r.supportsOnDeviceRecognition { q.requiresOnDeviceRecognition = true }        // private, free, no time limit
        request = q
        let node = engine.inputNode, f = node.outputFormat(forBus: 0)
        guard f.sampleRate > 0 else { ended("No microphone found"); return }
        node.removeTap(onBus: 0)
        node.installTap(onBus: 0, bufferSize: 1024, format: f) { b, _ in q.append(b) }
        engine.prepare()
        do { try engine.start() } catch { ended(error.localizedDescription); return }
        let mine = asked
        task = r.recognitionTask(with: q) { res, err in
            DispatchQueue.main.async {
                guard mine == self.asked else { return }
                if let res { self.heard(res.bestTranscription.formattedString) }
                if err != nil || res?.isFinal == true { self.stop(quiet: false) }
            }
        }
    }
    func stop(quiet: Bool) {
        guard engine.isRunning || task != nil else { if !quiet { asked += 1; ended("") }; return }
        asked += 1
        engine.stop(); engine.inputNode.removeTap(onBus: 0); request?.endAudio(); task?.cancel(); task = nil; request = nil
        if !quiet { ended("") }
    }
}

// Covers the whole screen for the intro without moving the window to another Space, so it can't get lost.
final class MainWindow: NSWindow {
    private var before: (NSRect, NSWindow.StyleMask)?
    var covering: Bool { before != nil }
    override var canBecomeKey: Bool { true }
    override var canBecomeMain: Bool { true }
    func cover(_ on: Bool) {
        if on, before == nil, !styleMask.contains(.fullScreen), let s = screen ?? NSScreen.main {
            before = (frame, styleMask)
            NSApp.presentationOptions = [.autoHideDock, .autoHideMenuBar]
            styleMask = [.borderless, .resizable]; setFrame(s.frame, display: true); makeKeyAndOrderFront(nil)
        } else if !on, let (f, m) = before {
            before = nil
            NSApp.presentationOptions = []
            styleMask = m; title = "NeuroOS"; setFrame(f, display: true, animate: true); makeKeyAndOrderFront(nil)
        }
        if let v = contentView { makeFirstResponder(v) }
    }
}

final class App: NSObject, NSApplicationDelegate, WKScriptMessageHandler, WKUIDelegate, WKNavigationDelegate, WKDownloadDelegate {
    var win: MainWindow!, web: WKWebView!, server: Process?, freeWin: NSWindow?, freeWeb: WKWebView?
    var freePrompt = ""
    let ear = Ear()
    lazy var base = "http://127.0.0.1:\(port())"

    func applicationDidFinishLaunching(_ n: Notification) {
        menu()
        let c = WKWebViewConfiguration()
        c.mediaTypesRequiringUserActionForPlayback = []
        c.preferences.isElementFullscreenEnabled = true
        c.userContentController.add(self, name: "neuron")
        web = WKWebView(frame: .zero, configuration: c); web.uiDelegate = self; web.navigationDelegate = self
        web.underPageBackgroundColor = NSColor(red: 0.02, green: 0.024, blue: 0.04, alpha: 1)
        let room = NSScreen.main?.visibleFrame ?? NSRect(x: 0, y: 0, width: 1440, height: 860)
        win = MainWindow(contentRect: room.insetBy(dx: 16, dy: 12), styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false)
        win.title = "NeuroOS"; win.minSize = NSSize(width: 980, height: 640); win.appearance = NSAppearance(named: .darkAqua); win.backgroundColor = .black
        win.collectionBehavior = [.fullScreenPrimary, .moveToActiveSpace]; win.contentView = web; win.isReleasedWhenClosed = false; win.makeKeyAndOrderFront(nil)
        ear.heard = { t in self.js("NeuronNative.heard(\(self.quote(t)))") }
        ear.ended = { e in self.js("NeuronNative.ended(\(self.quote(e)))") }
        NSApp.activate(ignoringOtherApps: true); win.orderFrontRegardless()
        connect(first: true)
    }
    func quote(_ s: String) -> String { String(data: (try? JSONEncoder().encode(s)) ?? Data("\"\"".utf8), encoding: .utf8)! }
    func js(_ s: String) { web.evaluateJavaScript("window.NeuronNative && " + s) }

    // open the UI, starting the server with neuron.py when it isn't running yet
    func connect(first: Bool, tries: Int = 0) {
        var r = URLRequest(url: URL(string: base + "/api/config")!); r.timeoutInterval = 3
        URLSession.shared.dataTask(with: r) { data, res, _ in
            let cfg = data.flatMap { try? JSONSerialization.jsonObject(with: $0) } as? [String: Any]
            DispatchQueue.main.async {
                if (res as? HTTPURLResponse)?.statusCode == 200, (cfg?["version"] as? Int ?? 0) >= 14 { self.web.load(URLRequest(url: URL(string: self.base + "/")!)); return }
                if first { self.startServer() }
                if tries > 50 { self.fail("The NeuroOS server did not start. Open Terminal in the project folder and run: python3 neuron.py"); return }
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.35) { self.connect(first: false, tries: tries + 1) }
            }
        }.resume()
    }
    func startServer() {
        guard FileManager.default.fileExists(atPath: root.appendingPathComponent("neuron.py").path) else { fail("The project folder was moved. Run mac/build.sh again from its new place."); return }
        let p = Process(); p.executableURL = URL(fileURLWithPath: "/bin/zsh"); p.currentDirectoryURL = root
        p.arguments = ["-lc", "export PATH=/opt/homebrew/bin:/usr/local/bin:$PATH; exec python3 neuron.py --serve"]
        do { try p.run(); server = p } catch { fail(error.localizedDescription) }
    }
    func fail(_ t: String) { let a = NSAlert(); a.messageText = "NeuroOS could not start"; a.informativeText = t; a.runModal() }
    func applicationWillTerminate(_ n: Notification) { if let s = server, s.isRunning { s.terminate() } }
    func applicationShouldHandleReopen(_ s: NSApplication, hasVisibleWindows: Bool) -> Bool { win.deminiaturize(nil); win.makeKeyAndOrderFront(nil); return true }
    func applicationShouldTerminateAfterLastWindowClosed(_ s: NSApplication) -> Bool { true }

    // messages from the page (only our own page may send them)
    func userContentController(_ u: WKUserContentController, didReceive m: WKScriptMessage) {
        guard m.webView === web, m.frameInfo.isMainFrame, m.frameInfo.securityOrigin.host == "127.0.0.1", let d = m.body as? [String: Any], let what = d["do"] as? String else { return }
        switch what {
        case "fullscreen": win.cover(d["on"] as? Bool ?? false)
        case "listen": ear.start(d["lang"] as? String ?? "en-US")
        case "listen-stop": ear.stop(quiet: false)
        case "freegen": freegen(d["prompt"] as? String ?? "")
        default: break
        }
    }

    // FreeGen in its own window. You press Generate there; the button copies the finished picture into the brain.
    func freegen(_ prompt: String) {
        freePrompt = prompt
        if freeWin == nil {
            let w = WKWebView(frame: .zero, configuration: WKWebViewConfiguration()); w.navigationDelegate = self; w.uiDelegate = self; freeWeb = w
            let f = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 900, height: 860), styleMask: [.titled, .closable, .resizable], backing: .buffered, defer: false)
            f.title = "FreeGen"; f.isReleasedWhenClosed = false; f.contentView = w; f.center()
            let bar = NSTitlebarAccessoryViewController(), b = NSButton(title: "Add to brain", target: self, action: #selector(takeImage)); b.bezelStyle = .rounded; b.controlSize = .small
            let box = NSView(frame: NSRect(x: 0, y: 0, width: 116, height: 28)); b.frame = NSRect(x: 4, y: 2, width: 104, height: 24); box.addSubview(b)
            bar.view = box; bar.layoutAttribute = .trailing; f.addTitlebarAccessoryViewController(bar)
            freeWin = f; w.load(URLRequest(url: URL(string: "https://freegen.app/")!))
        } else { fillPrompt() }
        freeWin?.makeKeyAndOrderFront(nil)
    }
    func fillPrompt() { guard !freePrompt.isEmpty else { return }; freeWeb?.evaluateJavaScript("(()=>{const p=document.querySelector('#prompt');if(p){p.value=\(quote(freePrompt));p.dispatchEvent(new Event('input',{bubbles:true}));p.focus()}})()") }
    @objc func takeImage() {
        let s = """
        const im=[...document.images].filter(i=>i.naturalWidth>=400&&(i.src.startsWith('data:image')||i.src.startsWith('blob:')||!/assets\\/img/.test(i.src))).sort((a,b)=>b.naturalWidth*b.naturalHeight-a.naturalWidth*a.naturalHeight)[0];
        if(!im) return '';
        const b=await (await fetch(im.src)).blob();
        return await new Promise(r=>{const f=new FileReader();f.onload=()=>r(f.result);f.readAsDataURL(b)});
        """
        freeWeb?.callAsyncJavaScript(s, arguments: [:], in: nil, in: .page) { r in
            if case .success(let v) = r, let u = v as? String, u.hasPrefix("data:image/"), let comma = u.firstIndex(of: ",") {
                let type = u.dropFirst(5).prefix { $0 != ";" && $0 != "," }
                self.js("NeuronNative.image(\(self.quote(String(u[u.index(after: comma)...]))), \(self.quote(String(type))))"); self.win.makeKeyAndOrderFront(nil)
            } else { let a = NSAlert(); a.messageText = "No picture yet"; a.informativeText = "Press Generate, wait for the picture, then click Add to brain."; a.runModal() }
        }
    }

    func webView(_ w: WKWebView, didFinish n: WKNavigation!) { if w === freeWeb { DispatchQueue.main.asyncAfter(deadline: .now() + 0.6) { self.fillPrompt() } } }
    // our page stays in the window; every other link opens in your browser
    func webView(_ w: WKWebView, decidePolicyFor a: WKNavigationAction, decisionHandler: @escaping @MainActor (WKNavigationActionPolicy) -> Void) {
        if a.shouldPerformDownload { decisionHandler(.download); return }
        if w === web, a.targetFrame?.isMainFrame == true, let u = a.request.url, u.host != "127.0.0.1" { if ["http", "https"].contains(u.scheme) { NSWorkspace.shared.open(u) }; decisionHandler(.cancel); return }
        decisionHandler(.allow)
    }
    func webView(_ w: WKWebView, createWebViewWith c: WKWebViewConfiguration, for a: WKNavigationAction, windowFeatures f: WKWindowFeatures) -> WKWebView? {
        if let u = a.request.url, ["http", "https"].contains(u.scheme) { NSWorkspace.shared.open(u) }
        return nil
    }
    func webView(_ w: WKWebView, runOpenPanelWith p: WKOpenPanelParameters, initiatedByFrame f: WKFrameInfo, completionHandler: @escaping @MainActor ([URL]?) -> Void) {
        let o = NSOpenPanel(); o.allowsMultipleSelection = p.allowsMultipleSelection; o.canChooseDirectories = false
        o.beginSheetModal(for: w.window ?? win) { r in completionHandler(r == .OK ? o.urls : nil) }
    }
    func webView(_ w: WKWebView, navigationAction: WKNavigationAction, didBecome d: WKDownload) { d.delegate = self }
    func download(_ d: WKDownload, decideDestinationUsing r: URLResponse, suggestedFilename n: String) async -> URL? {
        let s = NSSavePanel(); s.nameFieldStringValue = n
        guard await s.beginSheetModal(for: win) == .OK, let u = s.url else { return nil }
        try? FileManager.default.removeItem(at: u); return u
    }

    @objc func reload() { web.reload() }
    @objc func openFolder() { NSWorkspace.shared.open(root) }
    func menu() {
        let m = NSMenu()
        func add(_ t: String, _ items: [NSMenuItem]) { let i = NSMenuItem(), s = NSMenu(title: t); items.forEach(s.addItem); i.submenu = s; m.addItem(i) }
        func it(_ t: String, _ a: Selector, _ k: String, _ mod: NSEvent.ModifierFlags = .command) -> NSMenuItem { let i = NSMenuItem(title: t, action: a, keyEquivalent: k); i.keyEquivalentModifierMask = mod; return i }
        add("NeuroOS", [it("Open Project Folder", #selector(openFolder), ""), .separator(), it("Hide NeuroOS", #selector(NSApplication.hide(_:)), "h"), it("Quit NeuroOS", #selector(NSApplication.terminate(_:)), "q")])
        add("Edit", [it("Cut", #selector(NSText.cut(_:)), "x"), it("Copy", #selector(NSText.copy(_:)), "c"), it("Paste", #selector(NSText.paste(_:)), "v"), it("Select All", #selector(NSText.selectAll(_:)), "a")])
        add("View", [it("Reload", #selector(reload), "r"), it("Full Screen", #selector(NSWindow.toggleFullScreen(_:)), "f", [.command, .control])])
        add("Window", [it("Close", #selector(NSWindow.performClose(_:)), "w"), it("Minimize", #selector(NSWindow.performMiniaturize(_:)), "m")])
        NSApp.mainMenu = m
    }
}

let app = NSApplication.shared, delegate = App()
app.delegate = delegate; app.setActivationPolicy(.regular); app.run()
