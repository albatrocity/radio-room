// swift-tools-version: 5.9
import PackageDescription

let package = Package(
    name: "DJConsole",
    platforms: [.macOS("14.2")],
    products: [
        .executable(name: "DJConsole", targets: ["DJConsole"]),
        .executable(name: "SpotifyPlayer", targets: ["SpotifyPlayer"]),
    ],
    dependencies: [
        .package(url: "https://github.com/sparkle-project/Sparkle", exact: "2.11.1"),
    ],
    targets: [
        .executableTarget(
            name: "DJConsole",
            dependencies: [.product(name: "Sparkle", package: "Sparkle")],
            path: "Sources/DJConsole",
            // build.sh puts Sparkle.framework in the app's Frameworks folder.
            linkerSettings: [.unsafeFlags(["-Xlinker", "-rpath", "-Xlinker", "@executable_path/../Frameworks"])]
        ),
        .executableTarget(name: "SpotifyPlayer", path: "Sources/SpotifyPlayer"),
        .testTarget(
            name: "DJConsoleTests",
            dependencies: ["DJConsole"],
            path: "Tests/DJConsoleTests"
        ),
    ]
)
