import AVFoundation
import CoreGraphics
import Foundation
import ImageIO
import UIKit
import libwebp

public enum CropMode: String, Codable, CaseIterable {
    case fill = "recortar"
    case fit = "ajustar"

    public var label: String {
        switch self {
        case .fill: return "Fill 1:1"
        case .fit: return "Fit"
        }
    }
}

public struct RenderedSticker {
    public let webpData: Data
    public let oggData: Data?
    public let durationSeconds: Int
    public let isAnimated: Bool
    public let fps: Int
}

public enum MediaEncoderError: LocalizedError {
    case invalidSource
    case renderFailed(String)

    public var errorDescription: String? {
        switch self {
        case .invalidSource: return "Could not read selected media."
        case .renderFailed(let msg): return msg
        }
    }
}

public enum MediaEncoder {
    private static let stickerSide = 512
    private static let maxStickerBytes = 960_000
    private static let maxClipSeconds: Double = 10.0

    public static func encodeVideoSticker(
        videoURL: URL,
        startSeconds: Double,
        endSeconds: Double,
        cropMode: CropMode,
        overrideAudioURL: URL? = nil,
        progress: ((Double, String) -> Void)? = nil
    ) async throws -> RenderedSticker {
        let asset = AVURLAsset(url: videoURL)
        let totalDur = try await asset.load(.duration).seconds
        guard totalDur.isFinite, totalDur > 0 else {
            throw MediaEncoderError.invalidSource
        }

        let safeStart = max(0, min(startSeconds, max(0, totalDur - 0.5)))
        let safeEnd = min(totalDur, max(safeStart + 0.5, min(endSeconds, safeStart + maxClipSeconds)))
        let clipDur = safeEnd - safeStart

        progress?(0.15, "Decoding frames…")
        let presets: [(fps: Int, quality: Float)] = [
            (30, 72), (30, 56), (24, 52), (20, 44), (16, 36), (12, 28)
        ]

        var finalWebp = Data()
        var chosenFps = 30
        for (idx, preset) in presets.enumerated() {
            let frac = 0.20 + Double(idx) * 0.10
            progress?(min(0.75, frac), "Encoding \(preset.fps) fps WebP…")
            let data = try await renderVideoToAnimatedWebp(
                asset: asset,
                startSec: safeStart,
                clipDuration: clipDur,
                fps: preset.fps,
                quality: preset.quality,
                cropMode: cropMode
            )
            finalWebp = data
            chosenFps = preset.fps
            if data.count <= maxStickerBytes { break }
        }

        guard SecurityValidators.isValidWebpBytes(finalWebp, maxBytes: SecurityValidators.maxWebpBytes) else {
            throw MediaEncoderError.renderFailed("Clip exceeds 1 MB WhatsApp limit even after compression. Try a shorter trim.")
        }

        progress?(0.82, "Encoding Opus audio…")
        let audioSourceURL = overrideAudioURL ?? videoURL
        let ogg = try? await extractAndEncodeOggOpus(
            url: audioSourceURL,
            startSec: overrideAudioURL != nil ? 0 : safeStart,
            durationSec: clipDur
        )

        progress?(1.0, "Ready")
        return RenderedSticker(
            webpData: finalWebp,
            oggData: ogg,
            durationSeconds: max(1, Int(ceil(clipDur))),
            isAnimated: true,
            fps: chosenFps
        )
    }

