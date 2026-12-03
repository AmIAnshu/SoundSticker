import Foundation

/// Pure-Swift RFC 3533 + RFC 7845 Ogg/Opus container muxer with exact Ogg CRC-32 (poly 0x04C11DB7).
public enum OggOpusMuxer {
    private static let crcTable: [UInt32] = {
        (0..<256).map { i in
            var r = UInt32(i) << 24
            for _ in 0..<8 {
                r = (r & 0x8000_0000) != 0 ? ((r << 1) ^ 0x04C1_1DB7) : (r << 1)
            }
            return r
        }
    }()

    public static func oggCrc(_ page: Data) -> UInt32 {
        var crc: UInt32 = 0
        for byte in page {
            let idx = Int(((crc >> 24) ^ UInt32(byte)) & 0xFF)
            crc = (crc << 8) ^ crcTable[idx]
        }
        return crc
    }

    public static func makeOpusHead(channels: UInt8 = 1, sampleRate: UInt32 = 48000, preSkip: UInt16 = 312) -> Data {
        var d = Data("OpusHead".utf8)
        d.append(1) // version
        d.append(channels)
        d.appendLittleEndian(preSkip)
        d.appendLittleEndian(sampleRate)
        d.appendLittleEndian(UInt16(0)) // output gain
        d.append(0) // channel mapping family
        return d
    }

    public static func makeOpusTags(vendor: String = "SoundSticker-iOS") -> Data {
        let vendorData = Data(vendor.utf8)
        var d = Data("OpusTags".utf8)
        d.appendLittleEndian(UInt32(vendorData.count))
        d.append(vendorData)
        d.appendLittleEndian(UInt32(0)) // user comment count
        return d
    }

    public static func buildOggPage(
        packets: [Data],
        granulePos: UInt64,
        serial: UInt32,
        seq: UInt32,
        headerType: UInt8
    ) -> Data {
        var lacing = [UInt8]()
        var body = Data()
        for pkt in packets {
            var rem = pkt.count
            while rem >= 255 {
                lacing.append(255)
                rem -= 255
            }
            lacing.append(UInt8(rem))
            body.append(pkt)
        }

        var page = Data()
        page.append(contentsOf: "OggS".utf8)
        page.append(0) // stream_structure_version
        page.append(headerType)
        page.appendLittleEndian(granulePos)
        page.appendLittleEndian(serial)
        page.appendLittleEndian(seq)
        page.appendLittleEndian(UInt32(0)) // CRC placeholder at offset 22..25
        page.append(UInt8(lacing.count))
        page.append(contentsOf: lacing)
        page.append(body)

        let crc = oggCrc(page)
        page.replaceSubrange(22..<26, with: crc.littleEndianBytes)
        return page
    }

    /// Wraps raw Opus TOC/audio packets (20 ms = 960 samples @ 48 kHz per packet) into an Ogg/Opus byte stream.
    public static func mux(
        opusPackets: [Data],
        samplesPerPacket: UInt64 = 960,
        serial: UInt32 = UInt32.random(in: 1...UInt32.max),
        channels: UInt8 = 1
    ) -> Data {
        var out = Data()
        let preSkip: UInt16 = 312
        var seq: UInt32 = 0

        out.append(buildOggPage(packets: [makeOpusHead(channels: channels, preSkip: preSkip)], granulePos: 0, serial: serial, seq: seq, headerType: 0x02))
        seq += 1

        out.append(buildOggPage(packets: [makeOpusTags()], granulePos: 0, serial: serial, seq: seq, headerType: 0x00))
        seq += 1

        var granule: UInt64 = UInt64(preSkip)
        let batchSize = 25 // ~0.5s per Ogg page
        var idx = 0
        while idx < opusPackets.count {
            let end = min(opusPackets.count, idx + batchSize)
            let batch = Array(opusPackets[idx..<end])
            granule += UInt64(batch.count) * samplesPerPacket
            let isLast = (end == opusPackets.count)
            out.append(buildOggPage(packets: batch, granulePos: granule, serial: serial, seq: seq, headerType: isLast ? 0x04 : 0x00))
            seq += 1
            idx = end
        }
        return out
    }
}

private extension Data {
    mutating func appendLittleEndian<T: FixedWidthInteger>(_ value: T) {
        var le = value.littleEndian
        Swift.withUnsafeBytes(of: &le) { buf in
            append(contentsOf: buf)
        }
    }
}

private extension UInt32 {
    var littleEndianBytes: Data {
        var le = self.littleEndian
        return Swift.withUnsafeBytes(of: &le) { Data($0) }
    }
}
