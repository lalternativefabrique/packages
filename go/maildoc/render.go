package maildoc

import (
	"cmp"
	"fmt"
	"html"
	"net/url"
	"regexp"
	"strings"
)

// Mail is what is written for one recipient.
type Mail struct {
	Subject  string
	Document Document
	// Preheader is the line a mailbox shows after the subject.
	Preheader string
	Variables []Variable
	Values    map[string]string
	// Locale is the language of the mail, French when empty.
	Locale string
	// Handwritten drops the frame of a mail that opens without a heading, so
	// that it reads as typed by hand.
	Handwritten bool
}

// Rendered is a mail ready to be sent; Missing names the variables nobody
// filled, which forbid sending it.
type Rendered struct {
	Subject string
	HTML    string
	Text    string
	Missing []string
}

type markup string

type renderer struct {
	theme Theme
	mail  Mail
}

const (
	defaultSans = "Geist,Inter,'Helvetica Neue',Helvetica,Arial,sans-serif"
	serifStack  = "Newsreader,Georgia,'Times New Roman',serif"
	tableOpen   = `<table role="presentation" cellpadding="0" cellspacing="0" border="0" `
)

func text(s string) string {
	return strings.ReplaceAll(html.EscapeString(s), "\n", "<br>")
}

func (r *renderer) sans() string {
	if r.theme.Font == "" {
		return defaultSans
	}
	return r.theme.Font + "," + defaultSans
}

func (r *renderer) titleFont(size int) string {
	if r.theme.Titles == Serif {
		return fmt.Sprintf("400 %dpx/1.15 %s", size, serifStack)
	}
	return fmt.Sprintf("300 %dpx/1.15 %s", size, r.sans())
}

func (r *renderer) centered() bool { return r.theme.Layout == Card || r.theme.Layout == Poster }

func (r *renderer) align() string {
	if r.centered() {
		return `align="center"`
	}
	return ""
}

func (r *renderer) sides() string {
	if r.centered() {
		return "auto"
	}
	return "0"
}

func (r *renderer) radius() string {
	switch r.theme.Corners {
	case Square:
		return "0"
	case Round:
		return "24px"
	}
	return "6px"
}

// Render writes a mail for one recipient: tables and inline styles, which
// every mail reader shows, and the same content as plain text.
func Render(t Theme, m Mail) (Rendered, error) {
	t, err := ValidTheme(t)
	if err != nil {
		return Rendered{}, err
	}
	if err := CheckVariables(m.Subject, m.Document, m.Variables); err != nil {
		return Rendered{}, err
	}
	blocks, err := m.Document.Blocks()
	if err != nil {
		return Rendered{}, err
	}
	f := &filler{vars: m.Variables, values: m.Values}
	r := &renderer{theme: t, mail: m}
	subject := strings.NewReplacer("\r", " ", "\n", " ").Replace(f.fill(m.Subject))
	header := ""
	var body strings.Builder
	var lines []string
	for i, b := range blocks {
		b = f.keep(b)
		if b == nil {
			continue
		}
		lines = append(lines, plain(b))
		if h, ok := b.(Heading); ok && i == 0 {
			header = r.header(h.Text)
			continue
		}
		body.WriteString(r.block(b))
	}
	preheader := ""
	if !f.lacks(m.Preheader) {
		preheader = f.fill(m.Preheader)
	}
	return Rendered{
		Subject: subject,
		HTML:    r.page(subject, preheader, header, body.String()),
		Text:    strings.TrimSpace(strings.Join(lines, "\n\n")) + "\n",
		Missing: f.missing,
	}, nil
}

func (r *renderer) header(title string) string {
	filled := r.theme.Layout == Band || r.theme.Layout == Poster
	ink, class := InkOn(r.theme.Header), ""
	if !filled {
		ink, class = "#1b1a22", " ink"
	}
	size, gap, pad := 42, 52, "34px 40px 46px"
	switch r.theme.Layout {
	case Poster:
		size, gap, pad = 54, 64, "44px 40px 64px"
	case Card, Letter, Rule:
		size, gap, pad = 32, 32, "38px 40px 0"
	}
	style, fill := "padding:"+pad, ""
	if filled {
		style = "background-color:" + r.theme.Header + ";" + halos(r.theme.Glows) + style
		fill = `bgcolor="` + r.theme.Header + `" `
	}
	if r.centered() {
		style += ";text-align:center"
	}
	inner := r.signature(ink, class) + fmt.Sprintf(`<h1 class="title%s" style="margin:%dpx 0 0;font:%s;letter-spacing:-.02em;color:%s">%s</h1>`,
		class, gap, r.titleFont(size), ink, text(title))
	if r.theme.Frame == "" || r.theme.Layout != Band {
		return fmt.Sprintf(`<tr><td %sclass="in" style="%s">%s</td></tr>`, fill, style, inner)
	}
	return fmt.Sprintf(`<tr><td bgcolor="%s" class="frame" style="background-color:%s;%spadding:30px 0 0 30px">`+tableOpen+`width="100%%" style="border-collapse:separate"><tr><td %sclass="in" style="%s;border-radius:14px 0 0 0">%s</td></tr></table></td></tr>`,
		r.theme.Frame, r.theme.Frame, shade(r.theme.Frame, r.theme.FrameEnd), fill, style, inner)
}