    public static func encodeStillOrGifSticker(
        imageURL: URL,
        cropMode: CropMode,
        overrideAudioURL: URL? = nil,
        progress: ((Double, String) -> Void)? = nil
    ) async throws -> RenderedSticker {
        let rawData = try Data(contentsOf: imageURL)
        if let src = CGImageSourceCreateWithData(rawData as CFData, nil) {
            let count = CGImageSourceGetCount(src)
            if count > 1 {
                progress?(0.30, "Encoding animated GIF…")
                let webp = try encodeImageSourceToAnimatedWebp(src: src, count: count, cropMode: cropMode)
                let estDuration = max(1, min(10, count / 12))
                progress?(0.80, "Encoding audio…")
                let ogg = overrideAudioURL != nil ? (try? await extractAndEncodeOggOpus(url: overrideAudioURL!, startSec: 0, durationSec: Double(estDuration))) : nil
                progress?(1.0, "Ready")
                return RenderedSticker(webpData: webp, oggData: ogg, durationSeconds: estDuration, isAnimated: true, fps: 30)
            }
        }

        guard let img = UIImage(data: rawData)?.cgImage else {
            throw MediaEncoderError.invalidSource
        }
        progress?(0.45, "Framing 512×512 sticker…")
        let rgba = renderCGImageTo512RGBA(img, cropMode: cropMode)
        var webp = Data()
        for q: Float in [85, 70, 50] {
            webp = try encodeSingleFrameWebP(rgba: rgba, quality: q)
            if webp.count <= maxStickerBytes { break }
        }
        guard SecurityValidators.isValidWebpBytes(webp, maxBytes: SecurityValidators.maxWebpBytes) else {
            throw MediaEncoderError.renderFailed("Could not fit image under 1 MB limit.")
        }

        let ogg: Data?
        if let audUrl = overrideAudioURL {
            progress?(0.80, "Encoding audio…")
            ogg = try? await extractAndEncodeOggOpus(url: audUrl, startSec: 0, durationSec: 8.0)
        } else {
            ogg = nil
        }

        progress?(1.0, "Ready")
        return RenderedSticker(webpData: webp, oggData: ogg, durationSeconds: ogg != nil ? 3 : 1, isAnimated: false, fps: 30)
    }

    // MARK: - Animated WebP Encoding via libwebp

    private static func renderVideoToAnimatedWebp(
        asset: AVAsset,
        startSec: Double,
        clipDuration: Double,
        fps: Int,
        quality: Float,
        cropMode: CropMode
    ) async throws -> Data {
        let tracks = try await asset.loadTracks(withMediaType: .video)
        guard let vTrack = tracks.first else {
            throw MediaEncoderError.renderFailed("Selected video has no video track.")
        }

        let reader = try AVAssetReader(asset: asset)
        reader.timeRange = CMTimeRange(
            start: CMTime(seconds: startSec, preferredTimescale: 600),
            duration: CMTime(seconds: clipDuration, preferredTimescale: 600)
        )
        let outputSettings: [String: Any] = [
            kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA
        ]
        let output = AVAssetReaderTrackOutput(track: vTrack, outputSettings: outputSettings)
        output.alwaysCopiesSampleData = false
        guard reader.canAdd(output) else {
            throw MediaEncoderError.renderFailed("Could not configure video reader.")
        }
        reader.add(output)
        guard reader.startReading() else {
            throw MediaEncoderError.renderFailed(reader.error?.localizedDescription ?? "Failed reading video")
        }

        let preferredTransform = try await vTrack.load(.preferredTransform)
        var encOpts = WebPAnimEncoderOptions()
        guard WebPAnimEncoderOptionsInit(&encOpts) != 0 else {
            throw MediaEncoderError.renderFailed("WebPAnimEncoderOptionsInit failed")
        }
        encOpts.anim_params.loop_count = 0
        encOpts.minimize_size = 1
        guard let enc = WebPAnimEncoderNew(Int32(stickerSide), Int32(stickerSide), &encOpts) else {
            throw MediaEncoderError.renderFailed("WebPAnimEncoderNew failed")
        }
        defer { WebPAnimEncoderDelete(enc) }

        var cfg = WebPConfig()
        guard WebPConfigInit(&cfg) != 0 else {
            throw MediaEncoderError.renderFailed("WebPConfigInit failed")
        }
        cfg.lossless = 0
        cfg.quality = quality
        cfg.method = 4

        let stepMs = max(16, Int((1000.0 / Double(fps)).rounded()))
        var nextTargetMs = 0
        var lastTimestampMs = 0
        var frameCount = 0

        let ciCtx = CIContext(options: [.useSoftwareRenderer: false])
        while let sample = output.copyNextSampleBuffer() {
            let pts = CMSampleBufferGetPresentationTimeStamp(sample).seconds - startSec
            let ptsMs = max(0, Int((pts * 1000.0).rounded()))
            guard ptsMs >= nextTargetMs || frameCount == 0 else { continue }
            guard let pb = CMSampleBufferGetImageBuffer(sample) else { continue }

            var ciImg = CIImage(cvPixelBuffer: pb)
            if preferredTransform != .identity {
                ciImg = ciImg.oriented(forExifOrientation: exifOrientation(from: preferredTransform))
            }
            if let cg = ciCtx.createCGImage(ciImg, from: ciImg.extent) {
                var rgba = renderCGImageTo512RGBA(cg, cropMode: cropMode)
                try addWebPFrame(enc: enc, rgba: &rgba, timestampMs: ptsMs, config: &cfg)
                lastTimestampMs = ptsMs
                nextTargetMs = ptsMs + stepMs
                frameCount += 1
            }
        }

        if frameCount == 0 {
            throw MediaEncoderError.renderFailed("No decodable frames found in selected range.")
        }

        let endMs = max(lastTimestampMs + stepMs, Int((clipDuration * 1000.0).rounded()))
        _ = WebPAnimEncoderAdd(enc, nil, Int32(endMs), nil)

        var outData = WebPData()
        WebPDataInit(&outData)
        guard WebPAnimEncoderAssemble(enc, &outData) != 0, outData.bytes != nil else {
            WebPDataClear(&outData)
            throw MediaEncoderError.renderFailed("WebPAnimEncoderAssemble failed")
        }
        let result = Data(bytes: outData.bytes, count: outData.size)
        WebPDataClear(&outData)
        return result
    }

