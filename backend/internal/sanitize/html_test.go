package sanitize

import (
	"strings"
	"testing"
)

func TestHTMLAllowlist(t *testing.T) {
	tests := []struct {
		name, input        string
		contains, excludes []string
	}{
		{"keeps editor formatting", `<h2>Title</h2><p><strong>bold</strong><a href="https://example.com" title="safe">link</a></p>`, []string{"<h2>Title</h2>", "<strong>bold</strong>", `href="https://example.com"`}, []string{"script", "onclick"}},
		{"removes scripts and handlers", `<p onclick="evil()">ok<script>alert(1)</script><img src=x onerror=evil()></p>`, []string{"<p>ok</p>"}, []string{"script", "onclick", "img", "onerror"}},
		{"removes dangerous URL", `<a href="javascript:alert(1)">x</a>`, []string{"x"}, []string{"javascript:", "href="}},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got := HTML(tt.input)
			for _, want := range tt.contains {
				if !strings.Contains(got, want) {
					t.Errorf("output %q missing %q", got, want)
				}
			}
			for _, unwanted := range tt.excludes {
				if strings.Contains(strings.ToLower(got), unwanted) {
					t.Errorf("output %q contains %q", got, unwanted)
				}
			}
		})
	}
}
