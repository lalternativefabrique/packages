// Package lifecycle tells Alliag who joins an app, what they pay and who
// leaves. What is told waits in a queue of the app's own JetStream, so an
// unreachable Alliag delays neither an account nor a plan change.
package lifecycle

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"time"

	sdk "github.com/lalternative/packages/alliag/sdk-go"
	lungor "github.com/lalternative/packages/lungor/sdk-go"
	"github.com/lalternativefabrique/eventkit/pkg/consumer"
	"github.com/nats-io/nats.go"
	"github.com/nats-io/nats.go/jetstream"
)

const (
	Stream         = "ALLIAG_LIFECYCLE"
	subjects       = "alliag.lifecycle.>"
	subjectSignUp  = "alliag.lifecycle.signed_up"
	subjectBilling = "alliag.lifecycle.billing"
	subjectLeft    = "alliag.lifecycle.left"
)

// Person is who Alliag knows. ID must be the same in everything an app tells.
type Person struct {
	ID    string `json:"id"`
	Email string `json:"email,omitempty"`
	Name  string `json:"name,omitempty"`
	// Joined is when they opened their account, now when it is unset.
	Joined time.Time `json:"-"`
}

// PersonOf finds who stands behind the id Lungor bills, ErrNobody when no one
// does.
type PersonOf func(ctx context.Context, billingID string) (Person, error)

type Plans func(ctx context.Context) (lungor.Plans, error)

var (
	ErrNobody      = errors.New("alliag: no such person")
	ErrUnknownPlan = errors.New("alliag: the catalogue has no such plan")
)

type Config struct {
	Client *sdk.Client
	JS     jetstream.JetStream
	// Person and Plans are needed by an app Lungor bills for.
	Person PersonOf
	Plans  Plans
	// Consumer carries the logger; the stream and the retries are set here.
	Consumer consumer.Config
}

type Lifecycle struct{ cfg Config }

// New fails on a wrong Config alone: the queue is declared by Run, which tries
// until the server answers, and nothing can be queued before.
func New(cfg Config) (*Lifecycle, error) {
	if cfg.Client == nil || cfg.JS == nil {
		return nil, errors.New("alliag: lifecycle needs a Client and a JetStream")
	}
	c := streamConfig()
	cfg.Consumer.StreamName, cfg.Consumer.StreamSubjects = c.Name, c.Subjects
	cfg.Consumer.StreamStorage, cfg.Consumer.StreamRetention = c.Storage, c.Retention
	cfg.Consumer.BackOff = []time.Duration{time.Minute, 5 * time.Minute, 30 * time.Minute, 2 * time.Hour, 12 * time.Hour}
	return &Lifecycle{cfg: cfg}, nil
}

// streamConfig drops what Alliag was told, since the queue holds names and
// addresses.
func streamConfig() jetstream.StreamConfig {
	return jetstream.StreamConfig{Name: Stream, Subjects: []string{subjects},
		Storage: jetstream.FileStorage, Retention: jetstream.WorkQueuePolicy}
}

type signUp struct {
	Person
	At time.Time `json:"at"`
}

// SignedUp queues a new person. Telling the same person again fills the email
// and the name Alliag misses, without counting a second sign-up.
func (l *Lifecycle) SignedUp(ctx context.Context, p Person) error {
	at := p.Joined
	if at.IsZero() {
		at = time.Now()
	}
	return l.put(ctx, subjectSignUp, "", signUp{Person: p, At: at.UTC()})
}

type departure struct {
	ID string    `json:"id"`
	At time.Time `json:"at"`
}

// Left queues the erasure of a person, under every id Alliag may know them by.
func (l *Lifecycle) Left(ctx context.Context, ids ...string) error {
	for _, id := range ids {
		if err := l.put(ctx, subjectLeft, "", departure{ID: id, At: time.Now().UTC()}); err != nil {
			return err
		}
	}
	return nil
}

// Delivery is a Lungor delivery hook: it queues what is about a subscription
// and passes over the rest.
func (l *Lifecycle) Delivery(ctx context.Context, d lungor.Delivery) error {
	if !aboutMoney(d.Type) {
		return nil
	}
	return l.put(ctx, subjectBilling, d.SourceEventID, d)
}

func (l *Lifecycle) put(ctx context.Context, subject, id string, v any) error {
	data, err := json.Marshal(v)
	if err != nil {
		return err
	}
	var opts []jetstream.PublishOpt
	if id != "" {
		opts = append(opts, jetstream.WithMsgID(subject+":"+id))
	}
	if _, err := l.cfg.JS.Publish(ctx, subject, data, opts...); err != nil {
		return fmt.Errorf("alliag: queue %s: %w", subject, err)
	}
	return nil
}

// Run tells Alliag what is queued until ctx ends.
func (l *Lifecycle) Run(ctx context.Context, nc *nats.Conn) {
	for _, h := range []consumer.EventHandler{
		&handler[signUp]{"alliag-signed-up", subjectSignUp, maxTries, l.tellSignUp},
		&handler[departure]{"alliag-left", subjectLeft, untilTold, l.tellLeft},
		&handler[lungor.Delivery]{"alliag-billing", subjectBilling, maxTries, l.tellBilling},
	} {
		go consumer.Run(ctx, nc, h, l.cfg.Consumer)
	}
}

const (
	// maxTries holds through about three days of an unreachable Alliag.
	maxTries = 12
	// untilTold keeps an erasure queued until Alliag has done it.
	untilTold = -1
)

type handler[T any] struct {
	name, subject string
	tries         int
	tell          func(context.Context, T) error
}

func (h *handler[T]) Name() string        { return h.name }
func (h *handler[T]) Subject() string     { return h.subject }
func (h *handler[T]) DurableName() string { return h.name }

func (h *handler[T]) MaxDeliver() int { return h.tries }

func (h *handler[T]) Handle(ctx context.Context, msg *nats.Msg) error {
	var v T
	if err := json.Unmarshal(msg.Data, &v); err != nil {
		return consumer.Permanent(fmt.Errorf("alliag: decode %s: %w", msg.Subject, err))
	}
	err := h.tell(ctx, v)
	if h.tries != untilTold && hopeless(err) {
		return consumer.Permanent(err)
	}
	return err
}

// hopeless leaves out a refused key: once it is replaced, the same thing goes
// through.
func hopeless(err error) bool {
	var refused *sdk.Error
	if !errors.As(err, &refused) {
		return errors.Is(err, ErrNobody)
	}
	return !refused.Temporary() && refused.Status != http.StatusUnauthorized && refused.Status != http.StatusForbidden
}

func (l *Lifecycle) tellSignUp(ctx context.Context, s signUp) error {
	_, err := l.cfg.Client.SignedUp(ctx, sdk.SignedUp{Event: sdk.Event{PersonID: s.ID, Email: s.Email, Name: s.Name, OccurredAt: s.At}})
	return err
}

func (l *Lifecycle) tellLeft(ctx context.Context, d departure) error {
	if _, err := l.cfg.Client.Forget(ctx, d.ID); err != nil {
		return fmt.Errorf("alliag: %s asked to be erased %s ago and is not yet: %w", d.ID, time.Since(d.At).Round(time.Minute), err)
	}
	return nil
}