    private static func encodeImageSourceToAnimatedWebp(src: CGImageSource, count: Int, cropMode: CropMode) throws -> Data {
        var encOpts = WebPAnimEncoderOptions()
        WebPAnimEncoderOptionsInit(&encOpts)
        encOpts.anim_params.loop_count = 0
        encOpts.minimize_size = 1
        guard let enc = WebPAnimEncoderNew(Int32(stickerSide), Int32(stickerSide), &encOpts) else {
            throw MediaEncoderError.renderFailed("WebPAnimEncoderNew failed")
        }
        defer { WebPAnimEncoderDelete(enc) }

        var cfg = WebPConfig()
        WebPConfigInit(&cfg)
        cfg.lossless = 0
        cfg.quality = 68
        cfg.method = 4

        var tMs = 0
        let maxFrames = min(count, 240)
        for i in 0..<maxFrames {
            guard let cg = CGImageSourceCreateImageAtIndex(src, i, nil) else { continue }
            var rgba = renderCGImageTo512RGBA(cg, cropMode: cropMode)
            try addWebPFrame(enc: enc, rgba: &rgba, timestampMs: tMs, config: &cfg)
            tMs += frameDelayMs(src: src, index: i)
            if tMs >= 10_000 { break }
        }
        _ = WebPAnimEncoderAdd(enc, nil, Int32(max(34, tMs)), nil)
        var outData = WebPData()
        WebPDataInit(&outData)
        guard WebPAnimEncoderAssemble(enc, &outData) != 0, outData.bytes != nil else {
            WebPDataClear(&outData)
            throw MediaEncoderError.renderFailed("GIF WebP assembly failed")
        }
        let result = Data(bytes: outData.bytes, count: outData.size)
        WebPDataClear(&outData)
        return result
    }

    private static func encodeSingleFrameWebP(rgba: [UInt8], quality: Float) throws -> Data {
        var encOpts = WebPAnimEncoderOptions()
        WebPAnimEncoderOptionsInit(&encOpts)
        guard let enc = WebPAnimEncoderNew(Int32(stickerSide), Int32(stickerSide), &encOpts) else {
            throw MediaEncoderError.renderFailed("WebP encoder init failed")
        }
        defer { WebPAnimEncoderDelete(enc) }
        var cfg = WebPConfig()
        WebPConfigInit(&cfg)
        cfg.quality = quality
        cfg.method = 4
        var mutable = rgba
        try addWebPFrame(enc: enc, rgba: &mutable, timestampMs: 0, config: &cfg)
        _ = WebPAnimEncoderAdd(enc, nil, 100, nil)
        var outData = WebPData()
        WebPDataInit(&outData)
        guard WebPAnimEncoderAssemble(enc, &outData) != 0, outData.bytes != nil else {
            WebPDataClear(&outData)
            throw MediaEncoderError.renderFailed("Still WebP assemble failed")
        }
        let result = Data(bytes: outData.bytes, count: outData.size)
        WebPDataClear(&outData)
        return result
    }

