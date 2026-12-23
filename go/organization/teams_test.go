package organization

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/google/uuid"
)

func TestTeamsReachTheirRoutes(t *testing.T) {
	org, team := uuid.New(), uuid.New()
	base := "/api/v1/machine/organizations/" + org.String() + "/teams"
	var seen []string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var body map[string]string
		_ = json.NewDecoder(r.Body).Decode(&body)
		seen = append(seen, r.Method+" "+r.URL.Path+" as="+r.URL.Query().Get("as")+body["as"]+" "+body["name"]+body["role"])
		switch r.Method + " " + r.URL.Path {
		case "GET " + base:
			_ = json.NewEncoder(w).Encode([]map[string]any{{"id": team, "name": "Desk",
				"members": []map[string]string{{"identity_id": "lea", "role": "correctrice"}}}})
		case "POST " + base:
			if body["name"] == "Desk" {
				w.WriteHeader(http.StatusConflict)
				_, _ = w.Write([]byte(`{"message":"the organization already has a team by that name"}`))
				return
			}
			w.WriteHeader(http.StatusCreated)
			_ = json.NewEncoder(w).Encode(map[string]any{"id": team, "name": body["name"], "members": []any{}})
		case "POST /api/v1/machine/access/v1/evaluation":
			_ = json.NewEncoder(w).Encode(map[string]bool{"decision": true})
		default:
			w.WriteHeader(http.StatusNoContent)
		}
	}))
	defer srv.Close()
	c := New(srv.URL, staticToken("tok"), nil)
	ctx := context.Background()

	teams, err := c.Teams(ctx, org, "ana")
	if err != nil || len(teams) != 1 || !teams[0].Has("lea") || teams[0].Members[0].Role != "correctrice" {
		t.Fatalf("teams %+v %v", teams, err)
	}
	if _, err := c.CreateTeam(ctx, org, "ana", "Desk"); !errors.Is(err, ErrTeamNameTaken) {
		t.Fatalf("a taken name: %v", err)
	}
	created, err := c.CreateTeam(ctx, org, "ana", "Photo")
	if err != nil || created.ID != team || created.Name != "Photo" {
		t.Fatalf("created %+v %v", created, err)
	}
	for _, err := range []error{
		c.RenameTeam(ctx, org, team, "ana", "Iconographie"),
		c.PutTeamMember(ctx, org, team, "ana", "lea", "iconographe"),
		c.RemoveTeamMember(ctx, org, team, "ana", "lea"),
		c.DeleteTeam(ctx, org, team, "ana"),
	} {
		if err != nil {
			t.Fatal(err)
		}
	}
	if in, err := c.InTeam(ctx, "lea", team); err != nil || !in {
		t.Fatalf("in team %v %v", in, err)
	}
	want := []string{
		"GET " + base + " as=ana ",
		"POST " + base + " as=ana Desk",
		"POST " + base + " as=ana Photo",
		"PATCH " + base + "/" + team.String() + " as=ana Iconographie",
		"PUT " + base + "/" + team.String() + "/members/lea as=ana iconographe",
		"DELETE " + base + "/" + team.String() + "/members/lea as=ana ",
		"DELETE " + base + "/" + team.String() + " as=ana ",
	}
	for i, w := range want {
		if seen[i] != w {
			t.Fatalf("call %d: %q, want %q", i, seen[i], w)
		}
	}
}
