#!/usr/bin/env swift
// Makes AppIcon.icns from the web app's favicon. Run it again when the favicon changes.
//
// Usage: ./apps/dj-console/make-icon.swift
import AppKit

let root = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
let source = root.appendingPathComponent("../web/public/favicon.svg").standardizedFileURL
guard let artwork = NSImage(contentsOf: source) else {
    fatalError("cannot read \(source.path)")
}

let iconset = FileManager.default.temporaryDirectory.appendingPathComponent("\(UUID().uuidString).iconset")
try FileManager.default.createDirectory(at: iconset, withIntermediateDirectories: true)
defer { try? FileManager.default.removeItem(at: iconset) }

func png(pixels: Int) -> Data {
    let space = CGColorSpace(name: CGColorSpace.sRGB)!
    let context = CGContext(
        data: nil, width: pixels, height: pixels, bitsPerComponent: 8, bytesPerRow: 0,
        space: space, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
    // Apple's grid: an 824 point rounded square in the middle of a 1024 point canvas.
    let unit = CGFloat(pixels) / 1024
    context.scaleBy(x: unit, y: unit)
    let tile = CGRect(x: 100, y: 100, width: 824, height: 824)
    context.addPath(CGPath(roundedRect: tile, cornerWidth: 185, cornerHeight: 185, transform: nil))
    context.clip()
    // The favicon's own background colour, so its edges do not show.
    context.setFillColor(CGColor(srgbRed: 0, green: 0x93 / 255, blue: 0xA5 / 255, alpha: 1))
    context.fill(tile)

    // Drawn a little smaller than the tile, so the rounded corner does not cut the steps.
    NSGraphicsContext.current = NSGraphicsContext(cgContext: context, flipped: false)
    artwork.draw(in: tile.insetBy(dx: 48, dy: 48))

    let bitmap = NSBitmapImageRep(cgImage: context.makeImage()!)
    return bitmap.representation(using: .png, properties: [:])!
}

for size in [16, 32, 128, 256, 512] {
    try png(pixels: size).write(to: iconset.appendingPathComponent("icon_\(size)x\(size).png"))
    try png(pixels: size * 2).write(to: iconset.appendingPathComponent("icon_\(size)x\(size)@2x.png"))
}

let output = root.appendingPathComponent("AppIcon.icns")
let iconutil = try Process.run(
    URL(fileURLWithPath: "/usr/bin/iconutil"),
    arguments: ["--convert", "icns", "--output", output.path, iconset.path])
iconutil.waitUntilExit()
guard iconutil.terminationStatus == 0 else { fatalError("iconutil failed") }
print("Wrote \(output.path)")
