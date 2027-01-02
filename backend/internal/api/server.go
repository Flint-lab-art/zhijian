package api

import (
	"encoding/json"
	"errors"
	"html"
	"io"
	"io/fs"
	"net/http"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"

	"zhijian/backend/internal/model"
	"zhijian/backend/internal/sanitize"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

const (
	maxRequestBytes       = 2 << 20
	maxImportRequestBytes = 64 << 20
)

var htmlTags = regexp.MustCompile(`(?s)<[^>]*>`)
var imageWithSource = regexp.MustCompile(`(?is)<img\b[^>]*\bsrc\s*=\s*(?:"[^"]+"|'[^']+'|[^\s>]+)`)

func hasChapterContent(content string) bool {
	if imageWithSource.MatchString(content) {
		return true
	}
	text := html.UnescapeString(htmlTags.ReplaceAllString(content, ""))
	return strings.TrimSpace(text) != ""
}

type Server struct {
	db            *gorm.DB
	coverDir      string
	noteImageDir  string
	lifeImageDir  string
	credentials   Credentials
	sessions      *sessionStore
	loginLimiter  *loginRateLimiter
	secureCookies bool
}

func New(db *gorm.DB, options ...any) http.Handler {
	coverDir := filepath.Join("data", "uploads", "cover")
	if len(options) > 0 {
		if dir, ok := options[0].(string); ok && dir != "" {
			coverDir = dir
		}
	}
	var webRoot fs.FS
	var credentials Credentials
	var serverOptions Options
	for _, option := range options[1:] {
		if staticFiles, ok := option.(fs.FS); ok {
			webRoot = staticFiles
		}
		if auth, ok := option.(Credentials); ok {
			credentials = auth
		}
		if configured, ok := option.(Options); ok {
			serverOptions = configured
		}
	}
	uploadRoot := filepath.Dir(coverDir)
	s := &Server{db: db, coverDir: coverDir, noteImageDir: filepath.Join(uploadRoot, "note"), lifeImageDir: filepath.Join(uploadRoot, "life"), credentials: credentials, sessions: newSessionStore(), loginLimiter: newLoginRateLimiter(), secureCookies: serverOptions.SecureCookies}
	r := gin.New()
	r.Use(gin.Recovery())
	r.Use(securityHeaders)
	if err := r.SetTrustedProxies(serverOptions.TrustedProxies); err != nil {
		panic("invalid trusted proxy configuration: " + err.Error())
	}
	r.Use(s.authMiddleware)
	r.GET("/api/health", s.health)
	r.POST("/api/auth/login", s.login)
	r.GET("/api/auth/session", s.currentSession)
	r.POST("/api/auth/logout", s.logout)
	r.POST("/api/uploads/covers", s.uploadCover)
	r.GET("/api/uploads/covers/:filename", s.getCover)
	r.DELETE("/api/uploads/covers/:filename", s.deleteCover)
	r.POST("/api/uploads/notes", s.uploadNoteImage)
	r.GET("/api/uploads/notes/:filename", s.getNoteImage)
	r.DELETE("/api/uploads/notes/:filename", s.deleteNoteImage)
	r.POST("/api/uploads/life", s.uploadLifeImage)
	r.GET("/api/uploads/life/:filename", s.getLifeImage)
	r.DELETE("/api/uploads/life/:filename", s.deleteLifeImage)
	r.GET("/api/life-records", s.listLifeRecords)
	r.POST("/api/life-records", s.createLifeRecord)
	r.DELETE("/api/life-records/:id", s.deleteLifeRecord)
	r.GET("/api/tags", s.listTags)
	r.POST("/api/tags", s.ensureTag)
	r.GET("/api/notes", s.listNotes)
	r.POST("/api/notes", s.createNote)
	r.GET("/api/notes/:id", s.getNote)
	r.PUT("/api/notes/:id", s.updateNote)
	r.DELETE("/api/notes/:id", s.deleteNote)
	r.GET("/api/books", s.listBooks)
	r.POST("/api/books", s.createBook)
	r.GET("/api/books/:bookID", s.getBook)
	r.PUT("/api/books/:bookID", s.updateBook)
	r.DELETE("/api/books/:bookID", s.deleteBook)
	r.GET("/api/books/:bookID/chapters", s.listChapters)
	r.POST("/api/books/:bookID/chapters", s.createChapter)
	r.GET("/api/books/:bookID/chapters/:chapterID", s.getChapter)
	r.PUT("/api/books/:bookID/chapters/:chapterID", s.updateChapter)
	r.DELETE("/api/books/:bookID/chapters/:chapterID", s.deleteChapter)
	r.GET("/api/export", s.exportData)
	r.POST("/api/import", s.importData)
	if webRoot != nil {
		r.NoRoute(spaHandler(webRoot))
	}
	return r
}

func securityHeaders(c *gin.Context) {
	header := c.Writer.Header()
	header.Set("X-Content-Type-Options", "nosniff")
	header.Set("X-Frame-Options", "DENY")
	header.Set("Referrer-Policy", "strict-origin-when-cross-origin")
	header.Set("Permissions-Policy", "camera=(), microphone=(), geolocation=()")
	c.Next()
}

func (s *Server) health(c *gin.Context) { c.JSON(http.StatusOK, gin.H{"status": "ok"}) }

func spaHandler(files fs.FS) gin.HandlerFunc {
	return func(c *gin.Context) {
		path := strings.TrimPrefix(c.Request.URL.Path, "/")
		if path == "" {
			path = "index.html"
		}
		if _, err := fs.Stat(files, path); err != nil {
			path = "index.html"
		}
		if strings.HasSuffix(path, ".webmanifest") {
			c.Header("Content-Type", "application/manifest+json")
		}
		http.ServeFileFS(c.Writer, c.Request, files, path)
	}
}

func (s *Server) listTags(c *gin.Context) {
	var tags []model.Tag
	if err := s.db.Order("name asc").Find(&tags).Error; err != nil {
		fail(c, err)
		return
	}
	c.JSON(http.StatusOK, tags)
}

func (s *Server) ensureTag(c *gin.Context) {
	var input struct {
		Name string `json:"name"`
	}
	if !decode(c, &input) {
		return
	}
	name := strings.TrimSpace(input.Name)
	if name == "" {
		badRequest(c, "tag name is required")
		return
	}
	if len([]rune(name)) > 100 {
		badRequest(c, "tag name must be at most 100 characters")
		return
	}
	if err := ensureTags(s.db, []string{name}); err != nil {
		fail(c, err)
		return
	}
	var tag model.Tag
	if err := s.db.Where("name = ?", name).First(&tag).Error; err != nil {
		fail(c, err)
		return
	}
	c.JSON(http.StatusOK, tag)
}

type noteInput struct {
	ID        json.RawMessage `json:"id,omitempty"`
	Title     string          `json:"title"`
	Body      string          `json:"body"`
	Tags      []string        `json:"tags"`
	UpdatedAt string          `json:"updatedAt,omitempty"`
}

func (s *Server) listNotes(c *gin.Context) {
	var notes []model.Note
	query := s.db.Order("updated_at desc").Order("id desc")
	if search := strings.TrimSpace(c.Query("q")); search != "" {
		like := "%" + search + "%"
		query = query.Where("title LIKE ? OR body LIKE ?", like, like)
	}
	if limit, offset, paged := listPage(c); paged {
		var total int64
		if err := query.Model(&model.Note{}).Count(&total).Error; err != nil {
			fail(c, err)
			return
		}
		if err := query.Limit(limit).Offset(offset).Find(&notes).Error; err != nil {
			fail(c, err)
			return
		}
		c.JSON(http.StatusOK, gin.H{"items": notes, "total": total, "limit": limit, "offset": offset})
		return
	}
	if err := query.Find(&notes).Error; err != nil {
		fail(c, err)
		return
	}
	c.JSON(http.StatusOK, notes)
}

func (s *Server) createNote(c *gin.Context) {
	var input noteInput
	if !decode(c, &input) {
		return
	}
	if len(input.Title) > 300 {
		badRequest(c, "title must be at most 300 characters")
		return
	}
	if strings.TrimSpace(input.Body) == "" {
		badRequest(c, "note body is required")
		return
	}
	note := model.Note{Title: strings.TrimSpace(input.Title), Body: input.Body, Tags: cleanTags(input.Tags)}
	if err := ensureTags(s.db, note.Tags); err != nil {
		fail(c, err)
		return
	}
	if err := s.db.Create(&note).Error; err != nil {
		fail(c, err)
		return
	}
	c.JSON(http.StatusCreated, note)
}

func (s *Server) getNote(c *gin.Context) {
	id, ok := pathID(c, "id")
	if !ok {
		return
	}
	var note model.Note
	if err := s.db.First(&note, id).Error; err != nil {
		fail(c, err)
		return
	}
	c.JSON(http.StatusOK, note)
}

func (s *Server) updateNote(c *gin.Context) {
	id, ok := pathID(c, "id")
	if !ok {
		return
	}
	var note model.Note
	if err := s.db.First(&note, id).Error; err != nil {
		fail(c, err)
		return
	}
	var input noteInput
	if !decode(c, &input) {
		return
	}
	note.Title, note.Body, note.Tags = strings.TrimSpace(input.Title), input.Body, cleanTags(input.Tags)
	if len(note.Title) > 300 {
		badRequest(c, "title must be at most 300 characters")
		return
	}
	if strings.TrimSpace(note.Body) == "" {
		badRequest(c, "note body is required")
		return
	}
	if err := ensureTags(s.db, note.Tags); err != nil {
		fail(c, err)
		return
	}
	if err := s.db.Save(&note).Error; err != nil {
		fail(c, err)
		return
	}
	c.JSON(http.StatusOK, note)
}

func (s *Server) deleteNote(c *gin.Context) {
	id, ok := pathID(c, "id")
	if !ok {
		return
	}
	result := s.db.Delete(&model.Note{}, id)
	if result.Error != nil {
		fail(c, result.Error)
		return
	}
	if result.RowsAffected == 0 {
		missing(c)
		return
	}
	c.Status(http.StatusNoContent)
}

type bookInput struct {
	Title       string   `json:"title"`
	Description string   `json:"description"`
	Cover       string   `json:"cover"`
	Tags        []string `json:"tags"`
}

func (s *Server) listBooks(c *gin.Context) {
	var books []model.Book
	query := s.db.Order("updated_at desc").Order("id desc")
	if limit, offset, paged := listPage(c); paged {
		var total int64
		var chapterTotal int64
		if err := query.Model(&model.Book{}).Count(&total).Error; err != nil {
			fail(c, err)
			return
		}
		if err := s.db.Model(&model.Chapter{}).Count(&chapterTotal).Error; err != nil {
			fail(c, err)
			return
		}
		query = query.Select("books.*, (SELECT COUNT(*) FROM chapters WHERE chapters.book_id = books.id) AS chapter_count")
		if err := query.Limit(limit).Offset(offset).Find(&books).Error; err != nil {
			fail(c, err)
			return
		}
		c.JSON(http.StatusOK, gin.H{"items": books, "total": total, "chapter_total": chapterTotal, "limit": limit, "offset": offset})
		return
	}
	query = query.Preload("Chapters", func(db *gorm.DB) *gorm.DB { return db.Order("id asc") })
	if err := query.Find(&books).Error; err != nil {
		fail(c, err)
		return
	}
	for i := range books {
		sanitizeBook(&books[i])
	}
	c.JSON(http.StatusOK, books)
}

func listPage(c *gin.Context) (limit, offset int, paged bool) {
	if c.Query("limit") == "" && c.Query("offset") == "" {
		return 0, 0, false
	}
	limit, err := strconv.Atoi(c.DefaultQuery("limit", "50"))
	if err != nil || limit < 1 {
		limit = 50
	}
	if limit > 100 {
		limit = 100
	}
	offset, err = strconv.Atoi(c.DefaultQuery("offset", "0"))
	if err != nil || offset < 0 {
		offset = 0
	}
	return limit, offset, true
}

func (s *Server) createBook(c *gin.Context) {
	var input bookInput
	if !decode(c, &input) {
		return
	}
	if strings.TrimSpace(input.Title) == "" {
		badRequest(c, "title is required")
		return
	}
	if len(input.Title) > 300 {
		badRequest(c, "title must be at most 300 characters")
		return
	}
	if !s.validateBookCover(c, input.Cover) {
		return
	}
	cover := input.Cover
	if cover == "" {
		cover = "sage"
	}
	book := model.Book{Title: strings.TrimSpace(input.Title), Description: input.Description, Cover: cover, Tags: cleanTags(input.Tags)}
	if err := ensureTags(s.db, book.Tags); err != nil {
		fail(c, err)
		return
	}
	if err := s.db.Create(&book).Error; err != nil {
		fail(c, err)
		return
	}
	c.JSON(http.StatusCreated, book)
}

func (s *Server) getBook(c *gin.Context) {
	id, ok := pathID(c, "bookID")
	if !ok {
		return
	}
	var book model.Book
	if err := s.db.Preload("Chapters", func(db *gorm.DB) *gorm.DB { return db.Order("id asc") }).First(&book, id).Error; err != nil {
		fail(c, err)
		return
	}
	sanitizeBook(&book)
	c.JSON(http.StatusOK, book)
}

func (s *Server) updateBook(c *gin.Context) {
	id, ok := pathID(c, "bookID")
	if !ok {
		return
	}
	var book model.Book
	if err := s.db.First(&book, id).Error; err != nil {
		fail(c, err)
		return
	}
	var input bookInput
	if !decode(c, &input) {
		return
	}
	if strings.TrimSpace(input.Title) == "" {
		badRequest(c, "title is required")
		return
	}
	if len(input.Title) > 300 {
		badRequest(c, "title must be at most 300 characters")
		return
	}
	if !s.validateBookCover(c, input.Cover) {
		return
	}
	oldCover := book.Cover
	cover := input.Cover
	if cover == "" {
		cover = "sage"
	}
	book.Title, book.Description, book.Cover, book.Tags = strings.TrimSpace(input.Title), input.Description, cover, cleanTags(input.Tags)
	if err := ensureTags(s.db, book.Tags); err != nil {
		fail(c, err)
		return
	}
	if err := s.db.Save(&book).Error; err != nil {
		fail(c, err)
		return
	}
	if oldCover != book.Cover {
		s.removeCoverIfUnused(oldCover)
	}
	c.JSON(http.StatusOK, book)
}

func (s *Server) deleteBook(c *gin.Context) {
	id, ok := pathID(c, "bookID")
	if !ok {
		return
	}
	var book model.Book
	if err := s.db.First(&book, id).Error; err != nil {
		fail(c, err)
		return
	}
	if err := s.db.Transaction(func(tx *gorm.DB) error {
		if err := tx.Where("book_id = ?", id).Delete(&model.Chapter{}).Error; err != nil {
			return err
		}
		return tx.Delete(&book).Error
	}); err != nil {
		fail(c, err)
		return
	}
	s.removeCoverIfUnused(book.Cover)
	c.Status(http.StatusNoContent)
}

func (s *Server) listChapters(c *gin.Context) {
	id, ok := pathID(c, "bookID")
	if !ok {
		return
	}
	if !bookExists(s.db, id) {
		missing(c)
		return
	}
	var chapters []model.Chapter
	if err := s.db.Where("book_id = ?", id).Order("id asc").Find(&chapters).Error; err != nil {
		fail(c, err)
		return
	}
	for i := range chapters {
		sanitizeChapter(&chapters[i])
	}
	c.JSON(http.StatusOK, chapters)
}

type chapterInput struct {
	Title       string   `json:"title"`
	ContentHTML string   `json:"content_html"`
	Tags        []string `json:"tags"`
	ParentID    *uint    `json:"parent_id"`
}

func (s *Server) createChapter(c *gin.Context) {
	id, ok := pathID(c, "bookID")
	if !ok {
		return
	}
	if !bookExists(s.db, id) {
		missing(c)
		return
	}
	var input chapterInput
	if !decode(c, &input) {
		return
	}
	if strings.TrimSpace(input.Title) == "" {
		badRequest(c, "title is required")
		return
	}
	if len(input.Title) > 300 {
		badRequest(c, "title must be at most 300 characters")
		return
	}
	content := sanitize.HTML(input.ContentHTML)
	if !hasChapterContent(content) {
		badRequest(c, "chapter content is required")
		return
	}
	if !validChapterParent(s.db, id, 0, input.ParentID) {
		badRequest(c, "parent chapter must belong to this book")
		return
	}
	chapter := model.Chapter{BookID: id, ParentID: input.ParentID, Title: strings.TrimSpace(input.Title), ContentHTML: content, Tags: cleanTags(input.Tags)}
	if err := ensureTags(s.db, chapter.Tags); err != nil {
		fail(c, err)
		return
	}
	if err := s.db.Create(&chapter).Error; err != nil {
		fail(c, err)
		return
	}
	sanitizeChapter(&chapter)
	c.JSON(http.StatusCreated, chapter)
}

func (s *Server) getChapter(c *gin.Context) {
	chapter, ok := s.findChapter(c)
	if !ok {
		return
	}
	sanitizeChapter(&chapter)
	c.JSON(http.StatusOK, chapter)
}

func (s *Server) updateChapter(c *gin.Context) {
	chapter, ok := s.findChapter(c)
	if !ok {
		return
	}
	var input chapterInput
	if !decode(c, &input) {
		return
	}
	if strings.TrimSpace(input.Title) == "" {
		badRequest(c, "title is required")
		return
	}
	if len(input.Title) > 300 {
		badRequest(c, "title must be at most 300 characters")
		return
	}
	content := sanitize.HTML(input.ContentHTML)
	if !hasChapterContent(content) {
		badRequest(c, "chapter content is required")
		return
	}
	if !validChapterParent(s.db, chapter.BookID, chapter.ID, input.ParentID) {
		badRequest(c, "parent chapter must belong to this book and cannot create a cycle")
		return
	}
	chapter.ParentID, chapter.Title, chapter.ContentHTML, chapter.Tags = input.ParentID, strings.TrimSpace(input.Title), content, cleanTags(input.Tags)
	if err := ensureTags(s.db, chapter.Tags); err != nil {
		fail(c, err)
		return
	}
	if err := s.db.Save(&chapter).Error; err != nil {
		fail(c, err)
		return
	}
	sanitizeChapter(&chapter)
	c.JSON(http.StatusOK, chapter)
}

func (s *Server) deleteChapter(c *gin.Context) {
	chapter, ok := s.findChapter(c)
	if !ok {
		return
	}
	ids := chapterSubtreeIDs(s.db, chapter.BookID, chapter.ID)
	if err := s.db.Where("id IN ?", ids).Delete(&model.Chapter{}).Error; err != nil {
		fail(c, err)
		return
	}
	c.Status(http.StatusNoContent)
}

func validChapterParent(db *gorm.DB, bookID, chapterID uint, parentID *uint) bool {
	if parentID == nil {
		return true
	}
	if *parentID == chapterID {
		return false
	}
	seen := map[uint]bool{}
	cursor := *parentID
	for {
		if cursor == chapterID || seen[cursor] {
			return false
		}
		seen[cursor] = true
		var parent model.Chapter
		if err := db.Select("id", "book_id", "parent_id").Where("book_id = ? AND id = ?", bookID, cursor).First(&parent).Error; err != nil {
			return false
		}
		if parent.ParentID == nil {
			return true
		}
		cursor = *parent.ParentID
	}
}

func chapterSubtreeIDs(db *gorm.DB, bookID, rootID uint) []uint {
	ids := []uint{rootID}
	for index := 0; index < len(ids); index++ {
		var children []uint
		if err := db.Model(&model.Chapter{}).Where("book_id = ? AND parent_id = ?", bookID, ids[index]).Pluck("id", &children).Error; err != nil {
			return []uint{rootID}
		}
		ids = append(ids, children...)
	}
	return ids
}

func (s *Server) findChapter(c *gin.Context) (model.Chapter, bool) {
	bookID, ok := pathID(c, "bookID")
	if !ok {
		return model.Chapter{}, false
	}
	chapterID, ok := pathID(c, "chapterID")
	if !ok {
		return model.Chapter{}, false
	}
	var chapter model.Chapter
	if err := s.db.Where("book_id = ? AND id = ?", bookID, chapterID).First(&chapter).Error; err != nil {
		fail(c, err)
		return model.Chapter{}, false
	}
	return chapter, true
}

type transfer struct {
	App         string            `json:"app"`
	Version     int               `json:"version"`
	Notes       []noteInput       `json:"notes"`
	Books       []importBook      `json:"books"`
	LifeRecords []lifeRecordInput `json:"life_records,omitempty"`
}
type importBook struct {
	ID          json.RawMessage `json:"id,omitempty"`
	Title       string          `json:"title"`
	Description string          `json:"description"`
	Cover       string          `json:"cover"`
	Tags        []string        `json:"tags"`
	Chapters    []importChapter `json:"chapters"`
	UpdatedAt   string          `json:"updatedAt,omitempty"`
}
type importChapter struct {
	ID          json.RawMessage `json:"id,omitempty"`
	ParentID    json.RawMessage `json:"parentId,omitempty"`
	ParentIDAPI json.RawMessage `json:"parent_id,omitempty"`
	Title       string          `json:"title"`
	ContentHTML string          `json:"content_html"`
	Body        string          `json:"body"`
	Tags        []string        `json:"tags"`
	UpdatedAt   string          `json:"updatedAt,omitempty"`
}

func rawParentID(id *uint) json.RawMessage {
	if id == nil {
		return nil
	}
	return json.RawMessage(strconv.FormatUint(uint64(*id), 10))
}

func importReference(raw json.RawMessage) string {
	if len(raw) == 0 || strings.TrimSpace(string(raw)) == "null" {
		return ""
	}
	var value string
	if err := json.Unmarshal(raw, &value); err == nil {
		return value
	}
	return strings.TrimSpace(string(raw))
}

func (s *Server) exportData(c *gin.Context) {
	var payload transfer
	var notes []model.Note
	if err := s.db.Order("id asc").Find(&notes).Error; err != nil {
		fail(c, err)
		return
	}
	payload.Notes = make([]noteInput, 0, len(notes))
	for _, note := range notes {
		payload.Notes = append(payload.Notes, noteInput{Title: note.Title, Body: note.Body, Tags: note.Tags})
	}
	var books []model.Book
	if err := s.db.Preload("Chapters", func(db *gorm.DB) *gorm.DB { return db.Order("id asc") }).Order("id asc").Find(&books).Error; err != nil {
		fail(c, err)
		return
	}
	for i := range books {
		sanitizeBook(&books[i])
	}
	payload.App, payload.Version = "zhijian", 1
	payload.Books = make([]importBook, 0, len(books))
	for _, book := range books {
		item := importBook{Title: book.Title, Description: book.Description, Cover: book.Cover, Tags: book.Tags}
		for _, ch := range book.Chapters {
			item.Chapters = append(item.Chapters, importChapter{ID: json.RawMessage(strconv.FormatUint(uint64(ch.ID), 10)), ParentID: rawParentID(ch.ParentID), Title: ch.Title, ContentHTML: ch.ContentHTML, Tags: ch.Tags})
		}
		payload.Books = append(payload.Books, item)
	}
	var lifeRecords []model.LifeRecord
	if err := s.db.Order("occurred_at desc").Order("id desc").Find(&lifeRecords).Error; err != nil {
		fail(c, err)
		return
	}
	for _, record := range lifeRecords {
		payload.LifeRecords = append(payload.LifeRecords, lifeRecordInput{Text: record.Text, Place: record.Place, OccurredAt: record.OccurredAt, Photos: record.Photos})
	}
	c.JSON(http.StatusOK, payload)
}

func (s *Server) importData(c *gin.Context) {
	var payload transfer
	if !decodeLimit(c, &payload, maxImportRequestBytes) {
		return
	}
	if len(payload.Notes) > 10000 || len(payload.Books) > 1000 || len(payload.LifeRecords) > 100000 {
		badRequest(c, "import exceeds item limits")
		return
	}
	for _, note := range payload.Notes {
		if len(note.Title) > 300 {
			badRequest(c, "note title is too long")
			return
		}
		if strings.TrimSpace(note.Title) == "" && strings.TrimSpace(note.Body) == "" {
			badRequest(c, "imported note body is required")
			return
		}
	}
	for _, book := range payload.Books {
		if strings.TrimSpace(book.Title) == "" || len(book.Title) > 300 {
			badRequest(c, "book title is required and must be at most 300 characters")
			return
		}
		if len(book.Chapters) > 10000 {
			badRequest(c, "book has too many chapters")
			return
		}
		if !s.validBookCover(book.Cover) {
			badRequest(c, "imported book cover is unavailable or invalid")
			return
		}
		for _, ch := range book.Chapters {
			if strings.TrimSpace(ch.Title) == "" || len(ch.Title) > 300 {
				badRequest(c, "chapter title is required and must be at most 300 characters")
				return
			}
			content := ch.ContentHTML
			if content == "" {
				content = ch.Body
			}
			if !hasChapterContent(sanitize.HTML(content)) {
				badRequest(c, "imported chapter content is required")
				return
			}
		}
	}
	for _, record := range payload.LifeRecords {
		if strings.TrimSpace(record.Text) == "" && len(record.Photos) == 0 {
			badRequest(c, "imported life record text or photos are required")
			return
		}
		if record.OccurredAt.IsZero() || len([]rune(record.Text)) > maxLifeTextLength || len([]rune(record.Place)) > 200 || len(record.Photos) > maxLifePhotos {
			badRequest(c, "imported life record is invalid")
			return
		}
		for _, photo := range record.Photos {
			if !s.validLifePhoto(photo) {
				badRequest(c, "imported life record photo is unavailable or invalid")
				return
			}
		}
	}
	var oldCovers []string
	if err := s.db.Model(&model.Book{}).Pluck("cover", &oldCovers).Error; err != nil {
		fail(c, err)
		return
	}
	var oldLifePhotos []string
	var oldLifeRecords []model.LifeRecord
	if err := s.db.Find(&oldLifeRecords).Error; err != nil {
		fail(c, err)
		return
	}
	for _, record := range oldLifeRecords {
		oldLifePhotos = append(oldLifePhotos, record.Photos...)
	}
	err := s.db.Transaction(func(tx *gorm.DB) error {
		if err := tx.Where("1 = 1").Delete(&model.Chapter{}).Error; err != nil {
			return err
		}
		if err := tx.Where("1 = 1").Delete(&model.Book{}).Error; err != nil {
			return err
		}
		if err := tx.Where("1 = 1").Delete(&model.Note{}).Error; err != nil {
			return err
		}
		if err := tx.Where("1 = 1").Delete(&model.LifeRecord{}).Error; err != nil {
			return err
		}
		for _, n := range payload.Notes {
			tags := cleanTags(n.Tags)
			if err := ensureTags(tx, tags); err != nil {
				return err
			}
			if err := tx.Create(&model.Note{Title: strings.TrimSpace(n.Title), Body: n.Body, Tags: tags}).Error; err != nil {
				return err
			}
		}
		for _, b := range payload.Books {
			bookTags := cleanTags(b.Tags)
			if err := ensureTags(tx, bookTags); err != nil {
				return err
			}
			book := model.Book{Title: strings.TrimSpace(b.Title), Description: b.Description, Cover: b.Cover, Tags: bookTags}
			if err := tx.Create(&book).Error; err != nil {
				return err
			}
			chapterIDs := make(map[string]uint, len(b.Chapters))
			for _, ch := range b.Chapters {
				content := ch.ContentHTML
				if content == "" {
					content = ch.Body
				}
				chapterTags := cleanTags(ch.Tags)
				if err := ensureTags(tx, chapterTags); err != nil {
					return err
				}
				chapter := model.Chapter{BookID: book.ID, Title: strings.TrimSpace(ch.Title), ContentHTML: sanitize.HTML(content), Tags: chapterTags}
				if err := tx.Create(&chapter).Error; err != nil {
					return err
				}
				if key := importReference(ch.ID); key != "" {
					chapterIDs[key] = chapter.ID
				}
			}
			for _, ch := range b.Chapters {
				parentRef := ch.ParentID
				if len(parentRef) == 0 || string(parentRef) == "null" {
					parentRef = ch.ParentIDAPI
				}
				key := importReference(parentRef)
				if key == "" {
					continue
				}
				chapterID, hasChapter := chapterIDs[importReference(ch.ID)]
				parentID, hasParent := chapterIDs[key]
				if !hasChapter || !hasParent || !validChapterParent(tx, book.ID, chapterID, &parentID) {
					return errors.New("imported chapter parent is invalid")
				}
				if err := tx.Model(&model.Chapter{}).Where("id = ?", chapterID).Update("parent_id", parentID).Error; err != nil {
					return err
				}
			}
		}
		for _, input := range payload.LifeRecords {
			record := model.LifeRecord{Text: strings.TrimSpace(input.Text), Place: strings.TrimSpace(input.Place), OccurredAt: input.OccurredAt.UTC(), Photos: append([]string{}, input.Photos...)}
			if err := tx.Create(&record).Error; err != nil {
				return err
			}
		}
		return nil
	})
	if err != nil {
		fail(c, err)
		return
	}
	for _, cover := range oldCovers {
		s.removeCoverIfUnused(cover)
	}
	for _, photo := range oldLifePhotos {
		s.removeImageIfUnused(photo)
	}
	c.JSON(http.StatusOK, gin.H{"status": "imported"})
}

func decode(c *gin.Context, target any) bool {
	return decodeLimit(c, target, maxRequestBytes)
}

func decodeLimit(c *gin.Context, target any, limit int64) bool {
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, limit)
	decoder := json.NewDecoder(c.Request.Body)
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(target); err != nil {
		badRequest(c, "invalid JSON request")
		return false
	}
	if err := decoder.Decode(&struct{}{}); !errors.Is(err, io.EOF) {
		badRequest(c, "request must contain one JSON value")
		return false
	}
	return true
}

