package api

import (
	"bytes"
	"encoding/json"
	"image"
	"image/color"
	"image/png"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"zhijian/backend/internal/database"
	"zhijian/backend/internal/model"
)

func testServer(t *testing.T) http.Handler {
	handler, _ := testServerWithCoverDir(t)
	return handler
}

func testServerWithCoverDir(t *testing.T) (http.Handler, string) {
	t.Helper()
	dir := t.TempDir()
	db, err := database.Open(filepath.Join(dir, "test.db"))
	if err != nil {
		t.Fatal(err)
	}
	sqlDB, err := db.DB()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = sqlDB.Close() })
	raw := New(db, filepath.Join(dir, "uploads", "covers"), Credentials{Username: "test-user", Password: "test-password"})
	login := request(t, raw, http.MethodPost, "/api/auth/login", `{"username":"test-user","password":"test-password"}`)
	if login.Code != http.StatusOK || len(login.Result().Cookies()) != 1 {
		t.Fatalf("initialize authenticated test handler: %d %s", login.Code, login.Body)
	}
	return authenticatedTestHandler{handler: raw, cookie: login.Result().Cookies()[0]}, filepath.Join(dir, "uploads", "covers")
}

type authenticatedTestHandler struct {
	handler http.Handler
	cookie  *http.Cookie
}

func (h authenticatedTestHandler) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	request := r.Clone(r.Context())
	request.AddCookie(h.cookie)
	h.handler.ServeHTTP(w, request)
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

func uploadRequest(t *testing.T, h http.Handler, filename string, data []byte) *httptest.ResponseRecorder {
	return uploadMultipartRequest(t, h, "/api/uploads/covers", filename, data)
}

func uploadMultipartRequest(t *testing.T, h http.Handler, path, filename string, data []byte) *httptest.ResponseRecorder {
	t.Helper()
	var body bytes.Buffer
	writer := multipart.NewWriter(&body)
	part, err := writer.CreateFormFile("file", filename)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := part.Write(data); err != nil {
		t.Fatal(err)
	}
	if err := writer.Close(); err != nil {
		t.Fatal(err)
	}
	req := httptest.NewRequest(http.MethodPost, path, &body)
	req.Header.Set("Content-Type", writer.FormDataContentType())
	res := httptest.NewRecorder()
	h.ServeHTTP(res, req)
	return res
}

func TestInlineImageUploadReadLifecycle(t *testing.T) {
	h, coverDir := testServerWithCoverDir(t)
	imageData := newPNG(t)
	result := uploadMultipartRequest(t, h, "/api/uploads/images", "pasted.png", imageData)
	if result.Code != http.StatusCreated {
		t.Fatalf("upload image: %d %s", result.Code, result.Body)
	}
	var uploaded coverUploadResponse
	if err := json.Unmarshal(result.Body.Bytes(), &uploaded); err != nil {
		t.Fatal(err)
	}
	if uploaded.ContentType != "image/png" || uploaded.Size != int64(len(imageData)) || !strings.HasPrefix(uploaded.URL, "/api/uploads/images/image-") {
		t.Fatalf("unexpected upload response: %+v", uploaded)
	}
	served := request(t, h, http.MethodGet, uploaded.URL, "")
	if served.Code != http.StatusOK || served.Header().Get("Content-Type") != "image/png" || served.Header().Get("X-Content-Type-Options") != "nosniff" || !bytes.Equal(served.Body.Bytes(), imageData) {
		t.Fatalf("read image: %d %s", served.Code, served.Body)
	}
	if _, err := os.Stat(filepath.Join(filepath.Dir(coverDir), "images", filepath.Base(uploaded.URL))); err != nil {
		t.Fatalf("image was not persisted: %v", err)
	}
	invalid := uploadMultipartRequest(t, h, "/api/uploads/images", "not-image.txt", []byte("not an image"))
	if invalid.Code != http.StatusBadRequest {
		t.Fatalf("invalid image accepted: %d %s", invalid.Code, invalid.Body)
	}
}

