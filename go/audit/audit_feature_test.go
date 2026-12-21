package audit_test

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/cucumber/godog"
	"github.com/labstack/echo/v4"
	"github.com/lalternativefabrique/eventkit/pkg/consumer"
	"github.com/nats-io/nats.go"

	"github.com/lalternative/packages/go/audit"
	"github.com/lalternative/packages/go/audit/domain"
	"github.com/lalternative/packages/go/audit/infrastructure"
)

func TestFeatures(t *testing.T) {
	suite := godog.TestSuite{
		ScenarioInitializer: func(sc *godog.ScenarioContext) { (&world{}).register(sc) },
		Options:             &godog.Options{Format: "pretty", Paths: []string{"audit.feature"}, TestingT: t, Strict: true},
	}
	if suite.Run() != 0 {
		t.Fatal("feature tests failed")
	}
}

type world struct {
	store    *infrastructure.Memory
	service  *audit.Service
	managers map[string]string
	server   *echo.Echo
	err      error
	status   int
	journal  audit.JournalDTO
	verify   audit.VerifyDTO
	clock    time.Time
}

func (w *world) register(sc *godog.ScenarioContext) {
	sc.Before(func(ctx context.Context, _ *godog.Scenario) (context.Context, error) {
		w.store = infrastructure.NewMemory()
		w.clock = time.Date(2026, 12, 21, 9, 0, 0, 0, time.UTC)
		w.service = audit.New(w.store, func() time.Time { w.clock = w.clock.Add(time.Second); return w.clock })
		w.managers = map[string]string{}
		w.server = echo.New()
		readerOf := func(c echo.Context) (audit.Reader, error) {
			person := c.Request().Header.Get("X-Person")
			org, ok := w.managers[person]
			if !ok || org != c.Param("org") {
				return audit.Reader{}, audit.ErrForbidden
			}
			return audit.Reader{Organization: org, Person: person}, nil
		}
		w.server.GET("/organizations/:org/journal", w.service.ReadJournal(readerOf))
		w.server.GET("/organizations/:org/journal/verify", w.service.VerifyJournal(readerOf))
		return ctx, nil
	})
	sc.Step(`^(\w+) manages the organization "([^"]*)"$`, func(person, org string) { w.managers[person] = org })
	sc.Step(`^(\w+) is a member of "([^"]*)" who manages nothing$`, func(string, string) {})
	sc.Step(`^the bus delivers "([^"]*)" with id "([^"]*)" by (\w+) on "([^"]*)" in "([^"]*)"$`, w.delivers)
	sc.Step(`^the bus delivers "([^"]*)" with id "([^"]*)" by (\w+) on "([^"]*)" in "([^"]*)" and a detail of (\d+) characters$`, w.deliversWithDetail)
	sc.Step(`^the bus delivers an unmarked "([^"]*)" with id "([^"]*)"$`, w.deliversUnmarked)
	sc.Step(`^the bus delivered (\d+) marked events in "([^"]*)"$`, w.delivered)
	sc.Step(`^the recorder refuses it for good$`, w.refusedForGood)
	sc.Step(`^the journal of "([^"]*)" holds (\d+) entr(?:y|ies)$`, w.holds)
	sc.Step(`^entry (\d+) is "([^"]*)" by (\w+) on "([^"]*)"$`, w.entryIs)
	sc.Step(`^(\w+) verifies the journal of "([^"]*)"$`, w.verifies)
	sc.Step(`^the journal verifies$`, w.verified)
	sc.Step(`^entry (\d+) of "([^"]*)" is edited in the database$`, w.edited)
	sc.Step(`^the verification names entry (\d+)$`, w.names)
	sc.Step(`^(\w+) reads the journal of "([^"]*)"$`, w.reads)
	sc.Step(`^the answer is (\d+) with (\d+) entr(?:y|ies)$`, w.answerWith)
	sc.Step(`^the answer is (\d+)$`, w.answer)
}

func (w *world) handle(subject string, header nats.Header, data []byte) {
	w.err = w.service.Recorder("audit", "events.nakr.>").Handle(context.Background(), &nats.Msg{Subject: subject, Header: header, Data: data})
}

