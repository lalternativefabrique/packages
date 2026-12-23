package organization

import (
	"context"
	"net/http"
	"net/url"

	"github.com/google/uuid"
)

// MemberSecurity is how a member signs in beyond a password, as urbangate
// reads it from their identity.
type MemberSecurity struct {
	IdentityID string   `json:"identity_id"`
	Factors    []string `json:"factors"`
	Protected  bool     `json:"protected"`
	// Unknown is set when urbangate could not read the identity.
	Unknown bool `json:"unknown,omitempty"`
}

// Security answers each member's second factors to a person who manages the
// organization's team.
func (c *Client) Security(ctx context.Context, org uuid.UUID, as string) ([]MemberSecurity, error) {
	var out []MemberSecurity
	if err := c.do(ctx, http.MethodGet, "/organizations/"+org.String()+"/security?as="+url.QueryEscape(as), nil, &out); err != nil {
		return nil, err
	}
	return out, nil
}
