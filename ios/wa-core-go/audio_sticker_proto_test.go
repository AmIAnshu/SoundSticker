package wacore

import (
	"bytes"
	"testing"

	"google.golang.org/protobuf/encoding/protowire"
	"google.golang.org/protobuf/proto"
)

func consumeLenField(b []byte, wantNum protowire.Number) ([]byte, bool) {
	for len(b) > 0 {
		num, typ, n := protowire.ConsumeTag(b)
		if n < 0 {
			return nil, false
		}
		b = b[n:]
		switch typ {
		case protowire.VarintType:
			_, m := protowire.ConsumeVarint(b)
			if m < 0 {
				return nil, false
			}
			b = b[m:]
		case protowire.BytesType:
			v, m := protowire.ConsumeBytes(b)
			if m < 0 {
				return nil, false
			}
			b = b[m:]
			if num == wantNum {
				return v, true
			}
		default:
			return nil, false
		}
	}
	return nil, false
}

func TestBuildAudioStickerWireHierarchy(t *testing.T) {
	stk := UploadedMedia{
		URL:               "https://mmg.whatsapp.net/d/f/sticker.enc",
		DirectPath:        "/v/t62.15575-24/sticker.enc",
		MediaKey:          bytes.Repeat([]byte{0x11}, 32),
		FileSHA256:        bytes.Repeat([]byte{0x22}, 32),
		FileEncSHA256:     bytes.Repeat([]byte{0x33}, 32),
		FileLength:        12345,
		MediaKeyTimestamp: 1700000000,
	}
	aud := &UploadedMedia{
		URL:               "https://mmg.whatsapp.net/d/f/audio.enc",
		DirectPath:        "/v/t62.7114-24/audio.enc",
		MediaKey:          bytes.Repeat([]byte{0x44}, 32),
		FileSHA256:        bytes.Repeat([]byte{0x55}, 32),
		FileEncSHA256:     bytes.Repeat([]byte{0x66}, 32),
		FileLength:        6789,
		MediaKeyTimestamp: 1700000000,
	}

	raw, err := BuildAudioStickerRawMessage(stk, aud, 4, 512, 512, true)
	if err != nil {
		t.Fatalf("BuildAudioStickerRawMessage failed: %v", err)
	}

	// Verify 134 -> 1 -> 26 -> 26 wire hierarchy
	fpBytes, ok := consumeLenField(raw, 134)
	if !ok {
		t.Fatal("missing field 134 (FutureProofMessage)")
	}
	innerMsgBytes, ok := consumeLenField(fpBytes, 1)
	if !ok {
		t.Fatal("missing field 1 (Message inside FutureProofMessage)")
	}
	stkMsgBytes, ok := consumeLenField(innerMsgBytes, 26)
	if !ok {
		t.Fatal("missing field 26 (StickerMessage)")
	}
	audMsgBytes, ok := consumeLenField(stkMsgBytes, 26)
	if !ok {
		t.Fatal("missing field 26 (AudioMessage inside StickerMessage)")
	}
	mimeBytes, ok := consumeLenField(audMsgBytes, 2)
	if !ok || string(mimeBytes) != "audio/ogg; codecs=opus" {
		t.Fatalf("unexpected audio mimetype: %q", string(mimeBytes))
	}

	// Verify 35 -> 3 (32-byte messageSecret)
	ctxInfoBytes, ok := consumeLenField(raw, 35)
	if !ok {
		t.Fatal("missing field 35 (MessageContextInfo)")
	}
	secretBytes, ok := consumeLenField(ctxInfoBytes, 3)
	if !ok || len(secretBytes) != 32 {
		t.Fatalf("expected 32-byte messageSecret, got %d bytes", len(secretBytes))
	}

	// Verify waE2E.Message round-trip preserves unknown/future field 134 verbatim
	msg, err := BuildWAE2EAudioSticker(stk, aud, 4, true)
	if err != nil {
		t.Fatalf("BuildWAE2EAudioSticker failed: %v", err)
	}
	remarshaled, err := proto.Marshal(msg)
	if err != nil {
		t.Fatalf("proto.Marshal failed: %v", err)
	}
	if _, ok := consumeLenField(remarshaled, 134); !ok {
		t.Fatal("waE2E.Message round-trip dropped field 134")
	}
}

func TestMaskIdentifier(t *testing.T) {
	if got := MaskIdentifier("+919876543210"); got != "***10" {
		t.Fatalf("expected ***10, got %q", got)
	}
	if got := MaskIdentifier("919876543210:12@s.whatsapp.net"); got != "***10" {
		t.Fatalf("expected ***10 for JID, got %q", got)
	}
	if got := MaskIdentifier("self"); got != "self" {
		t.Fatalf("expected self, got %q", got)
	}
}
