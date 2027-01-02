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
	Email      string
	// Entered is false until its person joins an organization.
	Entered  bool
	Closed   bool
	OpenedAt time.Time
}

type businessAccountWire struct {
	IdentityID string    `json:"identity_id"`
	Email      string    `json:"email"`
	Status     string    `json:"status"`
	OpenedAt   time.Time `json:"opened_at"`
}

func (w businessAccountWire) account() BusinessAccount {
	return BusinessAccount{IdentityID: w.IdentityID, Email: w.Email, Entered: w.Status != "waiting", Closed: w.Status == "closed", OpenedAt: w.OpenedAt}
}

// OpenBusinessAccount opens one at an address nobody uses, or answers the open
// one it has. It has no password: a code sent there proves the address.
func (c *Client) OpenBusinessAccount(ctx context.Context, email, name string) (BusinessAccount, error) {
	var w businessAccountWire
	err := c.do(ctx, http.MethodPost, "/business-accounts", map[string]string{"email": email, "name": name}, &w)
	return w.account(), err
}

// BusinessAccountOf answers false for a personal account, and for one erased.
func (c *Client) BusinessAccountOf(ctx context.Context, identityID string) (BusinessAccount, bool, error) {
	var w businessAccountWire
	err := c.do(ctx, http.MethodGet, "/business-accounts/"+esc(identityID), nil, &w)
	if errors.Is(err, ErrNotFound) || errors.Is(err, ErrErased) {
		return BusinessAccount{}, false, nil
	}
	if err != nil {
		return BusinessAccount{}, false, err
	}
	return w.account(), true, nil
}

// GiveUpBusinessAccount takes back an account opened by this product that
// nobody entered an organization with. Its address is free again once erased.
func (c *Client) GiveUpBusinessAccount(ctx context.Context, identityID string) error {
	err := c.do(ctx, http.MethodDelete, "/business-accounts/"+esc(identityID), nil, nil)
	if errors.Is(err, ErrNotFound) {
		return nil
	}
	return err
}
