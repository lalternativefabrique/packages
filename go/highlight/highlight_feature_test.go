package highlight_test

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"

	"github.com/cucumber/godog"
	"github.com/labstack/echo/v4"
	"github.com/lalternativefabrique/eventkit/pkg/ddd"

	"github.com/lalternative/packages/go/highlight"
	"github.com/lalternative/packages/go/highlight/infrastructure"
)

func TestFeatures(t *testing.T) {
	suite := godog.TestSuite{
		ScenarioInitializer: func(sc *godog.ScenarioContext) { (&world{}).register(sc) },
		Options:             &godog.Options{Format: "pretty", Paths: []string{"highlight.feature"}, TestingT: t, Strict: true},
	}
	if suite.Run() != 0 {
		t.Fatal("feature tests failed")
	}
}

type containers struct {
	readers   map[string][]string
	sharesAll map[string]bool
	orgs      map[string]string
	files     map[string][]string
}

func (c *containers) Holds(_ context.Context, _, container, target string) (bool, error) {
	files, filing := c.files[container]
	return !filing || slices.Contains(files, target), nil
}

func (c *containers) OrganizationOf(_ context.Context, container string) (string, error) {
	return c.orgs[container], nil
}

func (c *containers) Reads(_ context.Context, person, container string) (bool, error) {
	return slices.Contains(c.readers[container], person), nil
}

func (c *containers) SharesAll(_ context.Context, container string) (bool, error) {
	return c.sharesAll[container], nil
}

func (c *containers) Of(_ context.Context, person string) ([]string, error) {
	var out []string
	for container, readers := range c.readers {
		if slices.Contains(readers, person) {
			out = append(out, container)
		}
	}
	return out, nil
}

type world struct {
	store      *infrastructure.Memory
	containers *containers
	service    *highlight.Service
	server     *echo.Echo
	status     int
	body       []byte
	last       string
}

func (w *world) reset(ctx context.Context, _ *godog.Scenario) (context.Context, error) {
	w.store = infrastructure.NewMemory()
	w.containers = &containers{readers: map[string][]string{}, sharesAll: map[string]bool{}, orgs: map[string]string{}, files: map[string][]string{}}
	w.service = highlight.New(w.store, w.store, w.containers, func(c echo.Context) string { return c.Request().Header.Get("X-Person") })
	w.server = echo.New()
	w.service.RegisterRoutes(w.server.Group(""))
	return ctx, nil
}

func (w *world) call(person, method, path string, body any) {
	var buf bytes.Buffer
	if body != nil {
		_ = json.NewEncoder(&buf).Encode(body)
	}
	req := httptest.NewRequest(method, path, &buf)
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("X-Person", person)
	rec := httptest.NewRecorder()
	w.server.ServeHTTP(rec, req)
	w.status, w.body = rec.Code, rec.Body.Bytes()
	var made struct{ ID string }
	if method == http.MethodPost && path == "/highlights" && json.Unmarshal(w.body, &made) == nil && made.ID != "" {
		w.last = made.ID
	}
}

