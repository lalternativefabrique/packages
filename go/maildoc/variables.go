package maildoc

import (
	"encoding/json"
	"errors"
	"fmt"
	"regexp"
	"slices"
	"strings"
)

var (
	ErrVariable     = errors.New("the mail holds an unknown variable")
	ErrMisplacedVar = errors.New("a variable is used where it cannot be")
)

type VariableKind string

const (
	Plain VariableKind = ""
	// Greeting is the reader's name: without it, it leaves its sentence along
	// with the comma before it.
	Greeting VariableKind = "greeting"
	// Link is the whole address of a button.
	Link VariableKind = "link"
	// Markup is HTML the caller already sanitized: the whole of a text block.
	Markup VariableKind = "markup"
)

// Variable is a {{name}} filled for each recipient. A block or a row that
// needs an Optional one nobody filled is left out.
type Variable struct {
	Name     string
	Kind     VariableKind
	Optional bool
}

var placeholder = regexp.MustCompile(`\{\{\s*(\w+)\s*\}\}`)

func soleVariable(text string) (string, bool) {
	text = strings.TrimSpace(text)
	m := placeholder.FindStringSubmatch(text)
	if m == nil || m[0] != text {
		return "", false
	}
	return m[1], true
}

func find(vars []Variable, name string) (Variable, bool) {
	i := slices.IndexFunc(vars, func(v Variable) bool { return v.Name == name })
	if i < 0 {
		return Variable{}, false
	}
	return vars[i], true
}

// CheckVariables refuses a subject or a document whose variables are not in
// vars, or stand where their kind cannot.
func CheckVariables(subject string, d Document, vars []Variable) error {
	if err := checkText(subject, vars, false); err != nil {
		return err
	}
	blocks, err := d.Blocks()
	if err != nil {
		return err
	}
	for _, b := range blocks {
		if err := checkBlock(b, vars); err != nil {
			return err
		}
	}
	return nil
}

func checkBlock(b any, vars []Variable) error {
	switch b := b.(type) {
	case Text:
		return checkText(b.Text, vars, true)
	case Button:
		if name, ok := soleVariable(b.URL); ok {
			if v, known := find(vars, name); !known {
				return fmt.Errorf("%w: %s", ErrVariable, name)
			} else if v.Kind != Link {
				return fmt.Errorf("%w: %s is not a link", ErrMisplacedVar, name)
			}
		} else if placeholder.MatchString(b.URL) {
			return fmt.Errorf("%w: a button's address is one variable or none", ErrMisplacedVar)
		}
		return checkText(b.Label, vars, false)
	case Image:
		if placeholder.MatchString(b.URL) {
			return fmt.Errorf("%w: an image's address holds none", ErrMisplacedVar)
		}
		return checkText(b.Alt, vars, false)
	}
	raw, err := json.Marshal(b)
	if err != nil {
		return err
	}
	return checkText(string(raw), vars, false)
}

func checkText(text string, vars []Variable, textBlock bool) error {
	for _, m := range placeholder.FindAllStringSubmatch(text, -1) {
		v, ok := find(vars, m[1])
		if !ok {
			return fmt.Errorf("%w: %s", ErrVariable, m[1])
		}
		if v.Kind == Markup {
			if name, sole := soleVariable(text); !textBlock || !sole || name != v.Name {
				return fmt.Errorf("%w: %s fills a text block alone", ErrMisplacedVar, v.Name)
			}
		}
	}
	return nil
}

type filler struct {
	vars    []Variable
	values  map[string]string
	missing []string
}

func (f *filler) value(name string) string { return strings.TrimSpace(f.values[name]) }

func (f *filler) fill(text string) string {
	for _, v := range f.vars {
		if v.Kind == Greeting && v.Optional && f.value(v.Name) == "" {
			text = regexp.MustCompile(`,?[ \n]*\{\{\s*`+regexp.QuoteMeta(v.Name)+`\s*\}\}`).ReplaceAllString(text, "")
		}
	}
	return placeholder.ReplaceAllStringFunc(text, func(m string) string {
		name := placeholder.FindStringSubmatch(m)[1]
		if v := f.value(name); v != "" {
			return v
		}
		if !slices.Contains(f.missing, name) {
			f.missing = append(f.missing, name)
		}
		return "[" + name + "]"
	})
}

// lacks says whether a text waits for an optional variable nobody filled.
func (f *filler) lacks(texts ...string) bool {
	for _, text := range texts {
		for _, m := range placeholder.FindAllStringSubmatch(text, -1) {
			if v, ok := find(f.vars, m[1]); ok && v.Optional && v.Kind != Greeting && f.value(v.Name) == "" {
				return true
			}
		}
	}
	return false
}

// keep fills a block and answers nil for one that is left out.
func (f *filler) keep(b any) any {
	switch b := b.(type) {
	case Heading:
		if !f.lacks(b.Text) {
			return Heading{f.fill(b.Text)}
		}
	case Text:
		if name, ok := soleVariable(b.Text); ok {
			if v, known := find(f.vars, name); known && v.Kind == Markup {
				if value := f.fill(b.Text); !f.lacks(b.Text) {
					return markup(value)
				}
				return nil
			}
		}
		if !f.lacks(b.Text) {
			return Text{f.fill(b.Text)}
		}
	case Button:
		if f.lacks(b.Label, b.URL) {
			return nil
		}
		b.Label, b.URL = f.fill(b.Label), f.fill(b.URL)
		if web(b.URL) {
			return b
		}
	case Image:
		b.Alt = f.fill(b.Alt)
		return b
	case Steps:
		out := Steps{}
		if !f.lacks(b.Title) {
			out.Title = f.fill(b.Title)
		}
		for _, s := range b.Items {
			if !f.lacks(s.Title, s.Text) {
				out.Items = append(out.Items, Step{f.fill(s.Title), f.fill(s.Text)})
			}
		}
		if out.Items != nil {
			return out
		}
	case Code:
		if !f.lacks(b.Value) {
			return Code{f.fill(b.Value)}
		}
	case Details:
		out := Details{}
		for _, i := range b.Items {
			if !f.lacks(i.Label, i.Value) {
				out.Items = append(out.Items, Detail{f.fill(i.Label), f.fill(i.Value)})
			}
		}
		if out.Items != nil {
			return out
		}
	case Divider:
		return b
	}
	return nil
}
