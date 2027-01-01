// Package alliag tells Alliag what happens in a person's life with an app:
// sign-up, purchase, subscription, erasure. It runs on the app's server,
// whatever signs its people in.
package alliag

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"
)

const DefaultURL = "https://api.alliag.fr"

type Config struct {
	// APIKey is the app's secret key, made in Alliag.
	APIKey string
	// URL is DefaultURL when empty.
	URL string
	// HTTPClient defaults to one with a 5-second timeout.
	HTTPClient *http.Client
	// Retries is how many times a call Alliag could not answer is sent again:
	// 3 when zero, none when negative.
	Retries int
}

type Client struct {
	key, base string
	http      *http.Client
	retries   int
	now       func() time.Time
	wait      func(context.Context, time.Duration) error
}

var (
	ErrNoKey    = errors.New("alliag: no APIKey")
	ErrNoPerson = errors.New("alliag: no PersonID")
	ErrNoEvent  = errors.New("alliag: a subscription event needs an EventID")
)

func New(cfg Config) (*Client, error) {
	if cfg.APIKey == "" {
		return nil, ErrNoKey
	}
	if cfg.URL == "" {
		cfg.URL = DefaultURL
	}
	if cfg.HTTPClient == nil {
		cfg.HTTPClient = &http.Client{Timeout: 5 * time.Second}
	}
	if cfg.Retries == 0 {
		cfg.Retries = 3
	}
	return &Client{key: cfg.APIKey, base: strings.TrimRight(cfg.URL, "/"), http: cfg.HTTPClient, retries: max(cfg.Retries, 0),
		now: func() time.Time { return time.Now().UTC() }, wait: sleep}, nil
}

// Event is what every moment says: who, and when.
type Event struct {
	// EventID makes the same event sent twice count once.
	EventID string `json:"event_id"`
	// OccurredAt is now when zero.
	OccurredAt time.Time `json:"occurred_at"`
	// PersonID is the app's own id for the person, always the same.
	PersonID string `json:"person_id"`
	Email    string `json:"email,omitempty"`
	Name     string `json:"name,omitempty"`
}

type SignedUp struct {
	Event
	// Source is the site or the campaign the person comes from.
	Source string `json:"source,omitempty"`
}

type Activated struct {
	Event
	// Trigger is what the person did the first time the app was of use to them.
	Trigger string `json:"trigger"`
}

type Purchased struct {
	Event
	// PurchaseID is the app's order number.
	PurchaseID  string `json:"purchase_id"`
	AmountCents int64  `json:"amount_cents"`
	Currency    string `json:"currency"`
	Label       string `json:"label,omitempty"`
}

// Tracked is a moment the app names itself.
type Tracked struct {
	Event
	// Moment shows as is in the person's history; 80 characters at most.
	Moment string `json:"moment"`
}

type Interval string

const (
	Monthly Interval = "month"
	Yearly  Interval = "year"
)

// Subscription needs an EventID: the payment provider's, so a webhook
// received twice counts once.
type Subscription struct {
	Event
	SubscriptionID string `json:"subscription_id"`
	// AmountCents is the price of one Interval.
	AmountCents int64    `json:"amount_cents"`
	Currency    string   `json:"currency"`
	Interval    Interval `json:"interval"`
}

type Canceled struct {
	Subscription
	// EffectiveAt is when the access ends; at once when nil.
	EffectiveAt       *time.Time `json:"effective_at,omitempty"`
	CancelAtPeriodEnd bool       `json:"cancel_at_period_end,omitempty"`
}

// Status is what Alliag did with an accepted event.
type Status string

const (
	Recorded  Status = "recorded"
	Duplicate Status = "duplicate"
	// Forgotten: the person was erased, nothing is kept.
	Forgotten Status = "forgotten"
)

// Error is Alliag's refusal.
type Error struct {
	Status int
	Reason string
}

func (e *Error) Error() string { return fmt.Sprintf("alliag: %d %s", e.Status, e.Reason) }

// Temporary tells whether sending the same thing later may work.
func (e *Error) Temporary() bool {
	return e.Status == http.StatusTooManyRequests || e.Status >= 500
}

func (c *Client) SignedUp(ctx context.Context, e SignedUp) (Status, error) {
	e.Event = c.fill(e.Event, "signed-up-"+e.PersonID)
	return c.tell(ctx, "account.signed_up", e)
}

