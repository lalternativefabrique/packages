package domain

import (
	"encoding/json"
	"fmt"
	"strings"
	"time"
	"unicode/utf8"
)

// The headers a publishing module sets on a sensitive event. The audit
// context reads nothing else, so it never learns a module's payloads.
const (
	HeaderAudit        = "Nakr-Audit"
	HeaderOrganization = "Nakr-Audit-Organization"
	HeaderActor        = "Nakr-Audit-Actor"
	HeaderObject       = "Nakr-Audit-Object"
	HeaderDetail       = "Nakr-Audit-Detail"
	headerMsgID        = "Nats-Msg-Id"

	headerPrefix  = "Nakr-Audit"
	renamedPrefix = "Alliag-Audit"
)

const (
	maxDetailBytes  = 1024
	maxDetailString = 200
)

type Headers interface {
	Get(key string) string
}

// renamed reads a header under the name publishers are moving to, then under
// the one they still set, so either side can be deployed first.
func renamed(headers Headers, key string) string {
	if value := headers.Get(renamedPrefix + strings.TrimPrefix(key, headerPrefix)); value != "" {
		return value
	}
	return headers.Get(key)
}

// FromMessage reads the entry a published event asks for. ok is false for an
// event not marked for the journal; an error means the mark is there but the
// entry it carries cannot be journaled.
func FromMessage(subject string, headers Headers, data []byte, received time.Time) (Entry, bool, error) {
	if headers == nil || renamed(headers, HeaderAudit) != "true" {
		return Entry{}, false, nil
	}
	var envelope struct {
		EventID    string    `json:"event_id"`
		ID         string    `json:"id"`
		OccurredAt time.Time `json:"occurred_at"`
	}
	_ = json.Unmarshal(data, &envelope)
	e := Entry{
		ID:           firstOf(headers.Get(headerMsgID), envelope.EventID, envelope.ID),
		Organization: renamed(headers, HeaderOrganization),
		Actor:        renamed(headers, HeaderActor),
		Object:       renamed(headers, HeaderObject),
		Action:       ActionOf(subject),
		At:           envelope.OccurredAt,
	}
	if e.At.IsZero() {
		e.At = received
	}
	if raw := renamed(headers, HeaderDetail); raw != "" {
		detail, err := detailOf(raw)
		if err != nil {
			return Entry{}, true, err
		}
		e.Detail = detail
	}
	if !e.valid() {
		return Entry{}, true, fmt.Errorf("%w: %s lacks an id, organization, actor, object or action", ErrInvalid, subject)
	}
	return e, true, nil
}

// ActionOf names an event by its module and verb: events.<product>.<module>.<verb>
// and integration.<module>.<verb> both give <module>.<verb>.
func ActionOf(subject string) string {
	parts := strings.Split(subject, ".")
	switch {
	case len(parts) >= 4 && parts[0] == "events":
		return strings.Join(parts[2:], ".")
	case len(parts) >= 3 && parts[0] == "integration":
		return strings.Join(parts[1:], ".")
	}
	return ""
}

// detailOf keeps the detail to a few flat fields, so that no text, quote or
// file can ride into the journal under it.
func detailOf(raw string) (map[string]any, error) {
	if len(raw) > maxDetailBytes {
		return nil, fmt.Errorf("%w: detail over %d bytes", ErrInvalid, maxDetailBytes)
	}
	var detail map[string]any
	if err := json.Unmarshal([]byte(raw), &detail); err != nil {
		return nil, fmt.Errorf("%w: detail is not a JSON object", ErrInvalid)
	}
	for key, value := range detail {
		switch v := value.(type) {
		case string:
			if utf8.RuneCountInString(v) > maxDetailString {
				return nil, fmt.Errorf("%w: detail %q over %d characters", ErrInvalid, key, maxDetailString)
			}
		case float64, bool, nil:
		default:
			return nil, fmt.Errorf("%w: detail %q is not a plain value", ErrInvalid, key)
		}
	}
	return detail, nil
}

func firstOf(values ...string) string {
	for _, v := range values {
		if v != "" {
			return v
		}
	}
	return ""
}
