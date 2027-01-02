package organization

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"

	"github.com/google/uuid"
)

// Tokens hands out the product's machine token for urbangate: a Hydra
// client_credentials token, audience urbangate, scope
// urbangate:identities:provision (svcauth.ClientCredentials fits).
type Tokens interface {
	Token(ctx context.Context) (string, error)
}

// CacheTTL is how long a membership read is reused. A role change made
// through this client is seen at once by it; elsewhere within this delay.
const CacheTTL = 15 * time.Second

type Client struct {
	base   string
	tokens Tokens
	http   *http.Client
	now    func() time.Time
	// businessOnly is sent with every founding and acceptance.
	businessOnly bool

	mu    sync.Mutex
	cache map[string]cached
}

type cached struct {
	m     Membership
	found bool
	until time.Time
}

// New is a client of urbangate at baseURL, such as https://id.urbangate.dev.
func New(baseURL string, tokens Tokens, hc *http.Client) *Client {
	if hc == nil {
		hc = &http.Client{Timeout: 10 * time.Second}
	}
	return &Client{
		base: strings.TrimRight(baseURL, "/") + "/api/v1/machine", tokens: tokens, http: hc,
		now: time.Now, cache: map[string]cached{},
	}
}

// BusinessOnly makes urbangate refuse a personal account that founds or joins
// an organization, with ErrPersonalAccount (urbangate ADR 0033).
func (c *Client) BusinessOnly() *Client {
	c.businessOnly = true
	return c
}

type organizationWire struct {
	ID   uuid.UUID `json:"id"`
	Name string    `json:"name"`
}

type membershipWire struct {
	Organization organizationWire `json:"organization"`
	Role         Role             `json:"role"`
	Allowed      []Action         `json:"allowed"`
}

func (w membershipWire) membership() Membership {
	return Membership{Organization: Organization{ID: w.Organization.ID, Name: w.Organization.Name}, Role: w.Role, Allowed: w.Allowed}
}

type personWire struct {
	IdentityID   string `json:"identity_id"`
	Email        string `json:"email"`
	Name         string `json:"name"`
	BusinessOnly bool   `json:"business_only,omitempty"`
}

func (c *Client) person(p Person) personWire {
	return personWire{IdentityID: p.IdentityID, Email: p.Email, Name: p.Name, BusinessOnly: c.businessOnly}
}

type memberWire struct {
	IdentityID string    `json:"identity_id"`
	Email      string    `json:"email"`
	Name       string    `json:"name"`
	Role       Role      `json:"role"`
	JoinedAt   time.Time `json:"joined_at"`
}

type invitationWire struct {
	ID           uuid.UUID `json:"id"`
	OrgID        uuid.UUID `json:"organization_id"`
	Organization string    `json:"organization"`
	Email        string    `json:"email"`
	Name         string    `json:"name"`
	Role         Role      `json:"role"`
	Teams        []struct {
		TeamID uuid.UUID  `json:"team_id"`
		RoleID *uuid.UUID `json:"role_id"`
		Team   string     `json:"team"`
		Role   string     `json:"role"`
	} `json:"teams"`
	InviterEmail string     `json:"inviter_email"`
	CreatedAt    time.Time  `json:"created_at"`
	ExpiresAt    time.Time  `json:"expires_at"`
	AcceptedAt   *time.Time `json:"accepted_at"`
	RevokedAt    *time.Time `json:"revoked_at"`
}

func (w invitationWire) invitation() Invitation {
	var teams []InvitedTeam
	for _, t := range w.Teams {
		teams = append(teams, InvitedTeam(t))
	}
	return Invitation{
		ID: w.ID, OrganizationID: w.OrgID, Organization: w.Organization, Email: w.Email, Name: w.Name, Role: w.Role, Teams: teams,
		InviterEmail: w.InviterEmail, CreatedAt: w.CreatedAt, ExpiresAt: w.ExpiresAt,
		AcceptedAt: w.AcceptedAt, RevokedAt: w.RevokedAt,
	}
}

type issuedWire struct {
	Invitation invitationWire `json:"invitation"`
	Token      string         `json:"token"`
}

var known = []error{
	ErrNoOrganization, ErrNotFound, ErrForbidden, ErrOwnerOnly, ErrEmailMismatch, ErrAlreadyInvited,
	ErrAlreadyInOrg, ErrAlreadyMember, ErrLastOwner, ErrInvitationGone, ErrInvalidName,
	ErrUnknownTeam, ErrTeamNamedTwice, ErrInvalidPersonName,
	ErrInvalidTeamName, ErrTeamNameTaken, ErrNotInTeamOrg, ErrInvalidTeamRole,
	ErrPersonalAccount, ErrAddressPersonal, ErrAccountClosed, ErrErased, ErrInvalidAddress,
	ErrInvalidTeamRoleName, ErrTeamRoleTaken, ErrTeamRoleInUse, ErrUnknownTeamRole,
}

