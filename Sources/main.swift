import Foundation
setvbuf(stdout, nil, _IOLBF, 0)
if CommandLine.arguments.contains("--shot") { runShot(Game()) } else if CommandLine.arguments.contains("--record") { runRecord(Game()) } else { runApp() }
