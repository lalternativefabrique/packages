package organization

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/google/uuid"
)

func TestSecurityAsksAsTheManagerAndPassesARefusalOn(t *testing.T) {
	org := uuid.New()
	var asked string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		asked = r.URL.Path + "?" + r.URL.RawQuery
		if r.URL.Query().Get("as") == "lea" {
			w.WriteHeader(http.StatusForbidden)
			_, _ = w.Write([]byte(`{"message":"forbidden"}`))
			return
		}
		_, _ = w.Write([]byte(`[{"identity_id":"ana","factors":["totp"],"protected":true},{"identity_id":"zoe","factors":[],"protected":false,"unknown":true}]`))
	}))
	defer srv.Close()
	c := New(srv.URL, staticToken("tok"), nil)

	got, err := c.Security(context.Background(), org, "ana")
	if err != nil || len(got) != 2 || !got[0].Protected || got[0].Factors[0] != "totp" || !got[1].Unknown {
		t.Fatalf("security %+v %v", got, err)
	}
	if asked != "/api/v1/machine/organizations/"+org.String()+"/security?as=ana" {
		t.Fatalf("asked %s", asked)
	}
	if _, err := c.Security(context.Background(), org, "lea"); !errors.Is(err, ErrForbidden) {
		t.Fatalf("a collaborator's refusal: %v", err)
	}
}