func answerError(status int, body []byte) error {
	var e struct {
		Message string `json:"message"`
	}
	_ = json.Unmarshal(body, &e)
	for _, k := range known {
		if e.Message == k.Error() {
			return k
		}
	}
	switch {
	case status == http.StatusNotFound:
		return ErrNotFound
	case status == http.StatusForbidden:
		return ErrForbidden
	case status == http.StatusGone:
		return ErrInvitationGone
	case status == http.StatusUnprocessableEntity, status == http.StatusBadRequest:
		return fmt.Errorf("%w: %s", ErrInvalid, e.Message)
	}
	return fmt.Errorf("%w: status %d", ErrUnavailable, status)
}

func (c *Client) do(ctx context.Context, method, path string, in, out any) error {
	var body io.Reader
	if in != nil {
		b, err := json.Marshal(in)
		if err != nil {
			return err
		}
		body = bytes.NewReader(b)
	}
	req, err := http.NewRequestWithContext(ctx, method, c.base+path, body)
	if err != nil {
		return err
	}
	if in != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	token, err := c.tokens.Token(ctx)
	if err != nil {
		return fmt.Errorf("%w: token: %v", ErrUnavailable, err)
	}
	req.Header.Set("Authorization", "Bearer "+token)
	resp, err := c.http.Do(req)
	if err != nil {
		return fmt.Errorf("%w: %v", ErrUnavailable, err)
	}
	defer resp.Body.Close()
	raw, err := io.ReadAll(io.LimitReader(resp.Body, 4<<20))
	if err != nil {
		return fmt.Errorf("%w: %v", ErrUnavailable, err)
	}
	if resp.StatusCode < 200 || resp.StatusCode > 299 {
		return answerError(resp.StatusCode, raw)
	}
	if out == nil || len(raw) == 0 {
		return nil
	}
	if err := json.Unmarshal(raw, out); err != nil {
		return fmt.Errorf("%w: %v", ErrUnavailable, err)
	}
	return nil
}

func esc(s string) string { return url.PathEscape(s) }

// Membership is the person's organization, ErrNoOrganization when none.
func (c *Client) Membership(ctx context.Context, identityID string) (Membership, error) {
	if identityID == "" {
		return Membership{}, ErrNoOrganization
	}
	c.mu.Lock()
	hit, ok := c.cache[identityID]
	c.mu.Unlock()
	if ok && c.now().Before(hit.until) {
		if !hit.found {
			return Membership{}, ErrNoOrganization
		}
		return hit.m, nil
	}
	var w membershipWire
	err := c.do(ctx, http.MethodGet, "/organizations/memberships/"+esc(identityID), nil, &w)
	if errors.Is(err, ErrNotFound) || errors.Is(err, ErrNoOrganization) {
		c.remember(identityID, Membership{}, false)
		return Membership{}, ErrNoOrganization
	}
	if err != nil {
		return Membership{}, err
	}
	m := w.membership()
	c.remember(identityID, m, true)
	return m, nil
}

func (c *Client) remember(identityID string, m Membership, found bool) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.cache[identityID] = cached{m: m, found: found, until: c.now().Add(CacheTTL)}
}

// Forget drops what the client remembers of a person's membership.
func (c *Client) Forget(identityID string) {
	c.mu.Lock()
	defer c.mu.Unlock()
	delete(c.cache, identityID)
}

// Found is the person's organization, created with them as owner when they
// have none. name is what it is called; empty, urbangate names it after the
// person.
func (c *Client) Found(ctx context.Context, p Person, name string) (Membership, error) {
	var w membershipWire
	if err := c.do(ctx, http.MethodPost, "/organizations/foundings", struct {
		personWire
		Organization string `json:"organization,omitempty"`
	}{c.person(p), name}, &w); err != nil {
		return Membership{}, err
	}
	m := w.membership()
	c.remember(p.IdentityID, m, true)
	return m, nil
}

// Organization reads an organization by its id.
func (c *Client) Organization(ctx context.Context, id uuid.UUID) (Organization, error) {
	var w organizationWire
	err := c.do(ctx, http.MethodGet, "/organizations/"+id.String(), nil, &w)
	return Organization{ID: w.ID, Name: w.Name}, err
}

// Rename renames the organization, as a person who manages its team.
func (c *Client) Rename(ctx context.Context, org uuid.UUID, as, name string) (Organization, error) {
	var w organizationWire
	err := c.do(ctx, http.MethodPatch, "/organizations/"+org.String(), map[string]string{"as": as, "name": name}, &w)
	c.mu.Lock()
	for id, hit := range c.cache {
		if hit.found && hit.m.Organization.ID == org {
			delete(c.cache, id)
		}
	}
	c.mu.Unlock()
	return Organization{ID: w.ID, Name: w.Name}, err
}

// Invited is whether an organization has a pending invitation for this email.
func (c *Client) Invited(ctx context.Context, email string) (bool, error) {
	var out struct {
		Invited bool `json:"invited"`
	}
	err := c.do(ctx, http.MethodGet, "/organizations/invitations?email="+url.QueryEscape(email), nil, &out)
	return out.Invited, err
}

type evaluationWire struct {
	Subject  map[string]string `json:"subject"`
	Action   map[string]string `json:"action"`
	Resource map[string]string `json:"resource"`
}

