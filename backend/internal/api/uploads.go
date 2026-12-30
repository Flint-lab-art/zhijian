package api

import (
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"

	"zhijian/backend/internal/model"

	"github.com/gin-gonic/gin"
)

const maxCoverUploadBytes int64 = 10 << 20

type coverUploadResponse struct {
	URL         string `json:"url"`
	FileName    string `json:"file_name"`
	ContentType string `json:"content_type"`
	Size        int64  `json:"size"`
}

func (s *Server) uploadCover(c *gin.Context) {
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, maxCoverUploadBytes+(1<<20))
	err := c.Request.ParseMultipartForm(maxCoverUploadBytes)
	if c.Request.MultipartForm != nil {
		defer c.Request.MultipartForm.RemoveAll()
	}
	if err != nil {
		var maxBytesErr *http.MaxBytesError
		if errors.As(err, &maxBytesErr) {
			c.JSON(http.StatusRequestEntityTooLarge, gin.H{"error": "cover image must be 10 MB or smaller"})
			return
		}
		badRequest(c, "invalid cover upload")
		return
	}
	file, header, err := c.Request.FormFile("file")
	if err != nil {
		badRequest(c, "cover file is required")
		return
	}
	defer file.Close()
	if header.Size > maxCoverUploadBytes {
		c.JSON(http.StatusRequestEntityTooLarge, gin.H{"error": "cover image must be 10 MB or smaller"})
		return
	}
	data, err := io.ReadAll(io.LimitReader(file, maxCoverUploadBytes+1))
	if err != nil {
		fail(c, err)
		return
	}
	if int64(len(data)) > maxCoverUploadBytes {
		c.JSON(http.StatusRequestEntityTooLarge, gin.H{"error": "cover image must be 10 MB or smaller"})
		return
	}
	contentType := http.DetectContentType(data)
	extension, ok := coverExtension(contentType)
	if !ok {
		badRequest(c, "cover image must be JPG, PNG, or WebP")
		return
	}
	if err := os.MkdirAll(s.coverDir, 0o750); err != nil {
		fail(c, err)
		return
	}
	filename, err := s.writeCover(data, extension)
	if err != nil {
		fail(c, err)
		return
	}
	c.JSON(http.StatusCreated, coverUploadResponse{
		URL:         coverURL(filename),
		FileName:    header.Filename,
		ContentType: contentType,
		Size:        int64(len(data)),
	})
}

func (s *Server) getCover(c *gin.Context) {
	filename := c.Param("filename")
	contentType, ok := coverContentType(filename)
	if !ok {
		missing(c)
		return
	}
	path := filepath.Join(s.coverDir, filename)
	if info, err := os.Stat(path); err != nil || !info.Mode().IsRegular() {
		missing(c)
		return
	}
	c.Header("Content-Type", contentType)
	c.Header("X-Content-Type-Options", "nosniff")
	c.Header("Cache-Control", "private, max-age=31536000, immutable")
	c.File(path)
}

func (s *Server) deleteCover(c *gin.Context) {
	filename := c.Param("filename")
	if _, ok := coverContentType(filename); !ok {
		missing(c)
		return
	}
	url := coverURL(filename)
	var count int64
	if err := s.db.Model(&model.Book{}).Where("cover = ?", url).Count(&count).Error; err != nil {
		fail(c, err)
		return
	}
	if count > 0 {
		c.JSON(http.StatusConflict, gin.H{"error": "cover is used by a book"})
		return
	}
	if err := os.Remove(filepath.Join(s.coverDir, filename)); err != nil {
		if errors.Is(err, os.ErrNotExist) {
			missing(c)
			return
		}
		fail(c, err)
		return
	}
	c.Status(http.StatusNoContent)
}

func (s *Server) writeCover(data []byte, extension string) (string, error) {
	for range 3 {
		id := make([]byte, 16)
		if _, err := rand.Read(id); err != nil {
			return "", fmt.Errorf("generate cover name: %w", err)
		}
		filename := "cover-" + hex.EncodeToString(id) + extension
		file, err := os.OpenFile(filepath.Join(s.coverDir, filename), os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o640)
		if errors.Is(err, os.ErrExist) {
			continue
		}
		if err != nil {
			return "", fmt.Errorf("create cover file: %w", err)
		}
		if _, err := file.Write(data); err != nil {
			_ = file.Close()
			_ = os.Remove(filepath.Join(s.coverDir, filename))
			return "", fmt.Errorf("write cover file: %w", err)
		}
		if err := file.Close(); err != nil {
			_ = os.Remove(filepath.Join(s.coverDir, filename))
			return "", fmt.Errorf("close cover file: %w", err)
		}
		return filename, nil
	}
	return "", errors.New("could not allocate unique cover name")
}

func coverExtension(contentType string) (string, bool) {
	switch contentType {
	case "image/jpeg":
		return ".jpg", true
	case "image/png":
		return ".png", true
	case "image/webp":
		return ".webp", true
	default:
		return "", false
	}
}

func coverContentType(filename string) (string, bool) {
	if filepath.Base(filename) != filename || !strings.HasPrefix(filename, "cover-") || len(filename) < len("cover-")+32+4 {
		return "", false
	}
	id := filename[len("cover-") : len("cover-")+32]
	if _, err := hex.DecodeString(id); err != nil {
		return "", false
	}
	extension := filepath.Ext(filename)
	if len(filename) != len("cover-")+32+len(extension) {
		return "", false
	}
	switch extension {
	case ".jpg":
		return "image/jpeg", true
	case ".png":
		return "image/png", true
	case ".webp":
		return "image/webp", true
	default:
		return "", false
	}
}

func coverURL(filename string) string { return "/api/uploads/covers/" + filename }

func uploadedCoverFilename(value string) (string, bool) {
	const prefix = "/api/uploads/covers/"
	if !strings.HasPrefix(value, prefix) {
		return "", false
	}
	filename := strings.TrimPrefix(value, prefix)
	_, ok := coverContentType(filename)
	return filename, ok
}

func isLegacyCover(value string) bool {
	switch value {
	case "", "sage", "blue", "clay", "gold":
		return true
	default:
		return false
	}
}

func (s *Server) validBookCover(value string) bool {
	if isLegacyCover(value) {
		return true
	}
	filename, ok := uploadedCoverFilename(value)
	if !ok {
		return false
	}
	info, err := os.Stat(filepath.Join(s.coverDir, filename))
	return err == nil && info.Mode().IsRegular()
}

func (s *Server) removeCoverIfUnused(value string) {
	filename, ok := uploadedCoverFilename(value)
	if !ok {
		return
	}
	var count int64
	if err := s.db.Model(&model.Book{}).Where("cover = ?", value).Count(&count).Error; err == nil && count == 0 {
		_ = os.Remove(filepath.Join(s.coverDir, filename))
	}
}

func (s *Server) validateBookCover(c *gin.Context, value string) bool {
	if !s.validBookCover(value) {
		badRequest(c, "cover must be an uploaded image or a built-in cover style")
		return false
	}
	return true
}
