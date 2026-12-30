package sanitize

import "github.com/microcosm-cc/bluemonday"

var richTextPolicy = bluemonday.NewPolicy().
	AllowElements("p", "br", "strong", "b", "em", "i", "u", "s", "del", "h2", "h3", "ul", "ol", "li", "blockquote", "pre", "code", "hr", "a", "img").
	AllowAttrs("href", "title").OnElements("a").
	AllowAttrs("src", "alt", "title").OnElements("img").
	AllowRelativeURLs(true).
	AllowURLSchemes("http", "https", "mailto")

func HTML(value string) string {
	return richTextPolicy.Sanitize(value)
}
