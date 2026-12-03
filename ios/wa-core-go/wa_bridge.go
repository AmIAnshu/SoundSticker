package wacore

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
	"unicode"

	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/store/sqlstore"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	waLog "go.mau.fi/whatsmeow/util/log"
	_ "modernc.org/sqlite"
)

// StatusCallback receives asynchronous connection, pairing code, and error events from Go -> Swift.
type StatusCallback interface {
	OnStateChanged(state string, detail string)
	OnPairingCode(code string)
	OnError(message string)
}

// Engine wraps a pure-Go WhatsApp Multi-Device client backed by modernc.org/sqlite.
type Engine struct {
	mu        sync.Mutex
	dbPath    string
	container *sqlstore.Container
	cli       *whatsmeow.Client
	cb        StatusCallback
	state     string
	phone     string
}

// NewEngine initializes the SQLite session store and creates a WhatsApp Multi-Device client.
func NewEngine(dbPath string, cb StatusCallback) (*Engine, error) {
	if strings.TrimSpace(dbPath) == "" {
		return nil, errors.New("dbPath must not be empty")
	}
	if err := os.MkdirAll(filepath.Dir(dbPath), 0o700); err != nil {
		return nil, fmt.Errorf("create db directory: %w", err)
	}

	dsn := fmt.Sprintf("file:%s?_pragma=foreign_keys(1)&_pragma=busy_timeout(5000)&_pragma=journal_mode(WAL)", dbPath)
	ctx := context.Background()
	container, err := sqlstore.New(ctx, "sqlite", dsn, waLog.Noop)
	if err != nil {
		return nil, fmt.Errorf("open wa store: %w", err)
	}
	// SQLite in Go runs cleanest with a single writer connection on iOS.
	container.DB.SetMaxOpenConns(1)

	deviceStore, err := container.GetFirstDevice(ctx)
	if err != nil {
		_ = container.Close()
		return nil, fmt.Errorf("load device store: %w", err)
	}

	cli := whatsmeow.NewClient(deviceStore, waLog.Noop)
	e := &Engine{
		dbPath:    dbPath,
		container: container,
		cli:       cli,
		cb:        cb,
		state:     "unlinked",
	}
	if deviceStore.ID != nil {
		e.phone = deviceStore.ID.User
		e.state = "connecting"
	}

	cli.AddEventHandler(e.handleEvent)
	return e, nil
}

func (e *Engine) emitState(state string, detail string) {
	e.mu.Lock()
	e.state = state
	e.mu.Unlock()
	if e.cb != nil {
		e.cb.OnStateChanged(state, detail)
	}
}

func (e *Engine) emitError(msg string) {
	if e.cb != nil {
		e.cb.OnError(msg)
	}
}

func (e *Engine) handleEvent(evt interface{}) {
	switch v := evt.(type) {
	case *events.Connected:
		e.mu.Lock()
		if e.cli != nil && e.cli.Store != nil && e.cli.Store.ID != nil {
			e.phone = e.cli.Store.ID.User
		}
		phone := e.phone
		e.mu.Unlock()
		e.emitState("connected", phone)
	case *events.PairSuccess:
		e.mu.Lock()
		e.phone = v.ID.User
		phone := e.phone
		e.mu.Unlock()
		e.emitState("connected", phone)
	case *events.Disconnected:
		e.mu.Lock()
		linked := e.cli != nil && e.cli.Store != nil && e.cli.Store.ID != nil
		e.mu.Unlock()
		if linked {
			e.emitState("connecting", "Reconnecting to WhatsApp")
		} else {
			e.emitState("unlinked", "Disconnected")
		}
	case *events.LoggedOut:
		e.mu.Lock()
		e.phone = ""
		e.mu.Unlock()
		e.emitState("unlinked", "Logged out from phone")
	}
}

