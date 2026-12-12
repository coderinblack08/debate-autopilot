// swift-tools-version: 5.10
import PackageDescription

var products: [Product] = [
    .library(name: "FlowCore", targets: ["FlowCore"]),
]

var targets: [Target] = [
    .target(
        name: "FlowCore",
        path: "Sources/FlowCore"
    ),
    .testTarget(
        name: "FlowCoreTests",
        dependencies: ["FlowCore"],
        path: "Tests/FlowCoreTests"
    ),
]

#if os(macOS)
products.append(
    .executable(name: "DebateAutopilot", targets: ["DebateAutopilotApp"])
)
targets.append(
    .executableTarget(
        name: "DebateAutopilotApp",
        dependencies: ["FlowCore"],
        path: "Sources/DebateAutopilotApp",
        linkerSettings: [
            .linkedFramework("AppKit"),
            .linkedFramework("SwiftUI"),
            .linkedFramework("AVFoundation"),
            .linkedFramework("CoreMedia"),
            .linkedFramework("CoreVideo"),
            .linkedFramework("UniformTypeIdentifiers"),
        ]
    )
)
#endif

let package = Package(
    name: "DebateAutopilot",
    platforms: [
        .macOS(.v14),
    ],
    products: products,
    targets: targets
)