func marked(id, actor, object, org string) nats.Header {
	h := nats.Header{}
	h.Set(audit.HeaderAudit, "true")
	h.Set("Nats-Msg-Id", id)
	h.Set(audit.HeaderActor, actor)
	h.Set(audit.HeaderObject, object)
	if org != "" {
		h.Set(audit.HeaderOrganization, org)
	}
	return h
}

func (w *world) delivers(subject, id, actor, object, org string) {
	w.handle(subject, marked(id, actor, object, org), []byte(`{"payload":{}}`))
}

func (w *world) deliversWithDetail(subject, id, actor, object, org string, size int) {
	h := marked(id, actor, object, org)
	h.Set(audit.HeaderDetail, fmt.Sprintf(`{"text":%q}`, strings.Repeat("a", size)))
	w.handle(subject, h, []byte(`{}`))
}

func (w *world) deliversUnmarked(subject, id string) {
	h := nats.Header{}
	h.Set("Nats-Msg-Id", id)
	w.handle(subject, h, []byte(`{}`))
}

func (w *world) delivered(n int, org string) error {
	for i := 1; i <= n; i++ {
		w.delivers("events.nakr.organization.member_invited", fmt.Sprintf("%s-%d", org, i), "Ana", fmt.Sprintf("person/%d", i), org)
		if w.err != nil {
			return w.err
		}
	}
	return nil
}

func (w *world) refusedForGood() error {
	if w.err == nil || !errors.Is(w.err, consumer.ErrPermanent) {
		return fmt.Errorf("want a permanent refusal, got %v", w.err)
	}
	return nil
}

func (w *world) holds(org string, n int) error {
	chain, _ := w.store.Chain(context.Background(), org)
	if len(chain) != n {
		return fmt.Errorf("want %d entries, got %d", n, len(chain))
	}
	return nil
}

func (w *world) entryIs(seq int, action, actor, object string) error {
	chain, _ := w.store.Chain(context.Background(), "acme")
	if seq > len(chain) {
		return fmt.Errorf("no entry %d", seq)
	}
	e := chain[seq-1]
	if e.Action != action || e.Actor != actor || e.Object != object {
		return fmt.Errorf("entry %d is %s by %s on %s", seq, e.Action, e.Actor, e.Object)
	}
	return nil
}

func (w *world) get(person, path string, into any) {
	req := httptest.NewRequest(http.MethodGet, path, nil)
	req.Header.Set("X-Person", person)
	rec := httptest.NewRecorder()
	w.server.ServeHTTP(rec, req)
	w.status = rec.Code
	if rec.Code == http.StatusOK {
		_ = json.Unmarshal(rec.Body.Bytes(), into)
	}
}

func (w *world) verifies(person, org string) {
	w.get(person, "/organizations/"+org+"/journal/verify", &w.verify)
}

func (w *world) verified() error {
	if w.status != http.StatusOK || !w.verify.Verified {
		return fmt.Errorf("status %d, broken at %q", w.status, w.verify.BrokenAt)
	}
	return nil
}

func (w *world) edited(seq int, org string) {
	w.store.Tamper(org, int64(seq), func(e *domain.Entry) { e.Object = "person/someone-else" })
}

func (w *world) names(seq int) error {
	chain, _ := w.store.Chain(context.Background(), "acme")
	if w.verify.Verified || w.verify.BrokenAt != chain[seq-1].ID {
		return fmt.Errorf("want entry %d named, got verified=%v broken=%q", seq, w.verify.Verified, w.verify.BrokenAt)
	}
	return nil
}

func (w *world) reads(person, org string) {
	w.journal = audit.JournalDTO{}
	w.get(person, "/organizations/"+org+"/journal", &w.journal)
}

func (w *world) answerWith(status, n int) error {
	if err := w.answer(status); err != nil {
		return err
	}
	if len(w.journal.Entries) != n {
		return fmt.Errorf("want %d entries, got %d", n, len(w.journal.Entries))
	}
	return nil
}

func (w *world) answer(status int) error {
	if w.status != status {
		return fmt.Errorf("want %d, got %d", status, w.status)
	}
	return nil
}
