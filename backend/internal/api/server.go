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

const maxRequestBytes = 2 << 20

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
	db          *gorm.DB
	coverDir    string
	imageDir    string
	credentials Credentials
	sessions    *sessionStore
}

func New(db *gorm.DB, options ...any) http.Handler {
	coverDir := filepath.Join("data", "uploads", "covers")
	if len(options) > 0 {
		if dir, ok := options[0].(string); ok && dir != "" {
			coverDir = dir
		}
	}
	var webRoot fs.FS
	var credentials Credentials
	for _, option := range options[1:] {
		if staticFiles, ok := option.(fs.FS); ok {
			webRoot = staticFiles
		}
		if auth, ok := option.(Credentials); ok {
			credentials = auth
		}
	}
	s := &Server{db: db, coverDir: coverDir, imageDir: filepath.Join(filepath.Dir(coverDir), "images"), credentials: credentials, sessions: newSessionStore()}
	r := gin.New()
	r.Use(gin.Recovery())
	r.Use(s.authMiddleware)
	r.GET("/api/health", s.health)
	r.POST("/api/auth/login", s.login)
	r.GET("/api/auth/session", s.currentSession)
	r.POST("/api/auth/logout", s.logout)
	r.POST("/api/uploads/covers", s.uploadCover)
	r.GET("/api/uploads/covers/:filename", s.getCover)
	r.DELETE("/api/uploads/covers/:filename", s.deleteCover)
	r.POST("/api/uploads/images", s.uploadImage)
	r.GET("/api/uploads/images/:filename", s.getImage)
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
	query := s.db.Order("updated_at desc")
	if search := strings.TrimSpace(c.Query("q")); search != "" {
		like := "%" + search + "%"
		query = query.Where("title LIKE ? OR body LIKE ?", like, like)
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
	if err := s.db.Preload("Chapters", func(db *gorm.DB) *gorm.DB { return db.Order("id asc") }).Order("updated_at desc").Find(&books).Error; err != nil {
		fail(c, err)
		return
	}
	for i := range books {
		sanitizeBook(&books[i])
	}
	c.JSON(http.StatusOK, books)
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
	chapter := model.Chapter{BookID: id, Title: strings.TrimSpace(input.Title), ContentHTML: content, Tags: cleanTags(input.Tags)}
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
	chapter.Title, chapter.ContentHTML, chapter.Tags = strings.TrimSpace(input.Title), content, cleanTags(input.Tags)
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
	if err := s.db.Delete(&chapter).Error; err != nil {
		fail(c, err)
		return
	}
	c.Status(http.StatusNoContent)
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
	App     string       `json:"app"`
	Version int          `json:"version"`
	Notes   []noteInput  `json:"notes"`
	Books   []importBook `json:"books"`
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
	Title       string          `json:"title"`
	ContentHTML string          `json:"content_html"`
	Body        string          `json:"body"`
	Tags        []string        `json:"tags"`
	UpdatedAt   string          `json:"updatedAt,omitempty"`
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
			item.Chapters = append(item.Chapters, importChapter{Title: ch.Title, ContentHTML: ch.ContentHTML, Tags: ch.Tags})
		}
		payload.Books = append(payload.Books, item)
	}
	c.JSON(http.StatusOK, payload)
}

func (s *Server) importData(c *gin.Context) {
	var payload transfer
	if !decode(c, &payload) {
		return
	}
	if len(payload.Notes) > 10000 || len(payload.Books) > 1000 {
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
	var oldCovers []string
	if err := s.db.Model(&model.Book{}).Pluck("cover", &oldCovers).Error; err != nil {
		fail(c, err)
		return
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
	c.JSON(http.StatusOK, gin.H{"status": "imported"})
}

func decode(c *gin.Context, target any) bool {
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, maxRequestBytes)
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