// IsLinked returns true when a saved WhatsApp Multi-Device identity exists on disk.
func (e *Engine) IsLinked() bool {
	e.mu.Lock()
	defer e.mu.Unlock()
	return e.cli != nil && e.cli.Store != nil && e.cli.Store.ID != nil
}

// GetState returns the current connection state: "unlinked", "pairing", "connecting", or "connected".
func (e *Engine) GetState() string {
	e.mu.Lock()
	defer e.mu.Unlock()
	return e.state
}

// GetPhone returns the linked WhatsApp account digits (or empty string if unlinked).
func (e *Engine) GetPhone() string {
	e.mu.Lock()
	defer e.mu.Unlock()
	return e.phone
}

// StartIfLinked connects immediately in the background when a paired session already exists.
func (e *Engine) StartIfLinked() error {
	e.mu.Lock()
	cli := e.cli
	linked := cli != nil && cli.Store != nil && cli.Store.ID != nil
	e.mu.Unlock()
	if !linked {
		e.emitState("unlinked", "")
		return nil
	}
	if cli.IsConnected() {
		e.emitState("connected", e.GetPhone())
		return nil
	}
	e.emitState("connecting", e.GetPhone())
	return cli.Connect()
}

// RequestPairCode links WhatsApp on the user's phone via an 8-character code (no QR needed).
func (e *Engine) RequestPairCode(phoneDigits string) (string, error) {
	digits := sanitizePhoneDigits(phoneDigits)
	if len(digits) < 7 || len(digits) > 15 {
		return "", errors.New("enter a valid international phone number with country code")
	}

	e.mu.Lock()
	cli := e.cli
	e.mu.Unlock()
	if cli == nil {
		return "", errors.New("WhatsApp client is not initialized")
	}

	e.emitState("pairing", digits)
	if !cli.IsConnected() {
		if err := cli.Connect(); err != nil {
			e.emitState("unlinked", err.Error())
			return "", fmt.Errorf("connect failed: %w", err)
		}
	}

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	code, err := cli.PairPhone(ctx, digits, true, whatsmeow.PairClientChrome, "Chrome (iOS)")
	if err != nil {
		e.emitError("Pairing failed: " + err.Error())
		e.emitState("unlinked", err.Error())
		return "", err
	}
	if e.cb != nil {
		e.cb.OnPairingCode(code)
	}
	return code, nil
}

