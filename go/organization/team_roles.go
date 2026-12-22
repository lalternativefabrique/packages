package organization

import (
	"context"
	"errors"
	"net/http"
	"net/url"

	"github.com/google/uuid"
)

var (
	ErrInvalidTeamRoleName = errors.New("a team role's name is 1 to 40 characters")
	ErrTeamRoleTaken       = errors.New("the organization already has a team role by that name")
	ErrTeamRoleInUse       = errors.New("people hold this team role: name the one that replaces it")
	ErrUnknownTeamRole     = errors.New("the organization has no such team role")
)

// TeamRole is what a person does in a team, one of a list the organization
// keeps for all its teams, and how many people hold it. It grants nothing.
type TeamRole struct {
	ID     uuid.UUID `json:"id"`
	Name   string    `json:"name"`
	People int       `json:"people"`
}

func teamRolesPath(org uuid.UUID) string { return "/organizations/" + org.String() + "/team-roles" }

// TeamRoles are read for a member (as), or by the product itself when as is
// empty.
func (c *Client) TeamRoles(ctx context.Context, org uuid.UUID, as string) ([]TeamRole, error) {
	var out []TeamRole
	if err := c.do(ctx, http.MethodGet, teamRolesPath(org)+"?as="+url.QueryEscape(as), nil, &out); err != nil {
		return nil, err
	}
	return out, nil
}

func (c *Client) AddTeamRole(ctx context.Context, org uuid.UUID, as, name string) (TeamRole, error) {
	var out TeamRole
	err := c.do(ctx, http.MethodPost, teamRolesPath(org), map[string]string{"as": as, "name": name}, &out)
	return out, err
}

// RenameTeamRole renames it for everyone who holds it.
func (c *Client) RenameTeamRole(ctx context.Context, org, role uuid.UUID, as, name string) error {
	return c.do(ctx, http.MethodPatch, teamRolesPath(org)+"/"+role.String(), map[string]string{"as": as, "name": name}, nil)
}

// DeleteTeamRole gives replacement to everyone who held the role, which is
// also how two roles are merged. Without one, a role people hold is
// ErrTeamRoleInUse.
func (c *Client) DeleteTeamRole(ctx context.Context, org, role uuid.UUID, as string, replacement *uuid.UUID) error {
	q := url.Values{"as": {as}}
	if replacement != nil {
		q.Set("replacement", replacement.String())
	}
	return c.do(ctx, http.MethodDelete, teamRolesPath(org)+"/"+role.String()+"?"+q.Encode(), nil, nil)
}
