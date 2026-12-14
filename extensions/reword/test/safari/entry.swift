// CLI harness for ReWordModel.swift (the Safari app extension's model code).
// Reads one JSON request per line on stdin and prints one JSON reply per line: the same
// messages lib/engines/apple.js sends through runtime.sendNativeMessage. Run with ./run.sh.
import Foundation

@main
struct Harness {
    static func main() async {
        while let line = readLine() {
            if line.trimmingCharacters(in: .whitespaces).isEmpty { continue }
            let t = Date()
            let reply = await ReWordModel.handle(Data(line.utf8))
            let ms = Int(Date().timeIntervalSince(t) * 1000)
            print("[\(ms) ms] " + (String(data: reply, encoding: .utf8) ?? "?"))
            fflush(stdout)
        }
    }
}
