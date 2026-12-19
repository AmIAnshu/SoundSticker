package com.soundsticker.app.providers

import android.media.MediaCodec
import android.media.MediaExtractor
import android.media.MediaFormat
import android.media.MediaMuxer
import java.io.File
import java.io.IOException
import java.nio.ByteBuffer

/**
 * Joins a video-only MP4 and an audio-only MP4/M4A (YouTube adaptive streams) into one MP4
 * without re-encoding. Samples are copied in timestamp order so the output is interleaved.
 */
object MediaMux {

    private const val DEFAULT_BUFFER_BYTES = 2 * 1024 * 1024

    fun muxVideoAndAudio(videoFile: File, audioFile: File, outFile: File) {
        val videoEx = MediaExtractor()
        val audioEx = MediaExtractor()
        var muxer: MediaMuxer? = null
        var started = false
        var ok = false
        try {
            videoEx.setDataSource(videoFile.absolutePath)
            audioEx.setDataSource(audioFile.absolutePath)
            val vIn = findTrack(videoEx, "video/") ?: throw IOException("Downloaded video has no video track")
            val aIn = findTrack(audioEx, "audio/") ?: throw IOException("Downloaded audio has no audio track")
            videoEx.selectTrack(vIn)
            audioEx.selectTrack(aIn)
            val vFormat = videoEx.getTrackFormat(vIn)
            val aFormat = audioEx.getTrackFormat(aIn)

            outFile.delete()
            val m = MediaMuxer(outFile.absolutePath, MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4)
            muxer = m
            val vOut = m.addTrack(vFormat)
            val aOut = m.addTrack(aFormat)
            m.start()
            started = true

            val buf = ByteBuffer.allocate(maxOf(bufferSize(vFormat), bufferSize(aFormat)))
            val info = MediaCodec.BufferInfo()
            var videoDone = false
            var audioDone = false
            var written = 0
            while (!videoDone || !audioDone) {
                val vt = if (videoDone) Long.MAX_VALUE else videoEx.sampleTime
                val at = if (audioDone) Long.MAX_VALUE else audioEx.sampleTime
                if (!videoDone && vt < 0) { videoDone = true; continue }
                if (!audioDone && at < 0) { audioDone = true; continue }
                val useVideo = vt <= at
                val ex = if (useVideo) videoEx else audioEx
                buf.clear()
                val size = ex.readSampleData(buf, 0)
                if (size < 0) {
                    if (useVideo) videoDone = true else audioDone = true
                    continue
                }
                info.offset = 0
                info.size = size
                info.presentationTimeUs = ex.sampleTime
                info.flags = if (ex.sampleFlags and MediaExtractor.SAMPLE_FLAG_SYNC != 0) {
                    MediaCodec.BUFFER_FLAG_KEY_FRAME
                } else {
                    0
                }
                m.writeSampleData(if (useVideo) vOut else aOut, buf, info)
                written++
                ex.advance()
            }
            if (written == 0) throw IOException("Downloaded streams were empty")
            m.stop()
            started = false
            ok = true
        } finally {
            if (started) {
                try { muxer?.stop() } catch (_: Exception) {}
            }
            try { muxer?.release() } catch (_: Exception) {}
            videoEx.release()
            audioEx.release()
            if (!ok) outFile.delete()
        }
    }

    /**
     * Copies the first audio track from an MP4/Reel file into an .m4a (MPEG-4 audio) container
     * without re-encoding. Cleans up [outFile] on failure.
     */
    fun extractAudioTrack(mp4File: File, outFile: File) {
        val ex = MediaExtractor()
        var muxer: MediaMuxer? = null
        var started = false
        var ok = false
        try {
            ex.setDataSource(mp4File.absolutePath)
            val aIn = findTrack(ex, "audio/") ?: throw IOException("No audio track found in this video")
            ex.selectTrack(aIn)
            val aFormat = ex.getTrackFormat(aIn)

            outFile.delete()
            val m = MediaMuxer(outFile.absolutePath, MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4)
            muxer = m
            val aOut = m.addTrack(aFormat)
            m.start()
            started = true

            val buf = ByteBuffer.allocate(bufferSize(aFormat))
            val info = MediaCodec.BufferInfo()
            var written = 0
            var lastPtsUs = -1L
            while (true) {
                val sampleTime = ex.sampleTime
                if (sampleTime < 0) break
                buf.clear()
                val size = ex.readSampleData(buf, 0)
                if (size < 0) break
                val safePtsUs = if (lastPtsUs >= 0L && sampleTime < lastPtsUs) lastPtsUs else sampleTime
                lastPtsUs = safePtsUs
                info.offset = 0
                info.size = size
                info.presentationTimeUs = safePtsUs
                info.flags = if (ex.sampleFlags and MediaExtractor.SAMPLE_FLAG_SYNC != 0) {
                    MediaCodec.BUFFER_FLAG_KEY_FRAME
                } else {
                    0
                }
                m.writeSampleData(aOut, buf, info)
                written++
                ex.advance()
            }
            if (written == 0) throw IOException("Audio track was empty")
            m.stop()
            started = false
            ok = true
        } finally {
            if (started) {
                try { muxer?.stop() } catch (_: Exception) {}
            }
            try { muxer?.release() } catch (_: Exception) {}
            ex.release()
            if (!ok) outFile.delete()
        }
    }

    private fun findTrack(ex: MediaExtractor, mimePrefix: String): Int? {
        for (i in 0 until ex.trackCount) {
            val mime = ex.getTrackFormat(i).getString(MediaFormat.KEY_MIME) ?: continue
            if (mime.startsWith(mimePrefix)) return i
        }
        return null
    }

    private fun bufferSize(format: MediaFormat): Int =
        if (format.containsKey(MediaFormat.KEY_MAX_INPUT_SIZE)) {
            maxOf(format.getInteger(MediaFormat.KEY_MAX_INPUT_SIZE), DEFAULT_BUFFER_BYTES)
        } else {
            DEFAULT_BUFFER_BYTES
        }
}