func (r *renderer) signature(ink, class string) string {
	var cells string
	logo := r.theme.Logo != "" && r.theme.Signature != NameOnly
	if logo {
		cells = fmt.Sprintf(`<td style="padding-right:10px"><img src="%s" height="28" alt="%s" style="display:block;height:28px;width:auto;max-width:180px;border-radius:7px"></td>`,
			html.EscapeString(r.theme.Logo), html.EscapeString(r.theme.Name))
	}
	if !logo || r.theme.Signature != LogoOnly {
		cells += fmt.Sprintf(`<td class="%s" style="font:600 19px/28px %s;color:%s">%s</td>`, strings.TrimSpace(class), r.sans(), ink, html.EscapeString(r.theme.Name))
	}
	return fmt.Sprintf(tableOpen+`%s style="margin:0 %s"><tr>%s</tr></table>`, r.align(), r.sides(), cells)
}

// halos and shade are drawn over a plain colour, which the mail readers that
// know no gradient keep.
func halos(glows []string) string {
	var out []string
	for i, g := range glows {
		at := []string{"12% 0%", "88% 8%", "50% -10%"}[i%maxGlows]
		out = append(out, fmt.Sprintf("radial-gradient(circle at %s,%s66,%s00 58%%)", at, g, g))
	}
	if out == nil {
		return ""
	}
	return "background-image:" + strings.Join(out, ",") + ";"
}

func shade(from, to string) string {
	if to == "" {
		return ""
	}
	return fmt.Sprintf("background-image:linear-gradient(160deg,%s,%s);", from, to)
}

func (r *renderer) block(b any) string {
	switch b := b.(type) {
	case Heading:
		return fmt.Sprintf(`<h2 class="ink" style="margin:28px 0 12px;font:%s;color:#1b1a22">%s</h2>`, r.titleFont(26), text(b.Text))
	case Text:
		return fmt.Sprintf(`<p class="ink" style="margin:0 0 16px;font:400 16px/1.6 %s;color:#1b1a22">%s</p>`, r.sans(), text(b.Text))
	case markup:
		return fmt.Sprintf(`<div class="ink" style="margin:0 0 16px;font:400 16px/1.6 %s;color:#1b1a22">%s</div>`, r.sans(), string(b))
	case Code:
		return fmt.Sprintf(`<p class="ink code" style="margin:26px 0;padding:22px 12px;background:#f5f3ef;border-radius:%s;text-align:center;font:600 34px/1.2 ui-monospace,Menlo,Consolas,monospace;letter-spacing:6px;color:#1b1a22">%s</p>`, r.radius(), text(b.Value))
	case Details:
		var out strings.Builder
		out.WriteString(tableOpen + `width="100%" style="margin:24px 0">`)
		for _, i := range b.Items {
			fmt.Fprintf(&out, `<tr><td class="soft line" align="left" style="text-align:left;padding:12px 16px 12px 0;border-top:1px solid #e6e2da;font:400 15px/1.5 %s;color:#64605a">%s</td><td class="ink line" align="right" style="text-align:right;padding:12px 0;border-top:1px solid #e6e2da;font:500 15px/1.5 %s;color:#1b1a22">%s</td></tr>`,
				r.sans(), text(i.Label), r.sans(), text(i.Value))
		}
		out.WriteString(`</table>`)
		return out.String()
	case Button:
		return fmt.Sprintf(tableOpen+`%s style="margin:26px %s 28px"><tr><td bgcolor="%s" style="background:%s;border-radius:%s"><a href="%s" style="display:inline-block;padding:15px 24px;font:600 15px/1 %s;color:%s;text-decoration:none">%s</a></td></tr></table>`,
			r.align(), r.sides(), r.theme.Button, r.theme.Button, r.radius(), html.EscapeString(b.URL), r.sans(), InkOn(r.theme.Button), text(b.Label))
	case Image:
		return fmt.Sprintf(`<img src="%s" width="520" alt="%s" style="display:block;width:100%%;max-width:520px;height:auto;margin:24px 0;border-radius:8px">`, html.EscapeString(b.URL), html.EscapeString(b.Alt))
	case Steps:
		var out strings.Builder
		if b.Title != "" {
			fmt.Fprintf(&out, `<p class="soft" style="margin:36px 0 6px;font:500 14px/1.4 %s;color:#64605a">%s</p>`, r.sans(), text(b.Title))
		}
		out.WriteString(tableOpen + `width="100%" style="margin:0 0 24px">`)
		for _, s := range b.Items {
			fmt.Fprintf(&out, `<tr><td class="line" align="left" style="text-align:left;padding:16px 0;border-top:1px solid #e6e2da"><p class="ink" style="margin:0;font:500 16px/1.4 %s;color:#1b1a22">%s</p>`, r.sans(), text(s.Title))
			if s.Text != "" {
				fmt.Fprintf(&out, `<p class="soft" style="margin:3px 0 0;font:400 15px/1.55 %s;color:#64605a">%s</p>`, r.sans(), text(s.Text))
			}
			out.WriteString(`</td></tr>`)
		}
		out.WriteString(`</table>`)
		return out.String()
	case Divider:
		return `<hr class="line" style="border:0;border-top:1px solid #e6e2da;margin:28px 0">`
	}
	return ""
}