func pathID(c *gin.Context, name string) (uint, bool) {
	value, err := strconv.ParseUint(c.Param(name), 10, 32)
	if err != nil || value == 0 {
		badRequest(c, "invalid id")
		return 0, false
	}
	return uint(value), true
}
func cleanTags(tags []string) []string {
	if tags == nil {
		return []string{}
	}
	out := make([]string, 0, len(tags))
	seen := map[string]bool{}
	for _, tag := range tags {
		tag = strings.TrimSpace(tag)
		if tag != "" && !seen[tag] {
			out = append(out, tag)
			seen[tag] = true
		}
	}
	return out
}

func ensureTags(db *gorm.DB, names []string) error {
	if len(names) == 0 {
		return nil
	}
	records := make([]model.Tag, 0, len(names))
	for _, name := range names {
		records = append(records, model.Tag{Name: name})
	}
	return db.Clauses(clause.OnConflict{Columns: []clause.Column{{Name: "name"}}, DoNothing: true}).Create(&records).Error
}

func sanitizeBook(book *model.Book) {
	for i := range book.Chapters {
		sanitizeChapter(&book.Chapters[i])
	}
}

func sanitizeChapter(chapter *model.Chapter) {
	chapter.ContentHTML = sanitize.HTML(chapter.ContentHTML)
}

func bookExists(db *gorm.DB, id uint) bool {
	var count int64
	return db.Model(&model.Book{}).Where("id = ?", id).Count(&count).Error == nil && count > 0
}
func fail(c *gin.Context, err error) {
	if errors.Is(err, gorm.ErrRecordNotFound) {
		missing(c)
		return
	}
	c.JSON(http.StatusInternalServerError, gin.H{"error": "internal server error"})
}
func badRequest(c *gin.Context, message string) {
	c.JSON(http.StatusBadRequest, gin.H{"error": message})
}
func missing(c *gin.Context) { c.JSON(http.StatusNotFound, gin.H{"error": "not found"}) }
