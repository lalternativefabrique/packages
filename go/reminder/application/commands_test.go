package application

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/lalternative/packages/go/reminder/domain"
)

type kept map[string]*domain.Reminder

func (k kept) Save(_ context.Context, r *domain.Reminder) error   { k[r.ID] = r; return nil }
func (k kept) Update(_ context.Context, r *domain.Reminder) error { k[r.ID] = r; return nil }
func (k kept) FindByID(_ context.Context, id string) (*domain.Reminder, error) {
	if r, ok := k[id]; ok {
		return r, nil
	}
	return nil, domain.ErrNotFound
}
func (k kept) List(context.Context, string, bool) ([]*domain.Reminder, error) { return nil, nil }
func (k kept) ClaimDue(context.Context, int) ([]*domain.Reminder, error)      { return nil, nil }

func TestAReminderIsCreatedForItsPersonAndCancelledOnlyByThem(t *testing.T) {
	ctx := context.Background()
	store := kept{}
	r, err := CreateReminder(ctx, store, Create{UserID: "ana", Body: "Répondre au devis", DueAt: time.Now().Add(time.Hour)})
	if err != nil || store[r.ID] == nil || r.UserID != "ana" || r.Status != domain.StatusPending {
		t.Fatalf("created %+v, %v", r, err)
	}
	if _, err := CancelReminder(ctx, store, Cancel{UserID: "bob", ID: r.ID}); !errors.Is(err, domain.ErrNotFound) {
		t.Fatalf("bob cancelled ana's reminder: %v", err)
	}
	if _, err := CancelReminder(ctx, store, Cancel{UserID: "ana", ID: r.ID}); err != nil || store[r.ID].Status != domain.StatusCancelled {
		t.Fatalf("cancel: %v, status %s", err, store[r.ID].Status)
	}
}

func TestAReminderToCorrectIsInvalidAndNothingIsKept(t *testing.T) {
	store := kept{}
	too := 10 * time.Second
	for _, cmd := range []Create{
		{UserID: "ana", DueAt: time.Now()},
		{UserID: "ana", Body: "Relancer", DueAt: time.Now(), Every: &too},
	} {
		if _, err := CreateReminder(context.Background(), store, cmd); !IsInvalid(err) {
			t.Fatalf("%+v: %v", cmd, err)
		}
	}
	if len(store) != 0 {
		t.Fatalf("kept %d", len(store))
	}
}
