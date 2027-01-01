package lifecycle

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"time"

	sdk "github.com/lalternative/packages/alliag/sdk-go"
	lungor "github.com/lalternative/packages/lungor/sdk-go"
)

func aboutMoney(kind string) bool {
	switch kind {
	case lungor.EventSubscriptionActivated, lungor.EventSubscriptionRenewed, lungor.EventSubscriptionPastDue, lungor.EventSubscriptionCanceled:
		return true
	}
	return false
}

// tellBilling tells a delivery under its source event, so one handled again
// counts once.
func (l *Lifecycle) tellBilling(ctx context.Context, d lungor.Delivery) error {
	s, err := l.subscription(ctx, d)
	if err != nil {
		return err
	}
	switch d.Type {
	case lungor.EventSubscriptionActivated:
		_, err = l.cfg.Client.Subscribed(ctx, s)
	case lungor.EventSubscriptionRenewed:
		_, err = l.cfg.Client.Renewed(ctx, s)
	case lungor.EventSubscriptionPastDue:
		_, err = l.cfg.Client.PaymentFailed(ctx, s)
	case lungor.EventSubscriptionCanceled:
		var c sdk.Canceled
		if c, err = canceled(d, s); err == nil {
			_, err = l.cfg.Client.Canceled(ctx, c)
		}
	}
	return err
}

func (l *Lifecycle) subscription(ctx context.Context, d lungor.Delivery) (sdk.Subscription, error) {
	if l.cfg.Person == nil || l.cfg.Plans == nil {
		return sdk.Subscription{}, errors.New("alliag: billing needs Person and Plans")
	}
	ev, err := d.SubscriptionEvent()
	if err != nil {
		return sdk.Subscription{}, err
	}
	person, err := l.cfg.Person(ctx, ev.ExternalUserID)
	if err != nil {
		return sdk.Subscription{}, fmt.Errorf("alliag: person billed as %s: %w", ev.ExternalUserID, err)
	}
	plans, err := l.cfg.Plans(ctx)
	if err != nil {
		return sdk.Subscription{}, fmt.Errorf("alliag: read the plans: %w", err)
	}
	plan, ok := plans.ByCode(ev.ProductCode)
	if !ok {
		return sdk.Subscription{}, fmt.Errorf("%w: %q", ErrUnknownPlan, ev.ProductCode)
	}
	amount := plan.Amount
	if ev.IntroAmountCents > 0 {
		amount = ev.IntroAmountCents
	}
	s := sdk.Subscription{
		Event:          sdk.Event{EventID: d.SourceEventID, OccurredAt: ev.OccurredAt, PersonID: person.ID, Email: person.Email, Name: person.Name},
		SubscriptionID: ev.SubscriptionID, Currency: plan.Currency,
	}
	s.AmountCents, s.Interval = price(amount, plan)
	return s, nil
}

// price brings a plan billed every few months or years back to one month:
// Alliag knows a month and a year.
func price(amount int64, p lungor.Plan) (int64, sdk.Interval) {
	count := int64(max(p.IntervalCount, 1))
	if p.Interval != string(sdk.Yearly) {
		return amount / count, sdk.Monthly
	}
	if count == 1 {
		return amount, sdk.Yearly
	}
	return amount / (12 * count), sdk.Monthly
}

// canceled reads when the access ends: Lungor sends it, its SDK does not
// decode it.
func canceled(d lungor.Delivery, s sdk.Subscription) (sdk.Canceled, error) {
	var end struct {
		Data struct {
			EffectiveAt       *time.Time
			CancelAtPeriodEnd bool
		} `json:"data"`
	}
	if err := json.Unmarshal(d.Payload, &end); err != nil {
		return sdk.Canceled{}, fmt.Errorf("alliag: decode cancellation: %w", err)
	}
	return sdk.Canceled{Subscription: s, EffectiveAt: end.Data.EffectiveAt, CancelAtPeriodEnd: end.Data.CancelAtPeriodEnd}, nil
}
