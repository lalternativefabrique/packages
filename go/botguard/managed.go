package botguard

import (
	"context"
	"crypto/rand"
	"log/slog"
	"net/http"
	"net/netip"
	"strings"
)

// ManagedConfig wires a guard whose policy and counters live on Skalpai.
type ManagedConfig struct {
	Audience string
	// Name tells this guard from the application's others, e.g. "contact".
	Name string
	// Secret is generated when empty: tokens then die with the process and
	// are not shared between replicas.
	Secret []byte
	// ConsoleURL and APIKey are the project's Skalpai endpoint and key;
	// without them the guard only observes.
	ConsoleURL string
	APIKey     string
	// ObserveOnly is for a route whose client cannot solve a challenge yet:
	// blocking it would refuse real visitors.
	ObserveOnly bool
	ClientAddr  func(*http.Request) netip.Addr
	Exempt      func(*http.Request) bool
	Logger      *slog.Logger
}

// NewManaged answers a guard that observes until an operator enforces it on
// the console, and syncs with it until ctx ends.
func NewManaged(ctx context.Context, cfg ManagedConfig) (*Guard, error) {
	if cfg.Logger == nil {
		cfg.Logger = slog.Default()
	}
	named := cfg.Logger.With("guard", cfg.Name)
	if len(cfg.Secret) == 0 {
		cfg.Secret = make([]byte, 32)
		if _, err := rand.Read(cfg.Secret); err != nil {
			return nil, err
		}
	}
	observing := DefaultPolicy()
	observing.Enforce = false
	var settings Settings = StaticSettings(observing)
	var remote *RemoteSettings
	if cfg.ConsoleURL != "" && cfg.APIKey != "" {
		remote = NewRemoteSettings(RemoteConfig{
			BaseURL:     strings.TrimRight(cfg.ConsoleURL, "/"),
			Guard:       cfg.Name,
			APIKey:      cfg.APIKey,
			ObserveOnly: cfg.ObserveOnly,
			Logger:      cfg.Logger,
		})
		settings = remote
	}
	g, err := New(Config{
		Audience:   cfg.Audience,
		Secret:     cfg.Secret,
		Settings:   settings,
		ClientAddr: cfg.ClientAddr,
		Exempt:     cfg.Exempt,
		Logger:     named,
	})
	if err != nil {
		return nil, err
	}
	if remote != nil {
		remote.Report(g)
		go remote.Run(ctx)
	}
	return g, nil
}