// Decide asks urbangate over AuthZEN whether the person may perform the
// action on the organization.
func (c *Client) Decide(ctx context.Context, identityID string, a Action, org uuid.UUID) (bool, error) {
	var out struct {
		Decision bool `json:"decision"`
	}
	err := c.do(ctx, http.MethodPost, "/access/v1/evaluation", evaluationWire{
		Subject:  map[string]string{"type": "user", "id": identityID},
		Action:   map[string]string{"name": string(a)},
		Resource: map[string]string{"type": ResourceType, "id": org.String()},
	}, &out)
	return out.Decision, err
}

func (c *Client) Members(ctx context.Context, org uuid.UUID, as string) ([]Member, error) {
	var ws []memberWire
	if err := c.do(ctx, http.MethodGet, "/organizations/"+org.String()+"/members?as="+url.QueryEscape(as), nil, &ws); err != nil {
		return nil, err
	}
	out := make([]Member, 0, len(ws))
	for _, w := range ws {
		out = append(out, Member(w))
	}
	return out, nil
}

func (c *Client) Invitations(ctx context.Context, org uuid.UUID, as string) ([]Invitation, error) {
	var ws []invitationWire
	if err := c.do(ctx, http.MethodGet, "/organizations/"+org.String()+"/invitations?as="+url.QueryEscape(as), nil, &ws); err != nil {
		return nil, err
	}
	out := make([]Invitation, 0, len(ws))
	for _, w := range ws {
		out = append(out, w.invitation())
	}
	return out, nil
}

// Invite records an invitation and returns the token its link carries; the
// caller mails it.
func (c *Client) Invite(ctx context.Context, org uuid.UUID, as, email string, role Role) (Invitation, string, error) {
	return c.InvitePerson(ctx, org, as, Invitee{Email: email, Role: role})
}

type invitedTeamWire struct {
	TeamID uuid.UUID  `json:"team_id"`
	RoleID *uuid.UUID `json:"role_id,omitempty"`
}

// InvitePerson is Invite with the person's name and the teams they enter when
// they accept.
func (c *Client) InvitePerson(ctx context.Context, org uuid.UUID, as string, who Invitee) (Invitation, string, error) {
	teams := make([]invitedTeamWire, 0, len(who.Teams))
	for _, t := range who.Teams {
		teams = append(teams, invitedTeamWire{TeamID: t.TeamID, RoleID: t.RoleID})
	}
	var w issuedWire
	err := c.do(ctx, http.MethodPost, "/organizations/"+org.String()+"/invitations",
		map[string]any{"as": as, "email": who.Email, "name": who.Name, "role": string(who.Role), "teams": teams}, &w)
	return w.Invitation.invitation(), w.Token, err
}

func (c *Client) RenewInvitation(ctx context.Context, org uuid.UUID, as string, id uuid.UUID) (Invitation, string, error) {
	var w issuedWire
	err := c.do(ctx, http.MethodPost, "/organizations/"+org.String()+"/invitations/"+id.String()+"/renewal",
		map[string]string{"as": as}, &w)
	return w.Invitation.invitation(), w.Token, err
}

func (c *Client) RevokeInvitation(ctx context.Context, org uuid.UUID, as string, id uuid.UUID) error {
	return c.do(ctx, http.MethodDelete, "/organizations/"+org.String()+"/invitations/"+id.String()+"?as="+url.QueryEscape(as), nil, nil)
}

// Invitation is the invitation a link's token names.
func (c *Client) Invitation(ctx context.Context, token string) (Invitation, error) {
	var w invitationWire
	err := c.do(ctx, http.MethodGet, "/organizations/invitations/"+esc(token), nil, &w)
	return w.invitation(), err
}

func (c *Client) Accept(ctx context.Context, token string, p Person) (Membership, error) {
	var w membershipWire
	if err := c.do(ctx, http.MethodPost, "/organizations/invitations/"+esc(token)+"/acceptance",
		c.person(p), &w); err != nil {
		return Membership{}, err
	}
	m := w.membership()
	c.remember(p.IdentityID, m, true)
	return m, nil
}

func (c *Client) SetRole(ctx context.Context, org uuid.UUID, as, identityID string, role Role) error {
	defer c.Forget(identityID)
	return c.do(ctx, http.MethodPut, "/organizations/"+org.String()+"/members/"+esc(identityID),
		map[string]string{"as": as, "role": string(role)}, nil)
}

func (c *Client) Remove(ctx context.Context, org uuid.UUID, as, identityID string) error {
	defer c.Forget(identityID)
	return c.do(ctx, http.MethodDelete, "/organizations/"+org.String()+"/members/"+esc(identityID)+"?as="+url.QueryEscape(as), nil, nil)
}

// Import brings a product's organizations over to urbangate. Only kaiin may.
func (c *Client) Import(ctx context.Context, s Snapshot) (Imported, error) {
	var out Imported
	err := c.do(ctx, http.MethodPut, "/organizations/import", s, &out)
	return out, err
}
