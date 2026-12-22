package organization

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/google/uuid"
)

func TestTeamRolesReachTheirRoutes(t *testing.T) {
	org, team, role, other := uuid.New(), uuid.New(), uuid.New(), uuid.New()
	base := "/api/v1/machine/organizations/" + org.String()
	roles := base + "/team-roles"
	var seen []string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		seen = append(seen, strings.TrimSpace(r.Method+" "+r.URL.String()+" "+string(body)))
		switch {
		case r.Method == http.MethodGet && r.URL.Path == roles:
			_ = json.NewEncoder(w).Encode([]map[string]any{{"id": role, "name": "Correction", "people": 2}})
		case r.Method == http.MethodGet:
			_ = json.NewEncoder(w).Encode([]map[string]any{{"id": team, "name": "Desk",
				"members": []map[string]any{{"identity_id": "lea", "role_id": role, "role": "Correction"}, {"identity_id": "max", "role": ""}}}})
		case r.Method == http.MethodPost:
			w.WriteHeader(http.StatusCreated)
			_ = json.NewEncoder(w).Encode(map[string]any{"id": role, "name": "Correction", "people": 0})
		default:
			w.WriteHeader(http.StatusNoContent)
		}
	}))
	defer srv.Close()
	c := New(srv.URL, staticToken("tok"), nil)
	ctx := context.Background()

	list, err := c.TeamRoles(ctx, org, "ana")
	if err != nil || len(list) != 1 || list[0] != (TeamRole{ID: role, Name: "Correction", People: 2}) {
		t.Fatalf("roles %+v %v", list, err)
	}
	teams, err := c.Teams(ctx, org, "ana")
	if err != nil || *teams[0].Members[0].RoleID != role || teams[0].Members[1].RoleID != nil {
		t.Fatalf("teams %+v %v", teams, err)
	}
	if added, err := c.AddTeamRole(ctx, org, "ana", "Correction"); err != nil || added.ID != role {
		t.Fatalf("added %+v %v", added, err)
	}
	for _, err := range []error{
		c.RenameTeamRole(ctx, org, role, "ana", "Relecture"),
		c.DeleteTeamRole(ctx, org, role, "ana", nil),
		c.DeleteTeamRole(ctx, org, role, "ana", &other),
		c.PutTeamMemberRole(ctx, org, team, "ana", "lea", &role),
		c.PutTeamMemberRole(ctx, org, team, "ana", "lea", nil),
	} {
		if err != nil {
			t.Fatal(err)
		}
	}
	member := "PUT " + base + "/teams/" + team.String() + "/members/lea "
	want := []string{
		"GET " + roles + "?as=ana",
		"GET " + base + "/teams?as=ana",
		"POST " + roles + ` {"as":"ana","name":"Correction"}`,
		"PATCH " + roles + "/" + role.String() + ` {"as":"ana","name":"Relecture"}`,
		"DELETE " + roles + "/" + role.String() + "?as=ana",
		"DELETE " + roles + "/" + role.String() + "?as=ana&replacement=" + other.String(),
		member + `{"as":"ana","role_id":"` + role.String() + `"}`,
		member + `{"as":"ana"}`,
	}
	for i, w := range want {
		if seen[i] != w {
			t.Fatalf("call %d: %q, want %q", i, seen[i], w)
		}
	}
}

func TestTeamRoleRefusalsAreNamed(t *testing.T) {
	for _, want := range []error{ErrInvalidTeamRoleName, ErrTeamRoleTaken, ErrTeamRoleInUse, ErrUnknownTeamRole} {
		raw, _ := json.Marshal(map[string]string{"message": want.Error()})
		if got := answerError(http.StatusConflict, raw); !errors.Is(got, want) {
			t.Fatalf("%v, want %v", got, want)
		}
	}
}