func (c *Client) Activated(ctx context.Context, e Activated) (Status, error) {
	e.Event = c.fill(e.Event, "activated-"+e.PersonID)
	return c.tell(ctx, "account.activated", e)
}

func (c *Client) Purchased(ctx context.Context, e Purchased) (Status, error) {
	e.Event = c.fill(e.Event, "purchased-"+e.PurchaseID)
	return c.tell(ctx, "purchase.completed", e)
}

func (c *Client) Subscribed(ctx context.Context, e Subscription) (Status, error) {
	return c.billing(ctx, "subscription.activated", Canceled{Subscription: e})
}

func (c *Client) Renewed(ctx context.Context, e Subscription) (Status, error) {
	return c.billing(ctx, "subscription.renewed", Canceled{Subscription: e})
}

func (c *Client) PaymentFailed(ctx context.Context, e Subscription) (Status, error) {
	return c.billing(ctx, "subscription.past_due", Canceled{Subscription: e})
}

func (c *Client) Canceled(ctx context.Context, e Canceled) (Status, error) {
	return c.billing(ctx, "subscription.canceled", e)
}

// Track tells a moment of the app's own. It shows in the person's history and
// changes neither their stage nor a figure. Without an EventID, each call is
// a new moment.
func (c *Client) Track(ctx context.Context, e Tracked) (Status, error) {
	e.Event = c.fill(e.Event, rand.Text())
	return c.tell(ctx, "person.tracked", e)
}

// Forget erases the person from this app in Alliag, for good.
func (c *Client) Forget(ctx context.Context, personID string) (Status, error) {
	if personID == "" {
		return "", ErrNoPerson
	}
	return c.send(ctx, http.MethodDelete, "/v1/people/"+url.PathEscape(personID), nil)
}

func (c *Client) fill(e Event, id string) Event {
	if e.EventID == "" {
		e.EventID = id
	}
	if e.OccurredAt.IsZero() {
		e.OccurredAt = c.now()
	}
	return e
}

func (c *Client) billing(ctx context.Context, name string, e Canceled) (Status, error) {
	if e.EventID == "" {
		return "", ErrNoEvent
	}
	e.Event = c.fill(e.Event, "")
	return c.tell(ctx, name, e)
}

func (c *Client) tell(ctx context.Context, name string, e any) (Status, error) {
	body, err := json.Marshal(e)
	if err != nil {
		return "", fmt.Errorf("alliag: %w", err)
	}
	return c.send(ctx, http.MethodPost, "/v1/events/"+name, body)
}

func (c *Client) send(ctx context.Context, method, path string, body []byte) (Status, error) {
	for attempt := 0; ; attempt++ {
		status, err := c.once(ctx, method, path, body)
		var refused *Error
		if err == nil || attempt >= c.retries || errors.As(err, &refused) && !refused.Temporary() {
			return status, err
		}
		if stopped := c.wait(ctx, 200*time.Millisecond<<attempt); stopped != nil {
			return "", errors.Join(stopped, err)
		}
	}
}

func (c *Client) once(ctx context.Context, method, path string, body []byte) (Status, error) {
	req, err := http.NewRequestWithContext(ctx, method, c.base+path, bytes.NewReader(body))
	if err != nil {
		return "", fmt.Errorf("alliag: %w", err)
	}
	req.Header.Set("Authorization", "Bearer "+c.key)
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	res, err := c.http.Do(req)
	if err != nil {
		return "", fmt.Errorf("alliag: %w", err)
	}
	defer func() { _ = res.Body.Close() }()
	var answer struct {
		Status Status `json:"status"`
		Error  string `json:"error"`
	}
	decoded := json.NewDecoder(io.LimitReader(res.Body, 1<<16)).Decode(&answer)
	if res.StatusCode/100 != 2 {
		return "", &Error{Status: res.StatusCode, Reason: answer.Error}
	}
	if decoded != nil || answer.Status == "" {
		return "", &Error{Status: res.StatusCode, Reason: "unexpected answer"}
	}
	return answer.Status, nil
}

func sleep(ctx context.Context, d time.Duration) error {
	t := time.NewTimer(d)
	defer t.Stop()
	select {
	case <-ctx.Done():
		return ctx.Err()
	case <-t.C:
		return nil
	}
}