func TestBookCoverUploadReadAndDeleteLifecycle(t *testing.T) {
	h, coverDir := testServerWithCoverDir(t)
	imageData := newPNG(t)
	uploaded := uploadRequest(t, h, "cover.png", imageData)
	if uploaded.Code != http.StatusCreated {
		t.Fatalf("upload cover: %d %s", uploaded.Code, uploaded.Body)
	}
	var result coverUploadResponse
	if err := json.Unmarshal(uploaded.Body.Bytes(), &result); err != nil {
		t.Fatal(err)
	}
	if result.URL == "" || result.ContentType != "image/png" || result.Size != int64(len(imageData)) {
		t.Fatalf("unexpected upload response: %+v", result)
	}
	if _, err := os.Stat(filepath.Join(coverDir, filepath.Base(result.URL))); err != nil {
		t.Fatalf("cover was not persisted: %v", err)
	}
	served := request(t, h, http.MethodGet, result.URL, "")
	if served.Code != http.StatusOK || served.Header().Get("Content-Type") != "image/png" || !bytes.Equal(served.Body.Bytes(), imageData) {
		t.Fatalf("read cover: %d %s %v", served.Code, served.Header(), served.Body.Bytes())
	}

	created := request(t, h, http.MethodPost, "/api/books", `{"title":"Covered","cover":"`+result.URL+`"}`)
	if created.Code != http.StatusCreated || !strings.Contains(created.Body.String(), result.URL) {
		t.Fatalf("create covered book: %d %s", created.Code, created.Body)
	}
	if got := request(t, h, http.MethodDelete, result.URL, ""); got.Code != http.StatusConflict {
		t.Fatalf("referenced cover deleted: %d %s", got.Code, got.Body)
	}
	if got := request(t, h, http.MethodPut, "/api/books/1", `{"title":"Covered","cover":"sage"}`); got.Code != http.StatusOK {
		t.Fatalf("remove book cover: %d %s", got.Code, got.Body)
	}
	if got := request(t, h, http.MethodGet, result.URL, ""); got.Code != http.StatusNotFound {
		t.Fatalf("replaced cover still served: %d", got.Code)
	}

	unused := uploadRequest(t, h, "unused.png", imageData)
	var unusedResult coverUploadResponse
	if err := json.Unmarshal(unused.Body.Bytes(), &unusedResult); err != nil {
		t.Fatal(err)
	}
	if got := request(t, h, http.MethodDelete, unusedResult.URL, ""); got.Code != http.StatusNoContent {
		t.Fatalf("delete unused cover: %d %s", got.Code, got.Body)
	}
	if got := request(t, h, http.MethodGet, unusedResult.URL, ""); got.Code != http.StatusNotFound {
		t.Fatalf("deleted cover still served: %d", got.Code)
	}

	bookCover := uploadRequest(t, h, "book.png", imageData)
	var bookCoverResult coverUploadResponse
	if err := json.Unmarshal(bookCover.Body.Bytes(), &bookCoverResult); err != nil {
		t.Fatal(err)
	}
	createdWithCover := request(t, h, http.MethodPost, "/api/books", `{"title":"Delete me","cover":"`+bookCoverResult.URL+`"}`)
	var book model.Book
	if err := json.Unmarshal(createdWithCover.Body.Bytes(), &book); err != nil {
		t.Fatal(err)
	}
	if createdWithCover.Code != http.StatusCreated {
		t.Fatalf("create book for cover cleanup: %d %s", createdWithCover.Code, createdWithCover.Body)
	}
	if got := request(t, h, http.MethodDelete, "/api/books/"+itoa(book.ID), ""); got.Code != http.StatusNoContent {
		t.Fatalf("delete covered book: %d %s", got.Code, got.Body)
	}
	if got := request(t, h, http.MethodGet, bookCoverResult.URL, ""); got.Code != http.StatusNotFound {
		t.Fatalf("book deletion retained unused cover: %d", got.Code)
	}
}

func TestAuthenticationProtectsAPIAndSupportsLogout(t *testing.T) {
	dir := t.TempDir()
	db, err := database.Open(filepath.Join(dir, "test.db"))
	if err != nil {
		t.Fatal(err)
	}
	sqlDB, err := db.DB()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = sqlDB.Close() })
	h := New(db, filepath.Join(dir, "covers"), Credentials{Username: "reader", Password: "correct horse"})

	noSession := request(t, h, http.MethodGet, "/api/auth/session", "")
	if noSession.Code != http.StatusOK || !strings.Contains(noSession.Body.String(), `"authenticated":false`) {
		t.Fatalf("missing session should be a normal unauthenticated state: %d %s", noSession.Code, noSession.Body)
	}
	if got := request(t, h, http.MethodGet, "/api/notes", ""); got.Code != http.StatusUnauthorized {
		t.Fatalf("unauthenticated API request: %d %s", got.Code, got.Body)
	}
	bad := request(t, h, http.MethodPost, "/api/auth/login", `{"username":"reader","password":"wrong"}`)
	if bad.Code != http.StatusUnauthorized || bad.Header().Get("Set-Cookie") != "" {
		t.Fatalf("invalid login should not create a session: %d %s", bad.Code, bad.Body)
	}
	login := request(t, h, http.MethodPost, "/api/auth/login", `{"username":"reader","password":"correct horse"}`)
	if login.Code != http.StatusOK {
		t.Fatalf("valid login: %d %s", login.Code, login.Body)
	}
	cookie := login.Result().Cookies()[0]
	if cookie.Name != sessionCookieName || !cookie.HttpOnly || cookie.SameSite != http.SameSiteStrictMode {
		t.Fatalf("session cookie missing security attributes: %+v", cookie)
	}
	checkSession := httptest.NewRequest(http.MethodGet, "/api/auth/session", nil)
	checkSession.AddCookie(cookie)
	checkSessionResult := httptest.NewRecorder()
	h.ServeHTTP(checkSessionResult, checkSession)
	if checkSessionResult.Code != http.StatusOK || !strings.Contains(checkSessionResult.Body.String(), `"authenticated":true`) {
		t.Fatalf("valid session check: %d %s", checkSessionResult.Code, checkSessionResult.Body)
	}
	call := httptest.NewRequest(http.MethodGet, "/api/notes", nil)
	call.AddCookie(cookie)
	callResult := httptest.NewRecorder()
	h.ServeHTTP(callResult, call)
	if callResult.Code != http.StatusOK {
		t.Fatalf("authenticated API request: %d %s", callResult.Code, callResult.Body)
	}
	logout := httptest.NewRequest(http.MethodPost, "/api/auth/logout", nil)
	logout.AddCookie(cookie)
	logoutResult := httptest.NewRecorder()
	h.ServeHTTP(logoutResult, logout)
	if logoutResult.Code != http.StatusNoContent {
		t.Fatalf("logout: %d %s", logoutResult.Code, logoutResult.Body)
	}
	callAfterLogout := httptest.NewRecorder()
	h.ServeHTTP(callAfterLogout, call)
	if callAfterLogout.Code != http.StatusUnauthorized {
		t.Fatalf("revoked session should be rejected: %d %s", callAfterLogout.Code, callAfterLogout.Body)
	}
}