    private static func addWebPFrame(
        enc: OpaquePointer,
        rgba: inout [UInt8],
        timestampMs: Int,
        config: inout WebPConfig
    ) throws {
        var pic = WebPPicture()
        guard WebPPictureInit(&pic) != 0 else {
            throw MediaEncoderError.renderFailed("WebPPictureInit failed")
        }
        defer { WebPPictureFree(&pic) }
        pic.width = Int32(stickerSide)
        pic.height = Int32(stickerSide)
        pic.use_argb = 1
        let stride = Int32(stickerSide * 4)
        let okImport = rgba.withUnsafeBytes { rawBuf -> Int32 in
            guard let ptr = rawBuf.bindMemory(to: UInt8.self).baseAddress else { return 0 }
            return WebPPictureImportRGBA(&pic, ptr, stride)
        }
        guard okImport != 0, WebPAnimEncoderAdd(enc, &pic, Int32(timestampMs), &config) != 0 else {
            throw MediaEncoderError.renderFailed("WebPAnimEncoderAdd failed")
        }
    }

    private static func renderCGImageTo512RGBA(_ image: CGImage, cropMode: CropMode) -> [UInt8] {
        let s = stickerSide
        var buf = [UInt8](repeating: 0, count: s * s * 4)
        let cs = CGColorSpaceCreateDeviceRGB()
        let bitmapInfo = CGImageAlphaInfo.premultipliedLast.rawValue | CGBitmapInfo.byteOrder32Big.rawValue
        guard let ctx = CGContext(
            data: &buf,
            width: s,
            height: s,
            bitsPerComponent: 8,
            bytesPerRow: s * 4,
            space: cs,
            bitmapInfo: bitmapInfo
        ) else {
            return buf
        }
        ctx.interpolationQuality = .high
        let iw = CGFloat(image.width)
        let ih = CGFloat(image.height)
        let side = CGFloat(s)
        let scale: CGFloat = (cropMode == .fill)
            ? max(side / max(1, iw), side / max(1, ih))
            : min(side / max(1, iw), side / max(1, ih))
        let dw = iw * scale
        let dh = ih * scale
        let rect = CGRect(x: (side - dw) / 2.0, y: (side - dh) / 2.0, width: dw, height: dh)
        ctx.draw(image, in: rect)
        return buf
    }

    private static func frameDelayMs(src: CGImageSource, index: Int) -> Int {
        guard let props = CGImageSourceCopyPropertiesAtIndex(src, index, nil) as? [CFString: Any],
              let gif = props[kCGImagePropertyGIFDictionary] as? [CFString: Any] else {
            return 80
        }
        let raw = (gif[kCGImagePropertyGIFUnclampedDelayTime] as? Double)
            ?? (gif[kCGImagePropertyGIFDelayTime] as? Double)
            ?? 0.08
        return max(34, Int((raw * 1000.0).rounded()))
    }

    private static func exifOrientation(from t: CGAffineTransform) -> Int32 {
        if t.a == 0 && t.b == 1.0 && t.c == -1.0 && t.d == 0 { return 6 }
        if t.a == 0 && t.b == -1.0 && t.c == 1.0 && t.d == 0 { return 8 }
        if t.a == -1.0 && t.b == 0 && t.c == 0 && t.d == -1.0 { return 3 }
        return 1
    }

    // MARK: - Audio Extraction → AVAudioConverter (Opus) → OggOpusMuxer