// SendAudioSticker encrypts, uploads, and sends a real WhatsApp Audio Sticker (WebP + optional Ogg Opus).
func (e *Engine) SendAudioSticker(target string, webpBytes []byte, oggBytes []byte, audioSeconds int, isAnimated bool) (string, error) {
	if len(webpBytes) == 0 || len(webpBytes) > 1_000_000 {
		return "", errors.New("sticker WebP must be non-empty and under 1 MB")
	}
	if len(oggBytes) > 1_000_000 {
		return "", errors.New("audio track exceeds 1 MB WhatsApp limit")
	}

	e.mu.Lock()
	cli := e.cli
	e.mu.Unlock()
	if cli == nil || cli.Store == nil || cli.Store.ID == nil {
		return "", errors.New("WhatsApp is not linked yet")
	}
	if !cli.IsConnected() {
		if err := cli.Connect(); err != nil {
			return "", fmt.Errorf("reconnect failed: %w", err)
		}
	}

	toJID, err := resolveTargetJID(cli, target)
	if err != nil {
		return "", err
	}

	ctx, cancel := context.WithTimeout(context.Background(), 45*time.Second)
	defer cancel()

	// Upload WebP + Ogg concurrently
	var stkUp, audUp whatsmeow.UploadResponse
	var stkErr, audErr error
	var wg sync.WaitGroup
	wg.Add(1)
	go func() {
		defer wg.Done()
		stkUp, stkErr = cli.Upload(ctx, webpBytes, whatsmeow.MediaImage)
	}()
	if len(oggBytes) > 0 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			audUp, audErr = cli.Upload(ctx, oggBytes, whatsmeow.MediaAudio)
		}()
	}
	wg.Wait()

	if stkErr != nil {
		return "", fmt.Errorf("sticker upload failed: %w", stkErr)
	}
	if audErr != nil {
		return "", fmt.Errorf("audio upload failed: %w", audErr)
	}

	stkMedia := UploadedMedia{
		URL:               stkUp.URL,
		DirectPath:        stkUp.DirectPath,
		MediaKey:          stkUp.MediaKey,
		FileSHA256:        stkUp.FileSHA256,
		FileEncSHA256:     stkUp.FileEncSHA256,
		FileLength:        int64(stkUp.FileLength),
		MediaKeyTimestamp: time.Now().Unix(),
	}
	var audMedia *UploadedMedia
	if len(oggBytes) > 0 {
		audMedia = &UploadedMedia{
			URL:               audUp.URL,
			DirectPath:        audUp.DirectPath,
			MediaKey:          audUp.MediaKey,
			FileSHA256:        audUp.FileSHA256,
			FileEncSHA256:     audUp.FileEncSHA256,
			FileLength:        int64(audUp.FileLength),
			MediaKeyTimestamp: time.Now().Unix(),
		}
	}

	msg, err := BuildWAE2EAudioSticker(stkMedia, audMedia, audioSeconds, isAnimated)
	if err != nil {
		return "", fmt.Errorf("encode audio sticker protobuf: %w", err)
	}

	extra := whatsmeow.SendRequestExtra{
		MediaHandle: stkUp.Handle,
	}
	resp, err := cli.SendMessage(ctx, toJID, msg, extra)
	if err != nil {
		return "", fmt.Errorf("send audio sticker (%s): %w", MaskIdentifier(toJID.String()), err)
	}
	return resp.ID, nil
}

// Disconnect closes the active socket gracefully while keeping the session database intact.
func (e *Engine) Disconnect() {
	e.mu.Lock()
	cli := e.cli
	e.mu.Unlock()
	if cli != nil {
		cli.Disconnect()
	}
}

// LogoutAndWipe logs out of WhatsApp and clears the local SQLite session database.
func (e *Engine) LogoutAndWipe() error {
	e.mu.Lock()
	cli := e.cli
	container := e.container
	dbPath := e.dbPath
	e.phone = ""
	e.mu.Unlock()

	if cli != nil {
		ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		_ = cli.Logout(ctx)
		cancel()
		cli.Disconnect()
	}
	if container != nil {
		_ = container.Close()
	}
	_ = os.Remove(dbPath)
	_ = os.Remove(dbPath + "-wal")
	_ = os.Remove(dbPath + "-shm")
	e.emitState("unlinked", "Unlinked")
	return nil
}

func sanitizePhoneDigits(raw string) string {
	var b strings.Builder
	for _, r := range raw {
		if unicode.IsDigit(r) {
			b.WriteRune(r)
		}
	}
	return b.String()
}

func resolveTargetJID(cli *whatsmeow.Client, target string) (types.JID, error) {
	t := strings.TrimSpace(target)
	if t == "" || strings.EqualFold(t, "self") {
		if cli.Store == nil || cli.Store.ID == nil {
			return types.EmptyJID, errors.New("self JID unavailable")
		}
		return cli.Store.ID.ToNonAD(), nil
	}
	if strings.Contains(t, "@") {
		jid, err := types.ParseJID(t)
		if err != nil || jid.IsEmpty() {
			return types.EmptyJID, errors.New("invalid WhatsApp JID")
		}
		return jid.ToNonAD(), nil
	}
	digits := sanitizePhoneDigits(t)
	if len(digits) < 7 || len(digits) > 15 {
		return types.EmptyJID, errors.New("invalid WhatsApp phone recipient")
	}
	return types.NewJID(digits, types.DefaultUserServer), nil
}
