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

func answering(t *testing.T, status int, body any, seen *[]string) *Client {
	t.Helper()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		raw, _ := io.ReadAll(r.Body)
		*seen = append(*seen, r.Method+" "+r.URL.Path+" "+string(raw))
		w.WriteHeader(status)
		_ = json.NewEncoder(w).Encode(body)
	}))
	t.Cleanup(srv.Close)
	return New(srv.URL, staticToken("tok"), nil)
}

func TestABusinessAccountIsOpenedAndRead(t *testing.T) {
	var seen []string
	c := answering(t, http.StatusCreated, map[string]string{"identity_id": "i-1", "status": "open"}, &seen)
	opened, err := c.OpenBusinessAccount(context.Background(), "paul@salon.fr", "Paul")
	if err != nil || opened.IdentityID != "i-1" || opened.Closed {
		t.Fatalf("%+v %v", opened, err)
	}
	if want := `POST /api/v1/machine/business-accounts {"email":"paul@salon.fr","name":"Paul"}`; seen[0] != want {
		t.Fatalf("sent %s", seen[0])
	}
	if _, business, err := c.BusinessAccountOf(context.Background(), "i-1"); err != nil || !business {
		t.Fatalf("read %v %v", business, err)
	}
}

func TestAPersonalAccountIsNoBusinessAccount(t *testing.T) {
	var seen []string
	c := answering(t, http.StatusNotFound, map[string]string{"message": "no such business account"}, &seen)
	if _, business, err := c.BusinessAccountOf(context.Background(), "i-1"); err != nil || business {
		t.Fatalf("%v %v", business, err)
	}
}

func TestEveryRefusalOfABusinessAccountIsKnown(t *testing.T) {
	for want, status := range map[error]int{
		ErrAddressPersonal: http.StatusConflict, ErrAccountClosed: http.StatusConflict, ErrInvalidAddress: http.StatusUnprocessableEntity,
	} {
		var seen []string
		c := answering(t, status, map[string]string{"message": want.Error()}, &seen)
		if _, err := c.OpenBusinessAccount(context.Background(), "x", ""); !errors.Is(err, want) {
			t.Fatalf("%v came back as %v", want, err)
		}
	}
}

func TestBusinessOnlyTravelsWithFoundingsAndAcceptances(t *testing.T) {
	var seen []string
	refusal := map[string]string{"message": ErrPersonalAccount.Error()}
	c := answering(t, http.StatusForbidden, refusal, &seen).BusinessOnly()
	if _, err := c.Found(context.Background(), Person{IdentityID: "i-1"}, "Salon"); !errors.Is(err, ErrPersonalAccount) {
		t.Fatal(err)
	}
	if _, err := c.Accept(context.Background(), "tok", Person{IdentityID: "i-1"}); !errors.Is(err, ErrPersonalAccount) {
		t.Fatal(err)
	}
	for _, s := range seen {
		if !strings.Contains(s, `"business_only":true`) {
			t.Fatalf("sent %s", s)
		}
	}
	seen = nil
	plain := answering(t, http.StatusOK, map[string]any{"organization": map[string]any{"id": uuid.New()}}, &seen)
	if _, err := plain.Found(context.Background(), Person{IdentityID: "i-1"}, ""); err != nil || strings.Contains(seen[0], "business_only") {
		t.Fatalf("sent %v, %v", seen, err)
	}
}
