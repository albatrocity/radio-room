// swift-tools-version: 5.9
import PackageDescription

let package = Package(
    name: "DJConsole",
    platforms: [.macOS("14.2")],
    products: [
        .executable(name: "DJConsole", targets: ["DJConsole"]),
    ],
    targets: [
        .executableTarget(
            name: "DJConsole",
            path: "Sources/DJConsole"
        ),
        .testTarget(
            name: "DJConsoleTests",
            dependencies: ["DJConsole"],
            path: "Tests/DJConsoleTests"
        ),
    ]
)
