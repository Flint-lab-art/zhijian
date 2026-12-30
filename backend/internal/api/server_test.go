package api

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"

	"zhijian/backend/internal/database"
	"zhijian/backend/internal/model"
)

func testServer(t *testing.T) http.Handler {
	t.Helper()
	db, err := database.Open(filepath.Join(t.TempDir(), "test.db"))
	if err != nil {
		t.Fatal(err)
	}
	sqlDB, err := db.DB()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = sqlDB.Close() })
	return New(db)
}

func request(t *testing.T, h http.Handler, method, path, body string) *httptest.ResponseRecorder {
	t.Helper()
	req := httptest.NewRequest(method, path, strings.NewReader(body))
	if body != "" {
		req.Header.Set("Content-Type", "application/json")
	}
	res := httptest.NewRecorder()
	h.ServeHTTP(res, req)
	return res
}

func TestHealthAndNoteLifecycle(t *testing.T) {
	h := testServer(t)
	if got := request(t, h, http.MethodGet, "/api/health", ""); got.Code != http.StatusOK || !strings.Contains(got.Body.String(), `"status":"ok"`) {
		t.Fatalf("health: %d %s", got.Code, got.Body)
	}
	created := request(t, h, http.MethodPost, "/api/notes", `{"title":"  Ideas  ","body":"plain <script>text</script>","tags":[" go ","go",""]}`)
	if created.Code != http.StatusCreated {
		t.Fatalf("create note: %d %s", created.Code, created.Body)
	}
	var note model.Note
	if err := json.Unmarshal(created.Body.Bytes(), &note); err != nil {
		t.Fatal(err)
	}
	if note.Title != "Ideas" || note.Body != "plain <script>text</script>" || len(note.Tags) != 1 || note.Tags[0] != "go" {
		t.Fatalf("unexpected note: %+v", note)
	}
	if got := request(t, h, http.MethodPost, "/api/notes", `{"body":"   ","tags":[]}`); got.Code != http.StatusBadRequest {
		t.Fatalf("blank note created: %d %s", got.Code, got.Body)
	}
	if got := request(t, h, http.MethodGet, "/api/notes/"+itoa(note.ID), ""); got.Code != http.StatusOK {
		t.Fatalf("get note: %d %s", got.Code, got.Body)
	}
	if got := request(t, h, http.MethodGet, "/api/notes?q=Ideas", ""); got.Code != http.StatusOK || !strings.Contains(got.Body.String(), "Ideas") {
		t.Fatalf("search note: %d %s", got.Code, got.Body)
	}
	updated := request(t, h, http.MethodPut, "/api/notes/"+itoa(note.ID), `{"title":"Updated","body":"new","tags":[]}`)
	if updated.Code != http.StatusOK || !strings.Contains(updated.Body.String(), "Updated") {
		t.Fatalf("update note: %d %s", updated.Code, updated.Body)
	}
	if got := request(t, h, http.MethodPut, "/api/notes/"+itoa(note.ID), `{"body":"  ","tags":[]}`); got.Code != http.StatusBadRequest {
		t.Fatalf("blank note update accepted: %d %s", got.Code, got.Body)
	}
	if got := request(t, h, http.MethodGet, "/api/notes/"+itoa(note.ID), ""); !strings.Contains(got.Body.String(), `"body":"new"`) {
		t.Fatalf("blank update changed saved note: %s", got.Body)
	}
	if got := request(t, h, http.MethodDelete, "/api/notes/"+itoa(note.ID), ""); got.Code != http.StatusNoContent {
		t.Fatalf("delete note: %d", got.Code)
	}
	if got := request(t, h, http.MethodGet, "/api/notes/"+itoa(note.ID), ""); got.Code != http.StatusNotFound {
		t.Fatalf("missing note: %d", got.Code)
	}
}