    public static func extractAndEncodeOggOpus(
        url: URL,
        startSec: Double,
        durationSec: Double
    ) async throws -> Data? {
        let asset = AVURLAsset(url: url)
        let audioTracks = try await asset.loadTracks(withMediaType: .audio)
        guard let aTrack = audioTracks.first else { return nil }

        let totalDur = try await asset.load(.duration).seconds
        let safeStart = max(0, min(startSec, max(0, totalDur - 0.1)))
        let safeDur = min(max(0.4, durationSec), min(maxClipSeconds, max(0.4, totalDur - safeStart)))

        let reader = try AVAssetReader(asset: asset)
        reader.timeRange = CMTimeRange(
            start: CMTime(seconds: safeStart, preferredTimescale: 48000),
            duration: CMTime(seconds: safeDur, preferredTimescale: 48000)
        )
        let pcmSettings: [String: Any] = [
            AVFormatIDKey: kAudioFormatLinearPCM,
            AVSampleRateKey: 48000,
            AVNumberOfChannelsKey: 1,
            AVLinearPCMBitDepthKey: 32,
            AVLinearPCMIsFloatKey: true,
            AVLinearPCMIsNonInterleaved: false,
        ]
        let out = AVAssetReaderTrackOutput(track: aTrack, outputSettings: pcmSettings)
        reader.add(out)
        guard reader.startReading() else { return nil }

        var allFloats = [Float]()
        while let sample = out.copyNextSampleBuffer() {
            guard let block = CMSampleBufferGetDataBuffer(sample) else { continue }
            var length = 0
            var ptr: UnsafeMutablePointer<Int8>?
            CMBlockBufferGetDataPointer(block, atOffset: 0, lengthAtOffsetOut: nil, totalLengthOut: &length, dataPointerOut: &ptr)
            if let ptr, length >= 4 {
                let count = length / MemoryLayout<Float>.size
                ptr.withMemoryRebound(to: Float.self, capacity: count) { fptr in
                    allFloats.append(contentsOf: UnsafeBufferPointer(start: fptr, count: count))
                }
            }
        }
        guard !allFloats.isEmpty else { return nil }

        guard let inFormat = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: 48000, channels: 1, interleaved: false) else {
            return nil
        }
        var opusDesc = AudioStreamBasicDescription(
            mSampleRate: 48000,
            mFormatID: kAudioFormatOpus,
            mFormatFlags: 0,
            mBytesPerPacket: 0,
            mFramesPerPacket: 960,
            mBytesPerFrame: 0,
            mChannelsPerFrame: 1,
            mBitsPerChannel: 0,
            mReserved: 0
        )
        guard let opusFormat = AVAudioFormat(streamDescription: &opusDesc),
              let converter = AVAudioConverter(from: inFormat, to: opusFormat) else {
            return nil
        }
        converter.bitRate = 32_000

        var packets = [Data]()
        let frameSize = 960
        var offset = 0
        while offset < allFloats.count {
            let chunkCount = min(frameSize, allFloats.count - offset)
            guard let pcmBuf = AVAudioPCMBuffer(pcmFormat: inFormat, frameCapacity: AVAudioFrameCount(frameSize)) else { break }
            pcmBuf.frameLength = AVAudioFrameCount(frameSize)
            if let dst = pcmBuf.floatChannelData?[0] {
                for i in 0..<frameSize {
                    dst[i] = i < chunkCount ? allFloats[offset + i] : 0
                }
            }
            offset += chunkCount

            let compBuf = AVAudioCompressedBuffer(format: opusFormat, packetCapacity: 2, maximumPacketSize: 1275)
            var fed = false
            var convErr: NSError?
            converter.convert(to: compBuf, error: &convErr) { _, outStatus in
                if fed {
                    outStatus.pointee = .noDataNow
                    return nil
                }
                fed = true
                outStatus.pointee = .haveData
                return pcmBuf
            }
            if convErr == nil, compBuf.packetCount > 0, let pDesc = compBuf.packetDescriptions {
                let raw = Data(bytes: compBuf.data, count: Int(compBuf.byteLength))
                for p in 0..<Int(compBuf.packetCount) {
                    let desc = pDesc[p]
                    let start = Int(desc.mStartOffset)
                    let len = Int(desc.mDataByteSize)
                    if start >= 0, len > 0, start + len <= raw.count {
                        packets.append(raw.subdata(in: start..<(start + len)))
                    }
                }
            }
        }
        guard !packets.isEmpty else { return nil }
        let ogg = OggOpusMuxer.mux(opusPackets: packets, samplesPerPacket: 960, channels: 1)
        return SecurityValidators.isValidOggBytes(ogg) ? ogg : nil
    }
}
