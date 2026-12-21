// Package audit is an organization's journal of who did what (ADR 0074 of
// Nakr). A host server mounts it: it feeds the recorder from its bus and says
// who may read an organization's journal; the package decides nothing else.
package audit

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/lalternativefabrique/eventkit/pkg/consumer"
	"github.com/nats-io/nats.go"

	"github.com/lalternative/packages/go/audit/domain"
	"github.com/lalternative/packages/go/audit/infrastructure"
)

type (
	Entry  = domain.Entry
	Filter = domain.Filter
	Store  = domain.Store
)

const (
	HeaderAudit        = domain.HeaderAudit
	HeaderOrganization = domain.HeaderOrganization
	HeaderActor        = domain.HeaderActor
	HeaderObject       = domain.HeaderObject
	HeaderDetail       = domain.HeaderDetail
	System             = domain.System
)

const (
	defaultLimit = 50
	maxLimit     = 200
)

var ErrForbidden = errors.New("audit: not a manager of this organization")

// Reader is who reads a journal, as the host decided: the organization they
// manage and themselves as the actor of the read.
type Reader struct {
	Organization string
	Person       string
}

type Service struct {
	store Store
	now   func() time.Time
}

// Start keeps the journal in the host's Postgres database, whose migrations
// carry migrations/ of this package.
func Start(pool *pgxpool.Pool) *Service { return New(infrastructure.NewPostgres(pool), time.Now) }

func New(store Store, now func() time.Time) *Service { return &Service{store: store, now: now} }

// Record journals the entry an event asks for, once per event id.
func (s *Service) Record(ctx context.Context, subject string, headers domain.Headers, data []byte) (bool, error) {
	e, marked, err := domain.FromMessage(subject, headers, data, s.now())
	if err != nil || !marked {
		return false, err
	}
	_, written, err := s.store.Append(ctx, e)
	return written, err
}

type Page struct {
	Entries []Entry
	Next    int64
}

// Read lists a journal for its reader and journals the read itself.
func (s *Service) Read(ctx context.Context, r Reader, f Filter) (Page, error) {
	if r.Organization == "" || r.Person == "" {
		return Page{}, ErrForbidden
	}
	f.Organization = r.Organization
	if f.Limit <= 0 || f.Limit > maxLimit {
		f.Limit = defaultLimit
	}
	entries, err := s.store.List(ctx, f)
	if err != nil {
		return Page{}, err
	}
	if _, _, err := s.store.Append(ctx, Entry{
		ID: uuid.NewString(), Organization: r.Organization, Actor: r.Person,
		Action: "audit.read", Object: "organization/" + r.Organization, At: s.now(),
	}); err != nil {
		return Page{}, err
	}
	page := Page{Entries: entries}
	if len(entries) == f.Limit {
		page.Next = entries[len(entries)-1].Seq
	}
	return page, nil
}

// Verify names the first entry of the organization's chain that no longer
// holds; "" when it all verifies.
func (s *Service) Verify(ctx context.Context, r Reader) (string, error) {
	if r.Organization == "" || r.Person == "" {
		return "", ErrForbidden
	}
	chain, err := s.store.Chain(ctx, r.Organization)
	if err != nil {
		return "", err
	}
	return domain.Broken(chain), nil
}

// Recorder is the durable consumer that feeds the journal from the subjects
// the host names. An event without the journal's mark is acknowledged and
// left alone.
type Recorder struct {
	service *Service
	name    string
	subject string
}

var _ consumer.EventHandler = (*Recorder)(nil)

func (s *Service) Recorder(name, subject string) *Recorder {
	return &Recorder{service: s, name: name, subject: subject}
}

func (r *Recorder) Name() string        { return r.name }
func (r *Recorder) Subject() string     { return r.subject }
func (r *Recorder) DurableName() string { return r.name }
func (r *Recorder) MaxDeliver() int     { return 10 }

func (r *Recorder) Handle(ctx context.Context, msg *nats.Msg) error {
	_, err := r.service.Record(ctx, msg.Subject, msg.Header, msg.Data)
	if errors.Is(err, domain.ErrInvalid) {
		return consumer.Permanent(fmt.Errorf("journal %s: %w", msg.Subject, err))
	}
	return err
}
