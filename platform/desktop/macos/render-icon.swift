import CoreGraphics
import Foundation
import ImageIO
import UniformTypeIdentifiers

let size = 1024
let rgb = CGColorSpace(name: CGColorSpace.sRGB)!
let ctx = CGContext(data: nil, width: size, height: size, bitsPerComponent: 8,
                    bytesPerRow: size * 4, space: rgb,
                    bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
ctx.translateBy(x: 0, y: CGFloat(size))
ctx.scaleBy(x: 1, y: -1)

func color(_ hex: Int, _ alpha: CGFloat = 1) -> CGColor {
    CGColor(srgbRed: CGFloat((hex >> 16) & 255) / 255,
            green: CGFloat((hex >> 8) & 255) / 255,
            blue: CGFloat(hex & 255) / 255, alpha: alpha)
}
func rounded(_ rect: CGRect, _ radius: CGFloat) -> CGPath {
    CGPath(roundedRect: rect, cornerWidth: radius, cornerHeight: radius, transform: nil)
}
func fill(_ shape: CGPath, _ tone: Int) {
    ctx.addPath(shape)
    ctx.setFillColor(color(tone))
    ctx.fillPath()
}
func stroke(_ shape: CGPath, _ tone: Int, _ width: CGFloat, _ opacity: CGFloat = 1) {
    ctx.addPath(shape)
    ctx.setStrokeColor(color(tone, opacity))
    ctx.setLineWidth(width)
    ctx.strokePath()
}
func shade(_ shape: CGPath, _ top: Int, _ bottom: Int, _ y: CGFloat, _ end: CGFloat) {
    ctx.saveGState()
    ctx.addPath(shape)
    ctx.clip()
    let gradient = CGGradient(colorsSpace: rgb, colors: [color(top), color(bottom)] as CFArray, locations: [0, 1])!
    ctx.drawLinearGradient(gradient, start: CGPoint(x: 0, y: y), end: CGPoint(x: 0, y: end),
                           options: [.drawsBeforeStartLocation, .drawsAfterEndLocation])
    ctx.restoreGState()
}
func circle(_ x: CGFloat, _ y: CGFloat, _ radius: CGFloat) -> CGPath {
    CGPath(ellipseIn: CGRect(x: x-radius, y: y-radius, width: radius*2, height: radius*2), transform: nil)
}
func line(_ a: CGPoint, _ b: CGPoint, _ tone: Int, _ width: CGFloat) {
    ctx.beginPath()
    ctx.move(to: a)
    ctx.addLine(to: b)
    ctx.setStrokeColor(color(tone))
    ctx.setLineWidth(width)
    ctx.setLineCap(.round)
    ctx.strokePath()
}

let bounds = CGRect(x: 56, y: 56, width: 912, height: 912)
let face = rounded(bounds, 177)
ctx.saveGState()
ctx.addPath(face)
ctx.clip()
shade(face, 0xDEE1E4, 0xC9CED3, bounds.minY, bounds.maxY)
let split: CGFloat = 602
let orange = CGPath(rect: CGRect(x: split, y: bounds.minY, width: bounds.maxX-split, height: bounds.height), transform: nil)
shade(orange, 0xF3844E, 0xE56B36, bounds.minY, bounds.maxY)
line(CGPoint(x: split, y: 58), CGPoint(x: split, y: 966), 0xAD5E40, 2)
line(CGPoint(x: split + 2, y: 58), CGPoint(x: split + 2, y: 966), 0xF38A55, 1)
stroke(rounded(bounds.insetBy(dx: 1, dy: 1), 176), 0x374049, 2, 0.25)
stroke(rounded(bounds.insetBy(dx: 4, dy: 4), 173), 0xFFFFFF, 1.5, 0.24)
ctx.restoreGState()

for (x, angle): (CGFloat, CGFloat) in [(225, -0.36), (452, 0.75)] {
    let y: CGFloat = 342
    fill(circle(x, y, 88), 0x68717A)
    shade(circle(x, y, 83), 0xF2F3F5, 0xADB5BE, y-83, y+83)
    shade(circle(x, y-2, 76), 0xE6E8EB, 0xD6DBE0, y-78, y+74)
    let a = CGPoint(x: x+sin(angle)*40, y: y-cos(angle)*40)
    let b = CGPoint(x: x+sin(angle)*68, y: y-cos(angle)*68)
    line(a, b, 0x454D56, 9)
}
fill(circle(286, 280, 9), 0x9C642F)
fill(circle(286, 280, 6), 0xF5B44F)

for row in 0..<2 {
    for col in 0..<3 {
        let x = CGFloat(148 + 136 * col)
        let y = CGFloat(546 + 140 * row)
        let rect = CGRect(x: x, y: y, width: 120, height: 120)
        shade(rounded(rect, 19), 0xEEF0F2, 0xD4D9DE, rect.minY, rect.maxY)
        stroke(rounded(rect, 19), 0x6D7680, 1.8, 0.63)
        stroke(rounded(rect.insetBy(dx: 2.5, dy: 2.5), 17), 0xFFFFFF, 1.4, 0.50)
        let lamp = row == 0 && col == 0 ? 0x8A70AF : (row == 1 && col == 1 ? 0xEEA636 : 0x59626A)
        fill(rounded(CGRect(x: x + 38, y: y + 54, width: 44, height: 12), 6), lamp)
    }
}
for row in 0..<4 {
    for col in 0..<4 {
        fill(circle(CGFloat(687 + 62 * col), CGFloat(260 + 61 * row), 13), 0x93401F)
    }
}
for y: CGFloat in [739, 790] {
    fill(rounded(CGRect(x: 673, y: y, width: 216, height: 14), 7), 0x93401F)
}

let output = URL(fileURLWithPath: CommandLine.arguments[1])
let destination = CGImageDestinationCreateWithURL(output as CFURL, UTType.png.identifier as CFString, 1, nil)!
CGImageDestinationAddImage(destination, ctx.makeImage()!, nil)
precondition(CGImageDestinationFinalize(destination))
