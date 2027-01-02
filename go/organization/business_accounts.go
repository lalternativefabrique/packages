package organization

import (
	"context"
	"errors"
	"net/http"
	"time"
)

// BusinessAccount is an account a company opened for someone. It is one from
// birth; a personal account never becomes one.
type BusinessAccount struct {
	IdentityID string
	Closed     bool
	OpenedAt   time.Time
}

type businessAccountWire struct {
	IdentityID string    `json:"identity_id"`
	Status     string    `json:"status"`
	OpenedAt   time.Time `json:"opened_at"`
}

func (w businessAccountWire) account() BusinessAccount {
	return BusinessAccount{IdentityID: w.IdentityID, Closed: w.Status == "closed", OpenedAt: w.OpenedAt}
}

// OpenBusinessAccount opens one at an address nobody uses, or answers the open
// one it has. It has no password: a code sent there proves the address.
func (c *Client) OpenBusinessAccount(ctx context.Context, email, name string) (BusinessAccount, error) {
	var w businessAccountWire
	err := c.do(ctx, http.MethodPost, "/business-accounts", map[string]string{"email": email, "name": name}, &w)
	return w.account(), err
}

// BusinessAccountOf answers false for a personal account.
func (c *Client) BusinessAccountOf(ctx context.Context, identityID string) (BusinessAccount, bool, error) {
	var w businessAccountWire
	err := c.do(ctx, http.MethodGet, "/business-accounts/"+esc(identityID), nil, &w)
	if errors.Is(err, ErrNotFound) {
		return BusinessAccount{}, false, nil
	}
	if err != nil {
		return BusinessAccount{}, false, err
	}
	return w.account(), true, nil
}
