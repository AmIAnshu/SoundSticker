package wacore

import (
	"crypto/rand"
	"strings"
	"time"

	"go.mau.fi/whatsmeow/proto/waE2E"
	"google.golang.org/protobuf/encoding/protowire"
	"google.golang.org/protobuf/proto"
)

// UploadedMedia holds metadata returned after encrypting and uploading media to WhatsApp MMS.
type UploadedMedia struct {
	URL               string
	DirectPath        string
	MediaKey          []byte
	FileSHA256        []byte
	FileEncSHA256     []byte
	FileLength        int64
	MediaKeyTimestamp int64
}

func appendVarintField(b []byte, num protowire.Number, v uint64) []byte {
	b = protowire.AppendTag(b, num, protowire.VarintType)
	return protowire.AppendVarint(b, v)
}

func appendBoolField(b []byte, num protowire.Number, v bool) []byte {
	if v {
		return appendVarintField(b, num, 1)
	}
	return appendVarintField(b, num, 0)
}

func appendBytesField(b []byte, num protowire.Number, v []byte) []byte {
	b = protowire.AppendTag(b, num, protowire.BytesType)
	return protowire.AppendBytes(b, v)
}

func appendStringField(b []byte, num protowire.Number, v string) []byte {
	return appendBytesField(b, num, []byte(v))
}

// EncodeAudioMessage encodes Message.AudioMessage matching WAProto field numbers.
func EncodeAudioMessage(audio UploadedMedia, seconds int) []byte {
	if seconds < 1 {
		seconds = 1
	}
	var b []byte
	b = appendStringField(b, 1, audio.URL)
	b = appendStringField(b, 2, "audio/ogg; codecs=opus")
	b = appendBytesField(b, 3, audio.FileSHA256)
	b = appendVarintField(b, 4, uint64(audio.FileLength))
	b = appendVarintField(b, 5, uint64(seconds))
	b = appendBoolField(b, 6, false) // ptt = false
	b = appendBytesField(b, 7, audio.MediaKey)
	b = appendBytesField(b, 8, audio.FileEncSHA256)
	b = appendStringField(b, 9, audio.DirectPath)
	b = appendVarintField(b, 10, uint64(audio.MediaKeyTimestamp))
	return b
}

// EncodeStickerMessage encodes Message.StickerMessage, embedding AudioMessage at field 26 if provided.
func EncodeStickerMessage(sticker UploadedMedia, width int, height int, isAnimated bool, embeddedAudio []byte) []byte {
	var b []byte
	b = appendStringField(b, 1, sticker.URL)
	b = appendBytesField(b, 2, sticker.FileSHA256)
	b = appendBytesField(b, 3, sticker.FileEncSHA256)
	b = appendBytesField(b, 4, sticker.MediaKey)
	b = appendStringField(b, 5, "image/webp")
	b = appendVarintField(b, 6, uint64(height))
	b = appendVarintField(b, 7, uint64(width))
	b = appendStringField(b, 8, sticker.DirectPath)
	b = appendVarintField(b, 9, uint64(sticker.FileLength))
	b = appendVarintField(b, 10, uint64(sticker.MediaKeyTimestamp))
	b = appendBoolField(b, 13, isAnimated)
	b = appendVarintField(b, 18, uint64(time.Now().UnixMilli()))
	b = appendBoolField(b, 19, false)
	b = appendBoolField(b, 20, false)
	b = appendBoolField(b, 21, false)
	if len(embeddedAudio) > 0 {
		b = appendBytesField(b, 26, embeddedAudio)
	}
	return b
}

// BuildAudioStickerRawMessage constructs the top-level Message wire bytes:
//   - With audio: 134 (FutureProofMessage) -> 1 (Message) -> 26 (StickerMessage + 26: AudioMessage) + 35 (MessageContextInfo)
//   - Silent fallback: 26 (StickerMessage)
func BuildAudioStickerRawMessage(sticker UploadedMedia, audio *UploadedMedia, audioSeconds int, width int, height int, isAnimated bool) ([]byte, error) {
	if width <= 0 {
		width = 512
	}
	if height <= 0 {
		height = 512
	}
	if audio == nil {
		stk := EncodeStickerMessage(sticker, width, height, isAnimated, nil)
		return appendBytesField(nil, 26, stk), nil
	}

	aud := EncodeAudioMessage(*audio, audioSeconds)
	stk := EncodeStickerMessage(sticker, width, height, isAnimated, aud)
	innerMsg := appendBytesField(nil, 26, stk)
	futureProof := appendBytesField(nil, 1, innerMsg)

	secret := make([]byte, 32)
	if _, err := rand.Read(secret); err != nil {
		return nil, err
	}
	ctxInfo := appendBytesField(nil, 3, secret)

	var top []byte
	top = appendBytesField(top, 134, futureProof)
	top = appendBytesField(top, 35, ctxInfo)
	return top, nil
}

// BuildWAE2EAudioSticker unmarshals the raw Audio Sticker wire bytes into waE2E.Message,
// preserving field 134 -> 1 -> 26 -> 26 intact across upstream proto updates.
func BuildWAE2EAudioSticker(sticker UploadedMedia, audio *UploadedMedia, audioSeconds int, isAnimated bool) (*waE2E.Message, error) {
	raw, err := BuildAudioStickerRawMessage(sticker, audio, audioSeconds, 512, 512, isAnimated)
	if err != nil {
		return nil, err
	}
	var msg waE2E.Message
	if err := proto.Unmarshal(raw, &msg); err != nil {
		return nil, err
	}
	return &msg, nil
}

// MaskIdentifier masks phone numbers or JIDs before logging so PII never hits diagnostics.
func MaskIdentifier(raw string) string {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return ""
	}
	if strings.EqualFold(trimmed, "self") {
		return "self"
	}
	user := strings.SplitN(trimmed, "@", 2)[0]
	user = strings.SplitN(user, ":", 2)[0]
	if len(user) <= 2 {
		return "***"
	}
	return "***" + user[len(user)-2:]
}
