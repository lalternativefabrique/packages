package organization

import (
	"context"
	"errors"
	"net/http"
	"net/url"
	"time"

	"github.com/google/uuid"
)

// TeamResourceType names a team in an AuthZEN request; its one action is
// member_of.
const TeamResourceType = "urbangate:team"

var (
	ErrInvalidTeamName = errors.New("a team's name is 1 to 80 characters")
	ErrTeamNameTaken   = errors.New("the organization already has a team by that name")
	ErrNotInTeamOrg    = errors.New("only a member of the organization joins one of its teams")
	ErrInvalidTeamRole = errors.New("a role in a team is at most 40 characters")
)

// TeamMember is a member of the organization in a team, with their role there:
// one of its TeamRoles and that role's name, nil and empty when they hold none.
type TeamMember struct {
	IdentityID string     `json:"identity_id"`
	RoleID     *uuid.UUID `json:"role_id,omitempty"`
	Role       string     `json:"role"`
	AddedAt    time.Time  `json:"added_at"`
}

// Team is a group of an organization's members. It grants nothing by itself.
type Team struct {
	ID        uuid.UUID    `json:"id"`
	Name      string       `json:"name"`
	CreatedAt time.Time    `json:"created_at"`
	Members   []TeamMember `json:"members"`
}

// Has is whether the person is in the team.
func (t Team) Has(identityID string) bool {
	for _, m := range t.Members {
		if m.IdentityID == identityID {
			return true
		}
	}
	return false
}

func teamsPath(org uuid.UUID) string { return "/organizations/" + org.String() + "/teams" }

// Teams are read for a member (as), or by the product itself when as is empty.
func (c *Client) Teams(ctx context.Context, org uuid.UUID, as string) ([]Team, error) {
	var out []Team
	if err := c.do(ctx, http.MethodGet, teamsPath(org)+"?as="+url.QueryEscape(as), nil, &out); err != nil {
		return nil, err
	}
	return out, nil
}

func (c *Client) CreateTeam(ctx context.Context, org uuid.UUID, as, name string) (Team, error) {
	var out Team
	err := c.do(ctx, http.MethodPost, teamsPath(org), map[string]string{"as": as, "name": name}, &out)
	return out, err
}

func (c *Client) RenameTeam(ctx context.Context, org, team uuid.UUID, as, name string) error {
	return c.do(ctx, http.MethodPatch, teamsPath(org)+"/"+team.String(), map[string]string{"as": as, "name": name}, nil)
}

func (c *Client) DeleteTeam(ctx context.Context, org, team uuid.UUID, as string) error {
	return c.do(ctx, http.MethodDelete, teamsPath(org)+"/"+team.String()+"?as="+url.QueryEscape(as), nil, nil)
}

// PutTeamMemberRole adds a member of the organization to the team with a role
// of its list, or changes their role there; nil is no role.
func (c *Client) PutTeamMemberRole(ctx context.Context, org, team uuid.UUID, as, identityID string, role *uuid.UUID) error {
	return c.do(ctx, http.MethodPut, teamsPath(org)+"/"+team.String()+"/members/"+esc(identityID), struct {
		As     string     `json:"as"`
		RoleID *uuid.UUID `json:"role_id,omitempty"`
	}{as, role}, nil)
}

// PutTeamMember is PutTeamMemberRole by the role's name, which joins the
// organization's list when it is not there yet.
func (c *Client) PutTeamMember(ctx context.Context, org, team uuid.UUID, as, identityID, role string) error {
	return c.do(ctx, http.MethodPut, teamsPath(org)+"/"+team.String()+"/members/"+esc(identityID),
		map[string]string{"as": as, "role": role}, nil)
}

func (c *Client) RemoveTeamMember(ctx context.Context, org, team uuid.UUID, as, identityID string) error {
	return c.do(ctx, http.MethodDelete, teamsPath(org)+"/"+team.String()+"/members/"+esc(identityID)+"?as="+url.QueryEscape(as), nil, nil)
}

// InTeam is whether the person is in the team, as urbangate answers it.
func (c *Client) InTeam(ctx context.Context, identityID string, team uuid.UUID) (bool, error) {
	var out struct {
		Decision bool `json:"decision"`
	}
	err := c.do(ctx, http.MethodPost, "/access/v1/evaluation", evaluationWire{
		Subject:  map[string]string{"type": "user", "id": identityID},
		Action:   map[string]string{"name": string(ActionMemberOf)},
		Resource: map[string]string{"type": TeamResourceType, "id": team.String()},
	}, &out)
	return out.Decision, err
}