func TestBookCoverUploadRejectsInvalidAndOversizedFiles(t *testing.T) {
	h := testServer(t)
	if got := uploadRequest(t, h, "fake.png", []byte("<svg><script>alert(1)</script></svg>")); got.Code != http.StatusBadRequest {
		t.Fatalf("non-raster cover accepted: %d %s", got.Code, got.Body)
	}
	if got := uploadRequest(t, h, "large.png", bytes.Repeat([]byte{0}, int(maxCoverUploadBytes+1))); got.Code != http.StatusRequestEntityTooLarge {
		t.Fatalf("oversized cover accepted: %d %s", got.Code, got.Body)
	}
	if got := request(t, h, http.MethodGet, "/api/uploads/covers/../../secret.png", ""); got.Code != http.StatusNotFound {
		t.Fatalf("invalid cover path accepted: %d", got.Code)
	}
}

func newPNG(t *testing.T) []byte {
	t.Helper()
	var data bytes.Buffer
	canvas := image.NewRGBA(image.Rect(0, 0, 2, 2))
	canvas.Set(0, 0, color.RGBA{R: 40, G: 120, B: 80, A: 255})
	if err := png.Encode(&data, canvas); err != nil {
		t.Fatal(err)
	}
	return data.Bytes()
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

func TestTagCatalogReusesExistingTag(t *testing.T) {
	h := testServer(t)
	first := request(t, h, http.MethodPost, "/api/tags", `{"name":"  go  "}`)
	second := request(t, h, http.MethodPost, "/api/tags", `{"name":"go"}`)
	if first.Code != http.StatusOK || second.Code != http.StatusOK {
		t.Fatalf("ensure tag: first=%d %s second=%d %s", first.Code, first.Body, second.Code, second.Body)
	}
	var one, two model.Tag
	if err := json.Unmarshal(first.Body.Bytes(), &one); err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(second.Body.Bytes(), &two); err != nil {
		t.Fatal(err)
	}
	if one.ID == 0 || one.ID != two.ID || one.Name != "go" {
		t.Fatalf("tag was not reused: first=%+v second=%+v", one, two)
	}
	list := request(t, h, http.MethodGet, "/api/tags", "")
	if list.Code != http.StatusOK || strings.Count(list.Body.String(), `"name":"go"`) != 1 {
		t.Fatalf("tag catalog: %d %s", list.Code, list.Body)
	}
	if got := request(t, h, http.MethodPost, "/api/tags", `{"name":"   "}`); got.Code != http.StatusBadRequest {
		t.Fatalf("blank tag accepted: %d %s", got.Code, got.Body)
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
	blank := request(t, h, http.MethodPost, bookPath+"/chapters", `{"title":"Blank","content_html":"<p><br></p>"}`)
	if blank.Code != http.StatusBadRequest {
		t.Fatalf("blank chapter accepted: %d %s", blank.Code, blank.Body)
	}
	created := request(t, h, http.MethodPost, bookPath+"/chapters", `{"title":"Start","content_html":"<h2>Welcome</h2><script>bad()</script><p onclick=bad()>safe</p>"}`)
	if created.Code != http.StatusCreated || strings.Contains(created.Body.String(), "script") || strings.Contains(created.Body.String(), "onclick") {
		t.Fatalf("chapter sanitization: %d %s", created.Code, created.Body)
	}
	var chapter model.Chapter
	if err := json.Unmarshal(created.Body.Bytes(), &chapter); err != nil {
		t.Fatal(err)
	}
	blankUpdate := request(t, h, http.MethodPut, bookPath+"/chapters/"+itoa(chapter.ID), `{"title":"Revised","content_html":"<p>&nbsp;</p>"}`)
	if blankUpdate.Code != http.StatusBadRequest {
		t.Fatalf("blank chapter update accepted: %d %s", blankUpdate.Code, blankUpdate.Body)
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
