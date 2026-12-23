package domain

import "context"

type Repository interface {
	Load(ctx context.Context, id string) (*Highlight, error)
	Save(ctx context.Context, h *Highlight) error
	Delete(ctx context.Context, h *Highlight) error
}

// Filter narrows the highlights read; an empty field does not narrow.
type Filter struct {
	Author     string
	Target     string
	Containers []string
	WebPages   bool
	Tag        string
}

type Views interface {
	// Find is the highlights among ids that exist.
	Find(ctx context.Context, ids []string) ([]State, error)
	// List is every highlight by Author or kept in one of Containers that
	// matches the other fields; with neither set it lists nothing.
	List(ctx context.Context, f Filter) ([]State, error)
	// TagUses is how many of author's highlights carry each tag, by tag.
	TagUses(ctx context.Context, author string) (map[string]int, error)
}

// Containers is what the host knows of the containers highlights are kept
// in. The context adds no permission of its own: a highlight follows its
// container.
type Containers interface {
	// Reads tells whether person may read container.
	Reads(ctx context.Context, person, container string) (bool, error)
	// SharesAll tells whether container shows every highlight kept in it to
	// whoever reads it (a note), or only those its author chose to share (an
	// investigation).
	SharesAll(ctx context.Context, container string) (bool, error)
	// Of lists the containers person reads whose highlights they may see.
	Of(ctx context.Context, person string) ([]string, error)
	// OrganizationOf is the organization whose audit journal hears what is
	// shared in container; empty when it belongs to none.
	OrganizationOf(ctx context.Context, container string) (string, error)
	// Holds tells whether container, as person reads it, holds target, the
	// object a highlight kept in it marks; an investigation keeps only
	// passages of what it files.
	Holds(ctx context.Context, person, container, target string) (bool, error)
}

// Visible tells whether person sees the highlight: its author always, the
// readers of its container when the container shows it.
func Visible(ctx context.Context, c Containers, s State, person string) (bool, error) {
	if s.Author == person {
		return true, nil
	}
	if s.Container == "" || person == "" {
		return false, nil
	}
	reads, err := c.Reads(ctx, person, s.Container)
	if err != nil || !reads {
		return false, err
	}
	if s.Shared {
		return true, nil
	}
	return c.SharesAll(ctx, s.Container)
}

// Readable loads a highlight person may see.
func Readable(ctx context.Context, repo Repository, c Containers, id, person string) (*Highlight, error) {
	h, err := repo.Load(ctx, id)
	if err != nil {
		return nil, err
	}
	ok, err := Visible(ctx, c, h.State(), person)
	if err != nil {
		return nil, err
	}
	if !ok {
		return nil, ErrNotFound
	}
	return h, nil
}

// Seen keeps of all what person sees, asking about each container once.
func Seen(ctx context.Context, c Containers, all []State, person string) ([]State, error) {
	decided := map[string]bool{}
	out := make([]State, 0, len(all))
	for _, s := range all {
		if s.Author == person {
			out = append(out, s)
			continue
		}
		key := s.Container + "\x00" + map[bool]string{true: "shared", false: ""}[s.Shared]
		ok, known := decided[key]
		if !known {
			var err error
			if ok, err = Visible(ctx, c, s, person); err != nil {
				return nil, err
			}
			decided[key] = ok
		}
		if ok {
			out = append(out, s)
		}
	}
	return out, nil
}

// MayKeepIn tells whether person may keep a highlight in container; no
// container is always allowed.
func MayKeepIn(ctx context.Context, c Containers, person, container, target string) error {
	if container == "" {
		return nil
	}
	reads, err := c.Reads(ctx, person, container)
	if err != nil {
		return err
	}
	if !reads {
		return ErrContainer
	}
	holds, err := c.Holds(ctx, person, container, target)
	if err != nil {
		return err
	}
	if !holds {
		return ErrNotHeld
	}
	return nil
}