func TestBookAndChapterLifecycleSanitizesHTML(t *testing.T) {
	h := testServer(t)
	createdBook := request(t, h, http.MethodPost, "/api/books", `{"title":"  Handbook ","description":"desc","tags":["writing"]}`)
	if createdBook.Code != http.StatusCreated {
		t.Fatalf("create book: %d %s", createdBook.Code, createdBook.Body)
	}
	var book model.Book
	if err := json.Unmarshal(createdBook.Body.Bytes(), &book); err != nil {
		t.Fatal(err)
	}
	bookPath := "/api/books/" + itoa(book.ID)
	books := request(t, h, http.MethodGet, "/api/books", "")
	if books.Code != http.StatusOK || !strings.Contains(books.Body.String(), "Handbook") {
		t.Fatalf("list books: %d %s", books.Code, books.Body)
	}
	created := request(t, h, http.MethodPost, bookPath+"/chapters", `{"title":"Start","content_html":"<h2>Welcome</h2><script>bad()</script><p onclick=bad()>safe</p>"}`)
	if created.Code != http.StatusCreated || strings.Contains(created.Body.String(), "script") || strings.Contains(created.Body.String(), "onclick") {
		t.Fatalf("chapter sanitization: %d %s", created.Code, created.Body)
	}
	var chapter model.Chapter
	if err := json.Unmarshal(created.Body.Bytes(), &chapter); err != nil {
		t.Fatal(err)
	}
	chapters := request(t, h, http.MethodGet, bookPath+"/chapters", "")
	if chapters.Code != http.StatusOK || !strings.Contains(chapters.Body.String(), "Welcome") {
		t.Fatalf("list chapters: %d %s", chapters.Code, chapters.Body)
	}
	if got := request(t, h, http.MethodGet, bookPath+"/chapters/"+itoa(chapter.ID), ""); got.Code != http.StatusOK {
		t.Fatalf("get chapter: %d", got.Code)
	}
	updatedBook := request(t, h, http.MethodPut, bookPath, `{"title":"Edited Handbook","description":"updated","tags":["edited"]}`)
	if updatedBook.Code != http.StatusOK || !strings.Contains(updatedBook.Body.String(), "Edited Handbook") {
		t.Fatalf("update book: %d %s", updatedBook.Code, updatedBook.Body)
	}
	updated := request(t, h, http.MethodPut, bookPath+"/chapters/"+itoa(chapter.ID), `{"title":"Revised","content_html":"<a href='javascript:alert(1)'>link</a>"}`)
	if updated.Code != http.StatusOK || strings.Contains(updated.Body.String(), "javascript:") {
		t.Fatalf("updated chapter unsafe: %d %s", updated.Code, updated.Body)
	}
	if got := request(t, h, http.MethodGet, bookPath, ""); got.Code != http.StatusOK || !strings.Contains(got.Body.String(), "Revised") {
		t.Fatalf("get book with chapters: %d %s", got.Code, got.Body)
	}
	if got := request(t, h, http.MethodDelete, bookPath+"/chapters/"+itoa(chapter.ID), ""); got.Code != http.StatusNoContent {
		t.Fatalf("delete chapter: %d", got.Code)
	}
	if got := request(t, h, http.MethodDelete, bookPath, ""); got.Code != http.StatusNoContent {
		t.Fatalf("delete book: %d %s", got.Code, got.Body)
	}
	if got := request(t, h, http.MethodGet, "/api/books/999/chapters", ""); got.Code != http.StatusNotFound {
		t.Fatalf("unknown book chapters: %d", got.Code)
	}
}

func TestImportExportAndTransactionalValidation(t *testing.T) {
	h := testServer(t)
	input := `{"app":"zhijian","version":1,"notes":[{"id":"n1","title":"Note","body":"text","tags":["x"],"updatedAt":"yesterday"}],"books":[{"id":"b1","title":"Book","updatedAt":"yesterday","chapters":[{"id":"c1","title":"Chapter","body":"<p>ok</p><script>bad()</script>","updatedAt":"yesterday"}]}]}`
	if got := request(t, h, http.MethodPost, "/api/import", input); got.Code != http.StatusOK {
		t.Fatalf("import: %d %s", got.Code, got.Body)
	}
	exported := request(t, h, http.MethodGet, "/api/export", "")
	var payload struct {
		Books []struct {
			Chapters []struct {
				ContentHTML string `json:"content_html"`
			} `json:"chapters"`
		} `json:"books"`
	}
	if err := json.Unmarshal(exported.Body.Bytes(), &payload); err != nil {
		t.Fatal(err)
	}
	if exported.Code != http.StatusOK || len(payload.Books) != 1 || len(payload.Books[0].Chapters) != 1 || payload.Books[0].Chapters[0].ContentHTML != "<p>ok</p>" || strings.Contains(exported.Body.String(), "<script") {
		t.Fatalf("export: %d decoded=%+v body=%s", exported.Code, payload, exported.Body)
	}
	if got := request(t, h, http.MethodPost, "/api/import", `{"notes":[],"books":[{"title":""}]}`); got.Code != http.StatusBadRequest {
		t.Fatalf("invalid import: %d %s", got.Code, got.Body)
	}
	if got := request(t, h, http.MethodPost, "/api/import", `{"notes":[{"body":"  "}],"books":[]}`); got.Code != http.StatusBadRequest {
		t.Fatalf("blank note import accepted: %d %s", got.Code, got.Body)
	}
	if got := request(t, h, http.MethodGet, "/api/notes", ""); !strings.Contains(got.Body.String(), `"title":"Note"`) {
		t.Fatalf("invalid import should preserve previous state: %s", got.Body)
	}
}

func TestRejectsMalformedOversizedAndUnknownJSON(t *testing.T) {
	h := testServer(t)
	tests := []struct{ method, path, body string }{
		{http.MethodPost, "/api/books", `{"title":""}`},
		{http.MethodPost, "/api/books", `{"title":"Known","unexpected":true}`},
		{http.MethodPost, "/api/books", `{"title":`},
		{http.MethodPost, "/api/books", strings.Repeat(" ", maxRequestBytes+10)},
		{http.MethodGet, "/api/books/not-a-number", ""},
	}
	for _, tt := range tests {
		got := request(t, h, tt.method, tt.path, tt.body)
		if got.Code < 400 || got.Code >= 500 {
			t.Errorf("%s %q: got %d %s", tt.path, tt.body[:min(len(tt.body), 30)], got.Code, got.Body)
		}
	}
	if got := request(t, h, http.MethodGet, "/api/books/0", ""); got.Code != http.StatusBadRequest {
		t.Fatalf("zero ID: %d", got.Code)
	}
}

func itoa(value uint) string {
	if value == 0 {
		return "0"
	}
	var digits [20]byte
	i := len(digits)
	for value > 0 {
		i--
		digits[i] = byte('0' + value%10)
		value /= 10
	}
	return string(digits[i:])
}
