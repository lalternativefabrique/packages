package lifecycle

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"reflect"
	"strings"
	"testing"
	"time"

	sdk "github.com/lalternative/packages/alliag/sdk-go"
	lungor "github.com/lalternative/packages/lungor/sdk-go"
	"github.com/lalternativefabrique/eventkit/pkg/consumer"
	"github.com/nats-io/nats.go"
	"github.com/nats-io/nats.go/jetstream"
)

type sent struct {
	route string
	body  map[string]any
}

func lifecycle(t *testing.T, answer int) (*Lifecycle, chan sent) {
	t.Helper()
	got := make(chan sent, 16)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		s := sent{route: r.Method + " " + r.URL.Path}
		_ = json.NewDecoder(r.Body).Decode(&s.body)
		got <- s
		w.WriteHeader(answer)
		_, _ = w.Write([]byte(`{"status":"recorded"}`))
	}))
	t.Cleanup(srv.Close)
	client, err := sdk.New(sdk.Config{APIKey: "k", URL: srv.URL, Retries: -1})
	if err != nil {
		t.Fatal(err)
	}
	return &Lifecycle{cfg: Config{Client: client,
		Person: func(_ context.Context, billingID string) (Person, error) {
			if billingID != "local-1" {
				return Person{}, ErrNobody
			}
			return Person{ID: "p1", Email: "ada@example.com"}, nil
		},
		Plans: func(context.Context) (lungor.Plans, error) {
			return lungor.Plans{{Code: "pro", Amount: 900, Currency: "EUR", Interval: "month", IntervalCount: 1}}, nil
		}}}, got
}

func delivery(kind, who, more string) lungor.Delivery {
	return lungor.Delivery{Type: kind, SourceEventID: "evt-1", Payload: []byte(
		`{"data":{"SubscriptionID":"s1","ExternalUserID":"` + who + `","ProductCode":"pro","OccurredAt":"2027-01-01T10:00:00Z"` + more + `}}`)}
}

func billing(l *Lifecycle, d lungor.Delivery) error {
	data, _ := json.Marshal(d)
	h := &handler[lungor.Delivery]{"b", subjectBilling, maxTries, l.tellBilling}
	return h.Handle(context.Background(), &nats.Msg{Data: data})
}

func TestASubscriptionIsToldUnderThePersonWithItsPrice(t *testing.T) {
	for kind, name := range map[string]string{
		lungor.EventSubscriptionActivated: "subscription.activated",
		lungor.EventSubscriptionRenewed:   "subscription.renewed",
		lungor.EventSubscriptionPastDue:   "subscription.past_due",
	} {
		l, got := lifecycle(t, http.StatusAccepted)
		if err := billing(l, delivery(kind, "local-1", "")); err != nil {
			t.Fatal(err)
		}
		want := sent{"POST /v1/events/" + name, map[string]any{"event_id": "evt-1", "occurred_at": "2027-01-01T10:00:00Z", "person_id": "p1",
			"email": "ada@example.com", "subscription_id": "s1", "amount_cents": 900.0, "currency": "EUR", "interval": "month"}}
		if s := <-got; !reflect.DeepEqual(s, want) {
			t.Errorf("sent %+v", s)
		}
	}
}

func TestTheLaunchPriceIsWhatThePersonPays(t *testing.T) {
	l, got := lifecycle(t, http.StatusAccepted)
	if err := billing(l, delivery(lungor.EventSubscriptionActivated, "local-1", `,"IntroAmountCents":400`)); err != nil {
		t.Fatal(err)
	}
	if s := <-got; s.body["amount_cents"] != 400.0 {
		t.Fatalf("sent %+v", s)
	}
}

func TestACancellationSaysWhenTheAccessEnds(t *testing.T) {
	l, got := lifecycle(t, http.StatusAccepted)
	if err := billing(l, delivery(lungor.EventSubscriptionCanceled, "local-1", `,"EffectiveAt":"2027-01-31T10:00:00Z","CancelAtPeriodEnd":true`)); err != nil {
		t.Fatal(err)
	}
	if s := <-got; s.body["effective_at"] != "2027-01-31T10:00:00Z" || s.body["cancel_at_period_end"] != true {
		t.Fatalf("sent %+v", s)
	}
}

func TestOnlyWhatMayPassLaterIsTriedAgain(t *testing.T) {
	away, _ := lifecycle(t, http.StatusServiceUnavailable)
	if err := billing(away, delivery(lungor.EventSubscriptionRenewed, "local-1", "")); err == nil || errors.Is(err, consumer.ErrPermanent) {
		t.Errorf("an unreachable Alliag lost the event: %v", err)
	}
	refused, _ := lifecycle(t, http.StatusUnprocessableEntity)
	if err := billing(refused, delivery(lungor.EventSubscriptionRenewed, "local-1", "")); !errors.Is(err, consumer.ErrPermanent) {
		t.Errorf("a refusal is tried again: %v", err)
	}
	nobody, _ := lifecycle(t, http.StatusAccepted)
	if err := billing(nobody, delivery(lungor.EventSubscriptionRenewed, "gone", "")); !errors.Is(err, consumer.ErrPermanent) {
		t.Errorf("someone who is gone is looked for again: %v", err)
	}
}

