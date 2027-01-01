package alliag

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"reflect"
	"testing"
	"time"
)

var at = time.Date(2027, 1, 1, 10, 0, 0, 0, time.UTC)

type sent struct {
	method, path, key string
	body              map[string]any
}

func server(t *testing.T, answers ...int) (*Client, *[]sent) {
	t.Helper()
	got := &[]sent{}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		s := sent{method: r.Method, path: r.URL.EscapedPath(), key: r.Header.Get("Authorization")}
		_ = json.NewDecoder(r.Body).Decode(&s.body)
		*got = append(*got, s)
		if n := len(*got); n <= len(answers) {
			w.WriteHeader(answers[n-1])
			_, _ = w.Write([]byte(`{"error":"why"}`))
			return
		}
		w.WriteHeader(http.StatusAccepted)
		_, _ = w.Write([]byte(`{"status":"recorded"}`))
	}))
	t.Cleanup(srv.Close)
	c, err := New(Config{APIKey: "k", URL: srv.URL + "/"})
	if err != nil {
		t.Fatal(err)
	}
	c.now = func() time.Time { return at }
	c.wait = func(context.Context, time.Duration) error { return nil }
	return c, got
}

func TestASignUpSaysWhoThePersonIs(t *testing.T) {
	c, got := server(t)
	status, err := c.SignedUp(t.Context(), SignedUp{Event: Event{PersonID: "p1", Email: "ada@example.com", Name: "Ada"}})
	if err != nil || status != Recorded {
		t.Fatalf("%q, %v", status, err)
	}
	want := sent{http.MethodPost, "/v1/events/account.signed_up", "Bearer k", map[string]any{
		"event_id": "signed-up-p1", "occurred_at": "2027-01-01T10:00:00Z", "person_id": "p1", "email": "ada@example.com", "name": "Ada"}}
	if !reflect.DeepEqual((*got)[0], want) {
		t.Fatalf("sent %+v", (*got)[0])
	}
}

func TestEachMomentGoesUnderTheNameAlliagKnows(t *testing.T) {
	c, got := server(t)
	ctx, who := t.Context(), Event{PersonID: "p1"}
	sub := Subscription{Event: Event{PersonID: "p1", EventID: "evt_1"}, SubscriptionID: "s1", AmountCents: 900, Currency: "EUR", Interval: Monthly}
	for _, call := range []func() (Status, error){
		func() (Status, error) { return c.Activated(ctx, Activated{Event: who, Trigger: "first_project"}) },
		func() (Status, error) {
			return c.Purchased(ctx, Purchased{Event: who, PurchaseID: "o1", AmountCents: 4900, Currency: "EUR"})
		},
		func() (Status, error) { return c.Subscribed(ctx, sub) },
		func() (Status, error) { return c.Renewed(ctx, sub) },
		func() (Status, error) { return c.PaymentFailed(ctx, sub) },
		func() (Status, error) {
			return c.Canceled(ctx, Canceled{Subscription: sub, EffectiveAt: &at, CancelAtPeriodEnd: true})
		},
	} {
		if _, err := call(); err != nil {
			t.Fatal(err)
		}
	}
	want := [][2]string{{"account.activated", "activated-p1"}, {"purchase.completed", "purchased-o1"}, {"subscription.activated", "evt_1"},
		{"subscription.renewed", "evt_1"}, {"subscription.past_due", "evt_1"}, {"subscription.canceled", "evt_1"}}
	for i, w := range want {
		if s := (*got)[i]; s.path != "/v1/events/"+w[0] || s.body["event_id"] != w[1] {
			t.Errorf("sent %+v, want %v", s, w)
		}
	}
	if last := (*got)[5].body; last["effective_at"] != "2027-01-01T10:00:00Z" || last["amount_cents"] != 900.0 {
		t.Errorf("canceled: %v", last)
	}
}

func TestAMomentKeepsTheNameTheAppGivesItAndMayHappenTwice(t *testing.T) {
	c, got := server(t)
	for range 2 {
		if _, err := c.Track(t.Context(), Tracked{Event: Event{PersonID: "p1"}, Moment: "Domain added"}); err != nil {
			t.Fatal(err)
		}
	}
	first, second := (*got)[0], (*got)[1]
	if first.path != "/v1/events/person.tracked" || first.body["moment"] != "Domain added" || first.body["event_id"] == second.body["event_id"] {
		t.Fatalf("sent %+v", *got)
	}
}

func TestASubscriptionEventNeedsAnID(t *testing.T) {
	c, got := server(t)
	if _, err := c.Renewed(t.Context(), Subscription{Event: Event{PersonID: "p1"}}); !errors.Is(err, ErrNoEvent) || len(*got) != 0 {
		t.Fatalf("%v, %d sent", err, len(*got))
	}
}

func TestWhatAlliagCouldNotAnswerIsSentAgainUnchanged(t *testing.T) {
	c, got := server(t, 503, 429)
	if _, err := c.SignedUp(t.Context(), SignedUp{Event: Event{PersonID: "p1"}}); err != nil {
		t.Fatal(err)
	}
	if len(*got) != 3 || !reflect.DeepEqual((*got)[0], (*got)[2]) {
		t.Fatalf("sent %+v", *got)
	}
}

func TestARefusalIsNotSentAgain(t *testing.T) {
	c, got := server(t, 422)
	var refused *Error
	if _, err := c.SignedUp(t.Context(), SignedUp{}); !errors.As(err, &refused) || refused.Reason != "why" || refused.Temporary() || len(*got) != 1 {
		t.Fatalf("%v, %d sent", err, len(*got))
	}
}

func TestErasingAPersonNamesThemInTheAddress(t *testing.T) {
	c, got := server(t)
	if _, err := c.Forget(t.Context(), "a/b"); err != nil || (*got)[0].method != http.MethodDelete || (*got)[0].path != "/v1/people/a%2Fb" {
		t.Fatalf("%v, %+v", err, *got)
	}
	if _, err := c.Forget(t.Context(), ""); !errors.Is(err, ErrNoPerson) {
		t.Fatal(err)
	}
}
