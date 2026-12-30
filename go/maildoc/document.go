// Package maildoc writes mails from blocks: the document a person or a model
// edits, the theme its sender shares, and the HTML and text a reader receives.
package maildoc

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"strings"
	"unicode/utf8"
)

var ErrBadDocument = errors.New("the mail's blocks are not valid")

const (
	rootType  = "Page"
	maxBlocks = 30
	maxLine   = 200
	maxText   = 4000
	maxSteps  = 10
)

// Element is one block, in the shape @lalternative/pages saves its pages.
type Element struct {
	Type     string          `json:"type"`
	Props    json.RawMessage `json:"props"`
	Children []string        `json:"children"`
}

// Document is a mail's body: a root whose children are its blocks, in
// reading order.
type Document struct {
	Root     string             `json:"root"`
	Elements map[string]Element `json:"elements"`
}

type (
	Heading struct {
		Text string `json:"text"`
	}
	Text struct {
		Text string `json:"text"`
	}
	Button struct {
		Label string `json:"label"`
		URL   string `json:"url"`
	}
	Image struct {
		URL string `json:"url"`
		Alt string `json:"alt"`
	}
	Step struct {
		Title string `json:"title"`
		Text  string `json:"text,omitempty"`
	}
	Steps struct {
		Title string `json:"title,omitempty"`
		Items []Step `json:"items"`
	}
	// Code is a one-time code, shown large enough to be copied by hand.
	Code struct {
		Value string `json:"value"`
	}
	Detail struct {
		Label string `json:"label"`
		Value string `json:"value"`
	}
	// Details lists facts, an amount or a date, each under its label.
	Details struct {
		Items []Detail `json:"items"`
	}
	Divider struct{}
)

// Blocks reads the document's blocks in order, refusing any the catalog does
// not know or whose content breaks its limits.
func (d Document) Blocks() ([]any, error) {
	root, ok := d.Elements[d.Root]
	if !ok || root.Type != rootType {
		return nil, fmt.Errorf("%w: no root", ErrBadDocument)
	}
	if len(root.Children) == 0 || len(root.Children) > maxBlocks || len(d.Elements) != len(root.Children)+1 {
		return nil, fmt.Errorf("%w: 1 to %d blocks under the root", ErrBadDocument, maxBlocks)
	}
	seen := map[string]bool{d.Root: true}
	blocks := make([]any, 0, len(root.Children))
	for _, id := range root.Children {
		e, ok := d.Elements[id]
		if !ok || seen[id] || len(e.Children) > 0 {
			return nil, fmt.Errorf("%w: block %q", ErrBadDocument, id)
		}
		seen[id] = true
		b, err := e.block()
		if err != nil {
			return nil, fmt.Errorf("%w: block %q: %w", ErrBadDocument, id, err)
		}
		blocks = append(blocks, b)
	}
	return blocks, nil
}

func (e Element) block() (any, error) {
	switch e.Type {
	case "Heading":
		b, err := props[Heading](e.Props)
		return b, errors.Join(err, within("text", b.Text, maxLine))
	case "Text":
		b, err := props[Text](e.Props)
		return b, errors.Join(err, within("text", b.Text, maxText))
	case "Button":
		b, err := props[Button](e.Props)
		return b, errors.Join(err, within("label", b.Label, maxLine), link(b.URL))
	case "Image":
		b, err := props[Image](e.Props)
		return b, errors.Join(err, within("alt", b.Alt, maxLine), secure(b.URL))
	case "Steps":
		b, err := props[Steps](e.Props)
		if len(b.Items) == 0 || len(b.Items) > maxSteps || utf8.RuneCountInString(b.Title) > maxLine {
			err = errors.Join(err, errors.New("1 to 10 steps"))
		}
		for _, s := range b.Items {
			if utf8.RuneCountInString(s.Text) > maxText {
				err = errors.Join(err, errors.New("step text"))
			}
			err = errors.Join(err, within("step", s.Title, maxLine))
		}
		return b, err
	case "Code":
		b, err := props[Code](e.Props)
		return b, errors.Join(err, within("value", b.Value, maxLine))
	case "Details":
		b, err := props[Details](e.Props)
		if len(b.Items) == 0 || len(b.Items) > maxSteps {
			err = errors.Join(err, errors.New("1 to 10 details"))
		}
		for _, i := range b.Items {
			err = errors.Join(err, within("label", i.Label, maxLine), within("value", i.Value, maxLine))
		}
		return b, err
	case "Divider":
		return props[Divider](e.Props)
	}
	return nil, fmt.Errorf("unknown type %q", e.Type)
}

func props[T any](raw json.RawMessage) (T, error) {
	var out T
	dec := json.NewDecoder(bytes.NewReader(raw))
	dec.DisallowUnknownFields()
	err := dec.Decode(&out)
	return out, err
}

func within(field, s string, most int) error {
	if strings.TrimSpace(s) == "" || utf8.RuneCountInString(s) > most {
		return fmt.Errorf("%s is empty or too long", field)
	}
	return nil
}

// link is an address, or the one variable that will hold it.
func link(raw string) error {
	if _, ok := soleVariable(raw); ok {
		return nil
	}
	return secure(raw)
}

func secure(raw string) error {
	u, err := url.Parse(raw)
	if err != nil || u.Scheme != "https" || u.Host == "" || u.User != nil || len(raw) > 2000 {
		return errors.New("a link is a full https address")
	}
	return nil
}

// web accepts what a caller fills a link with; a development address has no https.
func web(raw string) bool {
	u, err := url.Parse(raw)
	return err == nil && (u.Scheme == "https" || u.Scheme == "http") && u.Host != "" && len(raw) <= 2000
}