func TestARefusedKeyLosesNothing(t *testing.T) {
	for _, status := range []int{http.StatusUnauthorized, http.StatusForbidden} {
		l, _ := lifecycle(t, status)
		if err := billing(l, delivery(lungor.EventSubscriptionRenewed, "local-1", "")); err == nil || errors.Is(err, consumer.ErrPermanent) {
			t.Errorf("a payment is lost on %d: %v", status, err)
		}
	}
}

func TestAnErasureStaysQueuedUntilDone(t *testing.T) {
	asked, _ := json.Marshal(departure{ID: "p1", At: time.Now().Add(-50 * time.Hour)})
	for _, status := range []int{http.StatusUnauthorized, http.StatusForbidden, http.StatusUnprocessableEntity, http.StatusServiceUnavailable} {
		l, _ := lifecycle(t, status)
		h := &handler[departure]{"l", subjectLeft, untilTold, l.tellLeft}
		if err := h.Handle(t.Context(), &nats.Msg{Data: asked}); err == nil || errors.Is(err, consumer.ErrPermanent) || !strings.Contains(err.Error(), "p1 asked to be erased 50h0m0s ago") {
			t.Errorf("an erasure is lost on %d: %v", status, err)
		}
		if h.MaxDeliver() != -1 {
			t.Errorf("an erasure is given up after %d tries", h.MaxDeliver())
		}
	}
}

func TestPricesAreBroughtBackToAMonthOrAYear(t *testing.T) {
	for _, c := range []struct {
		interval string
		count    int
		cents    int64
		as       sdk.Interval
	}{{"month", 1, 1200, sdk.Monthly}, {"month", 3, 400, sdk.Monthly}, {"year", 1, 1200, sdk.Yearly}, {"year", 2, 50, sdk.Monthly}} {
		if cents, as := price(1200, lungor.Plan{Interval: c.interval, IntervalCount: c.count}); cents != c.cents || as != c.as {
			t.Errorf("every %d %s: %d a %s", c.count, c.interval, cents, as)
		}
	}
}

func TestWhatIsQueuedReachesAlliagOnce(t *testing.T) {
	url := os.Getenv("TEST_NATS_URL")
	if url == "" {
		t.Skip("TEST_NATS_URL unset")
	}
	nc, err := nats.Connect(url)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(nc.Close)
	js, err := jetstream.New(nc)
	if err != nil {
		t.Fatal(err)
	}
	_ = js.DeleteStream(t.Context(), Stream)
	fake, got := lifecycle(t, http.StatusAccepted)
	fake.cfg.JS = js
	l, err := New(fake.cfg)
	if err != nil {
		t.Fatal(err)
	}
	l.Run(t.Context(), nc)
	joined := time.Date(2026, 3, 4, 5, 6, 7, 0, time.UTC)
	ada := Person{ID: "p1", Email: "ada@example.com", Name: "Ada", Joined: joined}
	for tries := 0; l.SignedUp(t.Context(), ada) != nil; tries++ {
		if tries == 50 {
			t.Fatal("the queue is never declared")
		}
		time.Sleep(100 * time.Millisecond)
	}
	for range 2 {
		if err := l.Delivery(t.Context(), delivery(lungor.EventSubscriptionActivated, "local-1", "")); err != nil {
			t.Fatal(err)
		}
	}
	if err := l.Delivery(t.Context(), delivery(lungor.EventEntitlementChanged, "local-1", "")); err != nil {
		t.Fatal(err)
	}
	if err := l.Left(t.Context(), "p2"); err != nil {
		t.Fatal(err)
	}

	want := map[string]bool{"POST /v1/events/account.signed_up": true, "POST /v1/events/subscription.activated": true, "DELETE /v1/people/p2": true}
	deadline := time.After(20 * time.Second)
	for len(want) > 0 {
		select {
		case s := <-got:
			if !want[s.route] {
				t.Fatalf("unexpected or repeated %+v", s)
			}
			if at := s.body["occurred_at"]; s.route == "POST /v1/events/account.signed_up" && at != joined.Format(time.RFC3339) {
				t.Errorf("signed up on %v", at)
			}
			delete(want, s.route)
		case <-deadline:
			t.Fatalf("never told %v", want)
		}
	}
	select {
	case s := <-got:
		t.Fatalf("told again %+v", s)
	case <-time.After(time.Second):
	}
}