func plain(b any) string {
	switch b := b.(type) {
	case Heading:
		return b.Text
	case Text:
		return b.Text
	case markup:
		return plainOf(string(b))
	case Code:
		return b.Value
	case Details:
		lines := []string{}
		for _, i := range b.Items {
			lines = append(lines, i.Label+": "+i.Value)
		}
		return strings.Join(lines, "\n")
	case Button:
		return b.Label + ": " + b.URL
	case Image:
		return b.Alt
	case Steps:
		lines := []string{}
		if b.Title != "" {
			lines = append(lines, b.Title)
		}
		for _, s := range b.Items {
			line := "- " + s.Title
			if s.Text != "" {
				line += ": " + s.Text
			}
			lines = append(lines, line)
		}
		return strings.Join(lines, "\n")
	}
	return "—"
}

var (
	breaks = regexp.MustCompile(`(?i)<br\s*/?>|</(p|div|li|h[1-6]|blockquote|pre)>`)
	tags   = regexp.MustCompile(`<[^>]*>`)
)

func plainOf(s string) string {
	return strings.TrimSpace(html.UnescapeString(tags.ReplaceAllString(breaks.ReplaceAllString(s, "\n"), "")))
}

const darkStyle = `<style>@media(max-width:480px){.out{padding:0!important}.in{padding-left:22px!important;padding-right:22px!important}.frame{padding:18px 0 0 18px!important}.title{font-size:32px!important}.code{font-size:28px!important;letter-spacing:3px!important}}
@media(prefers-color-scheme:dark){.bg{background:#0d0c11!important}.card{background:#17161c!important}.ink{color:#f3efe8!important}.code{background:#24222b!important}.soft,.soft a{color:#a7a196!important}.line{border-color:#2c2a33!important}}</style>`

func (r *renderer) footer() string {
	var parts []string
	if r.theme.Footer != "" {
		parts = append(parts, text(r.theme.Footer))
	}
	if u, err := url.Parse(r.theme.Site); err == nil && u.Host != "" {
		parts = append(parts, fmt.Sprintf(`%s · <a href="%s" style="color:#64605a">%s</a>`, html.EscapeString(r.theme.Name), html.EscapeString(r.theme.Site), html.EscapeString(u.Host)))
	}
	if parts == nil {
		return html.EscapeString(r.theme.Name)
	}
	return strings.Join(parts, "<br>")
}

func (r *renderer) page(subject, preheader, header, body string) string {
	head := `<!doctype html><html lang="` + html.EscapeString(cmp.Or(r.mail.Locale, "fr")) + `"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light dark"><title>` + html.EscapeString(subject) + `</title>` + darkStyle + `</head>`
	hidden := ""
	if preheader != "" {
		hidden = `<div style="display:none;max-height:0;overflow:hidden">` + html.EscapeString(preheader) + `</div>`
	}
	foot := r.footer()
	if header == "" && r.mail.Handwritten {
		if r.theme.Logo != "" {
			foot = fmt.Sprintf(`<img src="%s" height="32" alt="" style="display:block;height:32px;width:auto;margin:0 0 10px;border-radius:8px">`, html.EscapeString(r.theme.Logo)) + foot
		}
		return head + `<body class="card" style="margin:0;background:#ffffff">` + hidden + `<div class="in" style="max-width:600px;padding:24px 28px">` + body +
			`<div class="soft" style="margin:26px 0 0;font:400 12px/1.6 ` + r.sans() + `;color:#64605a">` + foot + `</div></div></body></html>`
	}
	bg, card, pad, text := "#f5f3ef", "max-width:600px;background:#ffffff", "38px 40px 30px", ""
	class := "bg"
	switch r.theme.Layout {
	case Letter:
		bg, class = "#ffffff", "card"
	case Card:
		card += ";border-radius:14px;overflow:hidden"
	case Rule:
		card += ";border-top:4px solid " + r.theme.Header
	}
	if header != "" && (r.theme.Layout == Letter || r.theme.Layout == Card || r.theme.Layout == Rule) {
		pad = "22px 40px 30px"
	}
	if r.centered() {
		text = ";text-align:center"
	}
	return head + `<body class="` + class + `" style="margin:0;background:` + bg + `">` + hidden + tableOpen + `width="100%"><tr><td class="out" align="center" style="padding:26px 14px">` +
		tableOpen + `width="100%" class="card" style="` + card + `">` + header +
		`<tr><td class="in" style="padding:` + pad + text + `">` + body + `</td></tr><tr><td class="in soft line" style="padding:20px 40px 26px;border-top:1px solid #e6e2da;font:400 13px/1.65 ` + r.sans() + `;color:#64605a` + text + `">` + foot +
		`</td></tr></table></td></tr></table></body></html>`
}
