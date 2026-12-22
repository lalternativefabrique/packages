package organization

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/google/uuid"
)

func TestAnInvitationCarriesANameAndTeams(t *testing.T) {
	org, desk, sport, role := uuid.New(), uuid.New(), uuid.New(), uuid.New()
	var bodies []string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		bodies = append(bodies, string(body))
		w.WriteHeader(http.StatusCreated)
		_ = json.NewEncoder(w).Encode(map[string]any{"token": "secret", "invitation": map[string]any{
			"id": uuid.New(), "organization_id": org, "email": "max@x.fr", "name": "Max", "role": "collaborator",
			"teams": []map[string]any{{"team_id": desk, "team": "Desk", "role_id": role, "role": "Reporter"}, {"team_id": sport, "team": "Sport", "role": ""}},
		}})
	}))
	defer srv.Close()
	c := New(srv.URL, staticToken("tok"), nil)

	inv, token, err := c.InvitePerson(context.Background(), org, "ana", Invitee{Email: "max@x.fr", Name: "Max", Role: RoleCollaborator,
		Teams: []InvitedTeam{{TeamID: desk, RoleID: &role}, {TeamID: sport}}})
	if err != nil || token != "secret" || inv.Name != "Max" || len(inv.Teams) != 2 {
		t.Fatalf("%+v %q %v", inv, token, err)
	}
	if got := inv.Teams[0]; got.TeamID != desk || *got.RoleID != role || got.Team != "Desk" || got.Role != "Reporter" {
		t.Fatalf("first team %+v", got)
	}
	if inv.Teams[1].RoleID != nil {
		t.Fatalf("second team %+v", inv.Teams[1])
	}
	if _, _, err := c.Invite(context.Background(), org, "ana", "max@x.fr", RoleAdmin); err != nil {
		t.Fatal(err)
	}
	want := []string{
		`{"as":"ana","email":"max@x.fr","name":"Max","role":"collaborator","teams":[{"team_id":"` + desk.String() + `","role_id":"` + role.String() + `"},{"team_id":"` + sport.String() + `"}]}`,
		`{"as":"ana","email":"max@x.fr","name":"","role":"admin","teams":[]}`,
	}
	for i, w := range want {
		if bodies[i] != w {
			t.Fatalf("sent %s, want %s", bodies[i], w)
		}
	}
}

func TestARefusedInvitationSaysWhy(t *testing.T) {
	for _, want := range []error{ErrUnknownTeam, ErrTeamNamedTwice, ErrInvalidPersonName} {
		body, _ := json.Marshal(map[string]string{"message": want.Error()})
		if got := answerError(http.StatusUnprocessableEntity, body); !errors.Is(got, want) {
			t.Fatalf("%v came back as %v", want, got)
		}
	}
}
