// Package organization is the client of the suite's organization, held by
// urbangate (urbangate ADR 0022): who belongs to which organization, with
// which role, and what urbangate allows them to do to it.
package organization

import (
	"errors"
	"time"

	"github.com/google/uuid"
)

type Role string

const (
	RoleOwner        Role = "owner"
	RoleAdmin        Role = "admin"
	RoleCollaborator Role = "collaborator"
)

func ParseRole(s string) (Role, error) {
	switch r := Role(s); r {
	case RoleOwner, RoleAdmin, RoleCollaborator:
		return r, nil
	}
	return "", ErrInvalid
}

// Action is the organization's own vocabulary. A product maps its features
// onto it; a grant on a product's own resource stays in that product.
type Action string

const (
	ActionMemberOf       Action = "member_of"
	ActionManageTeam     Action = "manage_team"
	ActionManageProducts Action = "manage_products"
	ActionManageDomain   Action = "manage_domain"
)

// ResourceType names an organization in an AuthZEN request.
const ResourceType = "urbangate:organization"

var (
	ErrNoOrganization    = errors.New("the person belongs to no organization")
	ErrNotFound          = errors.New("not found")
	ErrForbidden         = errors.New("the person may not do this to the organization")
	ErrOwnerOnly         = errors.New("only an owner changes an owner")
	ErrEmailMismatch     = errors.New("the invitation is for another email")
	ErrAlreadyInvited    = errors.New("the email already has a pending invitation")
	ErrAlreadyInOrg      = errors.New("the email already belongs to the organization")
	ErrAlreadyMember     = errors.New("the person already belongs to an organization")
	ErrLastOwner         = errors.New("the organization keeps at least one owner")
	ErrUnknownTeam       = errors.New("the organization has no such team")
	ErrTeamNamedTwice    = errors.New("an invitation names a team once")
	ErrInvalidPersonName = errors.New("a person's name is at most 120 characters")
	// ErrPersonalAccount refuses a personal account in an organization.
	ErrPersonalAccount = errors.New("the organization takes business accounts only")
	// ErrAddressPersonal refuses to open a business account at the address of a
	// personal one.
	ErrAddressPersonal = errors.New("the address already has a personal account")
	ErrAccountClosed   = errors.New("the business account at this address is closed")
	// ErrErased is a business account whose sign-in exists no more.
	ErrErased         = errors.New("the business account was erased")
	ErrInvalidAddress = errors.New("invalid email")
	ErrInvitationGone = errors.New("the invitation was accepted, revoked or has expired")
	ErrInvalid        = errors.New("invalid request")
	ErrInvalidName    = errors.New("an organization's name is 1 to 80 characters")
	// ErrUnavailable is urbangate not answering: the caller retries, and never
	// reads it as a refusal.
	ErrUnavailable = errors.New("organizations unavailable")
)

type Organization struct {
	ID   uuid.UUID
	Name string
}

// Membership is the organization a person belongs to, their role, and the
// actions urbangate allows them on it.
type Membership struct {
	Organization Organization
	Role         Role
	Allowed      []Action
}

func (m Membership) Allows(a Action) bool {
	for _, x := range m.Allowed {
		if x == a {
			return true
		}
	}
	return false
}

func (m Membership) IsMember() bool        { return m.Allows(ActionMemberOf) }
func (m Membership) ManagesTeam() bool     { return m.Allows(ActionManageTeam) }
func (m Membership) ManagesProducts() bool { return m.Allows(ActionManageProducts) }
func (m Membership) ManagesDomain() bool   { return m.Allows(ActionManageDomain) }

// Person is who a product speaks for.
type Person struct {
	IdentityID string
	Email      string
	Name       string
}

type Member struct {
	IdentityID string
	Email      string
	Name       string
	Role       Role
	JoinedAt   time.Time
}

type Invitation struct {
	ID             uuid.UUID
	OrganizationID uuid.UUID
	Organization   string
	Email          string
	Name           string
	Role           Role
	Teams          []InvitedTeam
	InviterEmail   string
	CreatedAt      time.Time
	ExpiresAt      time.Time
	AcceptedAt     *time.Time
	RevokedAt      *time.Time
}

// InvitedTeam is a team the person enters when they accept. RoleID is a role
// of the organization's list, nil for none. Team and Role are the names
// urbangate answers with; it does not read them.
type InvitedTeam struct {
	TeamID uuid.UUID
	RoleID *uuid.UUID
	Team   string
	Role   string
}

// Invitee is who an organization invites. Name stands until the person gives
// their own.
type Invitee struct {
	Email string
	Name  string
	Role  Role
	Teams []InvitedTeam
}

func (i Invitation) Pending(now time.Time) bool {
	return i.AcceptedAt == nil && i.RevokedAt == nil && now.Before(i.ExpiresAt)
}

// Snapshot is what a product held before urbangate did, brought over with
// its ids.
type Snapshot struct {
	Organizations []SnapshotOrganization `json:"organizations"`
	Members       []SnapshotMember       `json:"members"`
	Invitations   []SnapshotInvitation   `json:"invitations"`
}

type SnapshotOrganization struct {
	ID        uuid.UUID `json:"id"`
	Name      string    `json:"name"`
	CreatedAt time.Time `json:"created_at"`
}

type SnapshotMember struct {
	OrganizationID uuid.UUID `json:"organization_id"`
	IdentityID     string    `json:"identity_id"`
	Email          string    `json:"email"`
	Role           Role      `json:"role"`
	JoinedAt       time.Time `json:"joined_at"`
}

type SnapshotInvitation struct {
	ID             uuid.UUID  `json:"id"`
	OrganizationID uuid.UUID  `json:"organization_id"`
	Email          string     `json:"email"`
	Role           Role       `json:"role"`
	TokenHash      string     `json:"token_hash"`
	InvitedBy      *string    `json:"invited_by"`
	CreatedAt      time.Time  `json:"created_at"`
	ExpiresAt      time.Time  `json:"expires_at"`
	AcceptedAt     *time.Time `json:"accepted_at"`
	RevokedAt      *time.Time `json:"revoked_at"`
}

type Imported struct {
	Organizations int `json:"organizations"`
	Members       int `json:"members"`
	Invitations   int `json:"invitations"`
}
