package organization

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"
	"time"

	"github.com/google/uuid"
)

type staticToken string

func (s staticToken) Token(context.Context) (string, error) { return string(s), nil }

func TestMembershipIsReadOnceThenReused(t *testing.T) {
	org := uuid.New()
	var calls atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		if r.Header.Get("Authorization") != "Bearer tok" {
			t.Errorf("authorization %q", r.Header.Get("Authorization"))
		}
		switch r.URL.Path {
		case "/api/v1/machine/organizations/memberships/ana":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"organization": map[string]string{"id": org.String(), "name": "Northwind"},
				"role":         "collaborator", "allowed": []string{"member_of"},
			})
		case "/api/v1/machine/organizations/memberships/nobody":
			w.WriteHeader(http.StatusNotFound)
			_, _ = w.Write([]byte(`{"message":"the person belongs to no organization"}`))
		default:
			t.Errorf("unexpected %s", r.URL.Path)
		}
	}))
	defer srv.Close()
	c := New(srv.URL, staticToken("tok"), nil)

	m, err := c.Membership(context.Background(), "ana")
	if err != nil || m.Organization.ID != org || !m.IsMember() || m.ManagesProducts() {
		t.Fatalf("membership %+v %v", m, err)
	}
	if _, err := c.Membership(context.Background(), "ana"); err != nil {
		t.Fatal(err)
	}
	if _, err := c.Membership(context.Background(), "nobody"); !errors.Is(err, ErrNoOrganization) {
		t.Fatalf("nobody: %v", err)
	}
	if _, err := c.Membership(context.Background(), "nobody"); !errors.Is(err, ErrNoOrganization) {
		t.Fatalf("nobody again: %v", err)
	}
	if calls.Load() != 2 {
		t.Fatalf("calls %d, want 2", calls.Load())
	}

	c.now = func() time.Time { return time.Now().Add(CacheTTL + time.Second) }
	if _, err := c.Membership(context.Background(), "ana"); err != nil || calls.Load() != 3 {
		t.Fatalf("expired cache: calls %d %v", calls.Load(), err)
	}
}

func TestErrorsComeBackAsTheirSentinels(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/api/v1/machine/organizations/invitations/tok/acceptance":
			w.WriteHeader(http.StatusForbidden)
			_, _ = w.Write([]byte(`{"message":"the invitation is for another email"}`))
		default:
			w.WriteHeader(http.StatusBadGateway)
		}
	}))
	defer srv.Close()
	c := New(srv.URL, staticToken("tok"), nil)
	if _, err := c.Accept(context.Background(), "tok", Person{IdentityID: "eve"}); !errors.Is(err, ErrEmailMismatch) {
		t.Fatalf("accept: %v", err)
	}
	if _, err := c.Members(context.Background(), uuid.New(), "ana"); !errors.Is(err, ErrUnavailable) {
		t.Fatalf("a gateway error is unavailability, not a refusal: %v", err)
	}
}

func TestDecideSpeaksAuthZEN(t *testing.T) {
	org := uuid.New()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var req struct {
			Subject  map[string]string `json:"subject"`
			Action   map[string]string `json:"action"`
			Resource map[string]string `json:"resource"`
		}
		_ = json.NewDecoder(r.Body).Decode(&req)
		ok := r.URL.Path == "/api/v1/machine/access/v1/evaluation" &&
			req.Subject["type"] == "user" && req.Subject["id"] == "ana" &&
			req.Action["name"] == "manage_team" &&
			req.Resource["type"] == "urbangate:organization" && req.Resource["id"] == org.String()
		_ = json.NewEncoder(w).Encode(map[string]bool{"decision": ok})
	}))
	defer srv.Close()
	allowed, err := New(srv.URL, staticToken("tok"), nil).Decide(context.Background(), "ana", ActionManageTeam, org)
	if err != nil || !allowed {
		t.Fatalf("decide: %v %v", allowed, err)
	}
}

func TestFoundRenameAndInvitedReachTheirRoutes(t *testing.T) {
	org := uuid.New()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.Method + " " + r.URL.Path {
		case "POST /api/v1/machine/organizations/foundings":
			var body map[string]string
			_ = json.NewDecoder(r.Body).Decode(&body)
			_ = json.NewEncoder(w).Encode(map[string]any{
				"organization": map[string]string{"id": org.String(), "name": body["organization"]},
				"role":         "owner", "allowed": []string{"member_of", "manage_team"},
			})
		case "PATCH /api/v1/machine/organizations/" + org.String():
			_ = json.NewEncoder(w).Encode(map[string]string{"id": org.String(), "name": "Nouveau"})
		case "GET /api/v1/machine/organizations/invitations":
			_ = json.NewEncoder(w).Encode(map[string]bool{"invited": r.URL.Query().Get("email") == "lea@x.fr"})
		default:
			t.Errorf("unexpected %s %s", r.Method, r.URL.Path)
		}
	}))
	defer srv.Close()
	c := New(srv.URL, staticToken("tok"), nil)
	ctx := context.Background()

	m, err := c.Found(ctx, Person{IdentityID: "ana"}, "Fournil")
	if err != nil || m.Organization.Name != "Fournil" || !m.ManagesTeam() {
		t.Fatalf("found %+v %v", m, err)
	}
	o, err := c.Rename(ctx, org, "ana", "Nouveau")
	if err != nil || o.Name != "Nouveau" {
		t.Fatalf("rename %+v %v", o, err)
	}
	if _, ok := c.cache["ana"]; ok {
		t.Fatal("membership kept under the old name")
	}
	if invited, err := c.Invited(ctx, "lea@x.fr"); err != nil || !invited {
		t.Fatalf("invited %v %v", invited, err)
	}
}
