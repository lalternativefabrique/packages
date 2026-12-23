package application

import (
	"context"
	"errors"
	"time"

	"github.com/lalternative/packages/go/reminder/domain"
)

// Create asks to be reminded of Body at DueAt, every Every when set.
type Create struct {
	UserID   string
	Body     string
	DueAt    time.Time
	Every    *time.Duration
	Channels []domain.ChannelConfig
}

// CreateReminder keeps a new reminder for its person.
func CreateReminder(ctx context.Context, reminders domain.Repository, cmd Create) (*domain.Reminder, error) {
	r, err := domain.New(cmd.UserID, cmd.Body, cmd.DueAt, cmd.Channels...)
	if err != nil {
		return nil, Invalid{err}
	}
	if cmd.Every != nil {
		if err := r.SetRunEvery(cmd.Every); err != nil {
			return nil, Invalid{err}
		}
	}
	if err := reminders.Save(ctx, r); err != nil {
		return nil, err
	}
	return r, nil
}

// Cancel takes back one of the person's reminders.
type Cancel struct {
	UserID string
	ID     string
}

// CancelReminder cancels the reminder; someone else's reads as not found.
func CancelReminder(ctx context.Context, reminders domain.Repository, cmd Cancel) (*domain.Reminder, error) {
	r, err := reminders.FindByID(ctx, cmd.ID)
	if err != nil {
		return nil, err
	}
	if r.UserID != "" && r.UserID != cmd.UserID {
		return nil, domain.ErrNotFound
	}
	r.Cancel()
	if err := reminders.Update(ctx, r); err != nil {
		return nil, err
	}
	return r, nil
}

// Invalid is a request the person must correct, as opposed to a failure.
type Invalid struct{ Err error }

func (e Invalid) Error() string { return e.Err.Error() }
func (e Invalid) Unwrap() error { return e.Err }

// IsInvalid tells a request to correct from a failure.
func IsInvalid(err error) bool { return errors.As(err, new(Invalid)) }