func (w *world) register(sc *godog.ScenarioContext) {
	sc.Before(w.reset)
	sc.Given(`^"([^"]*)" reads the note "([^"]*)" which shows every highlight kept in it$`, func(p, c string) {
		w.containers.readers[c] = append(w.containers.readers[c], p)
		w.containers.sharesAll[c] = true
	})
	sc.Given(`^"([^"]*)" reads the note "([^"]*)"$`, func(p, c string) {
		w.containers.readers[c] = append(w.containers.readers[c], p)
	})
	sc.Given(`^"([^"]*)" and "([^"]*)" read the investigation "([^"]*)" which shows only shared highlights$`, func(a, b, c string) {
		w.containers.readers[c] = append(w.containers.readers[c], a, b)
	})
	sc.Given(`^the investigation "([^"]*)" files "([^"]*)"$`, func(c, t string) {
		w.containers.files[c] = append(w.containers.files[c], t)
	})
	sc.Step(`^"([^"]*)" highlights "([^"]*)" on page (\d+) of "([^"]*)" in "([^"]*)"$`, func(p, q string, page int, t, color string) {
		w.call(p, http.MethodPost, "/highlights", highlight.MarkRequest{Target: t, Quote: highlight.QuoteDTO{Exact: q}, Color: color,
			Place: highlight.PlaceDTO{Page: &page, Rects: []highlight.RectDTO{{X: 0.1, Y: 0.2, W: 0.5, H: 0.04}}}})
	})
	sc.Step(`^"([^"]*)" highlights "([^"]*)" on "([^"]*)"$`, func(p, q, t string) {
		w.call(p, http.MethodPost, "/highlights", highlight.MarkRequest{Target: t, Quote: highlight.QuoteDTO{Exact: q}})
	})
	sc.Step(`^"([^"]*)" highlights "([^"]*)" on "([^"]*)" kept in "([^"]*)"$`, func(p, q, t, c string) {
		w.call(p, http.MethodPost, "/highlights", highlight.MarkRequest{Target: t, Quote: highlight.QuoteDTO{Exact: q}, Container: c})
	})
	sc.Step(`^"([^"]*)" highlights "([^"]*)" on "([^"]*)" tagged "([^"]*)"$`, func(p, q, t, tag string) error {
		w.call(p, http.MethodPost, "/highlights", highlight.MarkRequest{Target: t, Quote: highlight.QuoteDTO{Exact: q}, Tags: []string{tag}})
		return w.answer(201)
	})
	sc.Step(`^the answer is (\d+)$`, w.answer)
	sc.Step(`^the answer is (\d+) "([^"]*)"$`, func(code int, msg string) error {
		if err := w.answer(code); err != nil {
			return err
		}
		if !strings.Contains(string(w.body), msg) {
			return fmt.Errorf("answer %s, want %q", w.body, msg)
		}
		return nil
	})
	sc.Step(`^"([^"]*)" sees (\d+) highlights? on "([^"]*)"$`, func(p string, n int, t string) error {
		w.call(p, http.MethodPost, "/highlights/on", highlight.TargetsRequest{Targets: []string{t}})
		return w.count(n)
	})
	sc.Step(`^"([^"]*)" sees (\d+) passages? in "([^"]*)"$`, func(p string, n int, c string) error {
		w.call(p, http.MethodPost, "/highlights/in", highlight.ContainerRequest{Container: c})
		return w.count(n)
	})
	sc.Step(`^"([^"]*)" cannot list the passages in "([^"]*)"$`, func(p, c string) error {
		w.call(p, http.MethodPost, "/highlights/in", highlight.ContainerRequest{Container: c})
		return w.answer(404)
	})
	sc.Step(`^that highlight is on page (\d+) in "([^"]*)"$`, func(page int, color string) error {
		var got highlight.HighlightsDTO
		_ = json.Unmarshal(w.body, &got)
		h := got.Highlights[0]
		if h.Place.Page == nil || *h.Place.Page != page || h.Color != color || len(h.Place.Rects) != 1 {
			return fmt.Errorf("highlight %+v", h)
		}
		return nil
	})
	sc.Step(`^the pages "([^"]*)" has highlighted are "([^"]*)"$`, func(p, pages string) error {
		return w.pages(p, strings.Split(pages, ", "))
	})
	sc.Step(`^the pages "([^"]*)" has highlighted are none$`, func(p string) error { return w.pages(p, []string{}) })
	sc.Step(`^"([^"]*)" shares that highlight in "([^"]*)"$`, func(p, c string) error {
		w.call(p, http.MethodPut, "/highlights/"+w.last+"/container", highlight.KeepRequest{Container: c, Shared: true})
		return w.answer(200)
	})
	sc.Step(`^"([^"]*)" tries to share that highlight in "([^"]*)"$`, func(p, c string) {
		w.call(p, http.MethodPut, "/highlights/"+w.last+"/container", highlight.KeepRequest{Container: c, Shared: true})
	})
	sc.Step(`^"([^"]*)" takes that highlight out of its container$`, func(p string) error {
		w.call(p, http.MethodPut, "/highlights/"+w.last+"/container", highlight.KeepRequest{})
		return w.answer(200)
	})
	sc.Step(`^"([^"]*)" recolors that highlight "([^"]*)"$`, func(p, color string) {
		w.call(p, http.MethodPatch, "/highlights/"+w.last, highlight.AnnotateRequest{Color: &color})
	})
	sc.Step(`^"([^"]*)" notes that highlight with (\d+) characters$`, func(p string, n int) {
		note := strings.Repeat("é", n)
		w.call(p, http.MethodPatch, "/highlights/"+w.last, highlight.AnnotateRequest{Note: &note})
	})
	sc.Step(`^"([^"]*)" erases that highlight$`, func(p string) {
		w.call(p, http.MethodDelete, "/highlights/"+w.last, nil)
	})
	sc.Step(`^"([^"]*)" finds (\d+) passages? tagged "([^"]*)"$`, func(p string, n int, tag string) error {
		w.call(p, http.MethodGet, "/highlights/tagged/"+tag, nil)
		return w.count(n)
	})
	sc.Step(`^"([^"]*)" counts (\d+) passages? on the tag "([^"]*)"$`, func(p string, n int, tag string) error {
		uses, err := w.service.TagUses(context.Background(), p)
		if err != nil {
			return err
		}
		if uses[tag] != n {
			return fmt.Errorf("tag %s counts %d passages, want %d", tag, uses[tag], n)
		}
		return nil
	})
	sc.Step(`^"([^"]*)" merges the tag "([^"]*)" into "([^"]*)"$`, func(p, from, into string) error {
		return w.service.TagMerged(context.Background(), p, from, into)
	})
	sc.Step(`^"([^"]*)" deletes the tag "([^"]*)"$`, func(p, tag string) error {
		return w.service.TagDeleted(context.Background(), p, tag)
	})
	sc.Step(`^the events are "([^"]*)" with the first made in "([^"]*)"$`, func(kinds, container string) error {
		var got []string
		for _, e := range w.store.Events() {
			got = append(got, e.(ddd.EventPayload).EventKind())
		}
		if strings.Join(got, ", ") != kinds {
			return fmt.Errorf("events %v", got)
		}
		if made := w.store.Events()[0].(highlight.Made); made.Container != container || made.Target != "kaiin:resource/r1" {
			return fmt.Errorf("made %+v", made)
		}
		for _, e := range w.store.Events() {
			raw, _ := json.Marshal(e)
			if strings.Contains(string(raw), "pour la note") {
				return fmt.Errorf("%s carries the passage: %s", e.(ddd.EventPayload).EventKind(), raw)
			}
		}
		return nil
	})
	sc.Given(`^the investigation "([^"]*)" belongs to the organization "([^"]*)"$`, func(c, org string) {
		w.containers.orgs[c] = org
	})
	sc.Step(`^each audited event names "([^"]*)", "([^"]*)" and "([^"]*)" without the passage or the page$`, func(org, actor, object string) error {
		headers := w.store.Headers()
		for i, e := range w.store.Events() {
			h := headers[i]
			if h["Nakr-Audit"] != "true" {
				continue
			}
			if h["Nakr-Audit-Organization"] != org || h["Nakr-Audit-Actor"] != actor || h["Nakr-Audit-Object"] != object {
				return fmt.Errorf("%s headers %v", e.(ddd.EventPayload).EventKind(), h)
			}
			var detail map[string]string
			if err := json.Unmarshal([]byte(h["Nakr-Audit-Detail"]), &detail); err != nil || detail["highlight"] != w.last {
				return fmt.Errorf("detail %q: %v", h["Nakr-Audit-Detail"], err)
			}
			for _, v := range h {
				if strings.Contains(v, "piste") || strings.Contains(v, "kaiin:resource/r1") {
					return fmt.Errorf("%s headers carry the passage or the page: %v", e.(ddd.EventPayload).EventKind(), h)
				}
			}
		}
		return nil
	})
	sc.Step(`^the events marked for audit are "([^"]*)"$`, func(kinds string) error {
		var got []string
		headers := w.store.Headers()
		for i, e := range w.store.Events() {
			if headers[i]["Nakr-Audit"] == "true" {
				got = append(got, e.(ddd.EventPayload).EventKind())
			}
		}
		if strings.Join(got, ", ") != kinds {
			return fmt.Errorf("audited %v", got)
		}
		return nil
	})
	sc.Step(`^"([^"]*)" (sees|does not see) that highlight through the access service$`, func(p, verb string) error {
		got, err := w.service.Visible(context.Background(), p, []string{w.last, "unknown"})
		if err != nil {
			return err
		}
		if got[w.last] != (verb == "sees") || got["unknown"] {
			return fmt.Errorf("visible %v", got)
		}
		return nil
	})
}

func (w *world) answer(code int) error {
	if w.status != code {
		return fmt.Errorf("answer %d %s, want %d", w.status, w.body, code)
	}
	return nil
}

func (w *world) count(n int) error {
	if err := w.answer(200); err != nil {
		return err
	}
	var got highlight.HighlightsDTO
	if err := json.Unmarshal(w.body, &got); err != nil {
		return err
	}
	if len(got.Highlights) != n {
		return fmt.Errorf("%d highlights, want %d: %s", len(got.Highlights), n, w.body)
	}
	return nil
}

func (w *world) pages(p string, want []string) error {
	w.call(p, http.MethodGet, "/highlights/pages", nil)
	if err := w.answer(200); err != nil {
		return err
	}
	var got highlight.PagesDTO
	_ = json.Unmarshal(w.body, &got)
	if !slices.Equal(got.Pages, want) {
		return fmt.Errorf("pages %v, want %v", got.Pages, want)
	}
	return nil
}
