package api

import (
	"bytes"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"image"
	_ "image/gif"
	_ "image/jpeg"
	_ "image/png"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	_ "golang.org/x/image/webp"
	"gorm.io/gorm"
	"zhijian/backend/internal/model"
)

const maxInlineImageBytes int64 = 10 << 20
const maxImagePixels int64 = 40000000

func validateImage(data []byte) (string, bool) {
	contentType := http.DetectContentType(data)
	if _, ok := imageExtension(contentType); !ok {
		return "", false
	}
	config, format, err := image.DecodeConfig(bytes.NewReader(data))
	if err != nil || config.Width <= 0 || config.Height <= 0 || int64(config.Width)*int64(config.Height) > maxImagePixels {
		return "", false
	}
	_, decodedFormat, err := image.Decode(bytes.NewReader(data))
	if err != nil || format != decodedFormat {
		return "", false
	}
	return contentType, true
}

func (s *Server) uploadNoteImage(c *gin.Context) {
	s.uploadImage(c, s.noteImageDir, "/api/uploads/notes/")
}
func (s *Server) uploadLifeImage(c *gin.Context) {
	s.uploadImage(c, s.lifeImageDir, "/api/uploads/life/")
}

func (s *Server) uploadImage(c *gin.Context, dir, prefix string) {
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, maxInlineImageBytes+(1<<20))
	if err := c.Request.ParseMultipartForm(maxInlineImageBytes); err != nil {
		var maxBytesErr *http.MaxBytesError
		if errors.As(err, &maxBytesErr) {
			c.JSON(http.StatusRequestEntityTooLarge, gin.H{"error": "image must be 10 MB or smaller"})
			return
		}
		badRequest(c, "invalid image upload")
		return
	}
	if c.Request.MultipartForm != nil {
		defer c.Request.MultipartForm.RemoveAll()
	}
	file, header, err := c.Request.FormFile("file")
	if err != nil {
		badRequest(c, "image file is required")
		return
	}
	defer file.Close()
	if header.Size > maxInlineImageBytes {
		c.JSON(http.StatusRequestEntityTooLarge, gin.H{"error": "image must be 10 MB or smaller"})
		return
	}
	data, err := io.ReadAll(io.LimitReader(file, maxInlineImageBytes+1))
	if err != nil {
		fail(c, err)
		return
	}
	if int64(len(data)) > maxInlineImageBytes {
		c.JSON(http.StatusRequestEntityTooLarge, gin.H{"error": "image must be 10 MB or smaller"})
		return
	}
	contentType, ok := validateImage(data)
	if !ok {
		badRequest(c, "image must be JPG, PNG, or WebP")
		return
	}
	extension, _ := imageExtension(contentType)
	if err := os.MkdirAll(dir, 0o750); err != nil {
		fail(c, err)
		return
	}
	filename, err := writeInlineImage(dir, data, extension)
	if err != nil {
		fail(c, err)
		return
	}
	c.JSON(http.StatusCreated, coverUploadResponse{
		URL:         prefix + filename,
		FileName:    header.Filename,
		ContentType: contentType,
		Size:        int64(len(data)),
	})
}

func (s *Server) getNoteImage(c *gin.Context) { s.getImage(c, s.noteImageDir) }
func (s *Server) getLifeImage(c *gin.Context) { s.getImage(c, s.lifeImageDir) }

func (s *Server) getImage(c *gin.Context, dir string) {
	filename := c.Param("filename")
	contentType, ok := inlineImageContentType(filename)
	if !ok {
		missing(c)
		return
	}
	path := filepath.Join(dir, filename)
	if info, err := os.Stat(path); err != nil || !info.Mode().IsRegular() {
		missing(c)
		return
	}
	c.Header("Content-Type", contentType)
	c.Header("X-Content-Type-Options", "nosniff")
	c.Header("Cache-Control", "private, max-age=31536000, immutable")
	c.File(path)
}

func writeInlineImage(dir string, data []byte, extension string) (string, error) {
	for range 3 {
		id := make([]byte, 16)
		if _, err := rand.Read(id); err != nil {
			return "", fmt.Errorf("generate image name: %w", err)
		}
		filename := "image-" + hex.EncodeToString(id) + extension
		path := filepath.Join(dir, filename)
		file, err := os.OpenFile(path, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o640)
		if errors.Is(err, os.ErrExist) {
			continue
		}
		if err != nil {
			return "", fmt.Errorf("create image file: %w", err)
		}
		if _, err := file.Write(data); err != nil {
			_ = file.Close()
			_ = os.Remove(path)
			return "", fmt.Errorf("write image file: %w", err)
		}
		if err := file.Close(); err != nil {
			_ = os.Remove(path)
			return "", fmt.Errorf("close image file: %w", err)
		}
		return filename, nil
	}
	return "", errors.New("could not allocate unique image name")
}

func imageExtension(contentType string) (string, bool) {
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

func inlineImageContentType(filename string) (string, bool) {
	if filepath.Base(filename) != filename || !strings.HasPrefix(filename, "image-") || len(filename) < len("image-")+32+4 {
		return "", false
	}
	id := filename[len("image-") : len("image-")+32]
	if _, err := hex.DecodeString(id); err != nil {
		return "", false
	}
	extension := filepath.Ext(filename)
	if len(filename) != len("image-")+32+len(extension) {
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

func inlineImageURL(prefix, filename string) string { return prefix + filename }

// CleanupUnusedImages removes supported image files only after they have aged
// past the grace period and no persisted content references them.
func CleanupUnusedImages(db *gorm.DB, imageDirs map[string]string, gracePeriod time.Duration) (int, error) {
	cutoff := time.Now().Add(-gracePeriod)
	removed := 0
	for prefix, imageDir := range imageDirs {
		entries, err := os.ReadDir(imageDir)
		if errors.Is(err, os.ErrNotExist) {
			continue
		}
		if err != nil {
			return removed, fmt.Errorf("read image directory %q: %w", imageDir, err)
		}
		for _, entry := range entries {
			if entry.IsDir() {
				continue
			}
			filename := entry.Name()
			if _, ok := inlineImageContentType(filename); !ok {
				continue
			}
			path := filepath.Join(imageDir, filename)
			info, err := entry.Info()
			if err != nil {
				return removed, fmt.Errorf("inspect image %q: %w", filename, err)
			}
			if !info.Mode().IsRegular() || info.ModTime().After(cutoff) {
				continue
			}
			referenced, err := imageIsReferenced(db, inlineImageURL(prefix, filename))
			if err != nil {
				return removed, fmt.Errorf("check image %q references: %w", filename, err)
			}
			if referenced {
				continue
			}
			if err := os.Remove(path); err != nil {
				return removed, fmt.Errorf("remove unused image %q: %w", filename, err)
			}
			removed++
		}
	}
	return removed, nil
}

func (s *Server) deleteNoteImage(c *gin.Context) {
	s.deleteImage(c, s.noteImageDir, "/api/uploads/notes/")
}
func (s *Server) deleteLifeImage(c *gin.Context) {
	s.deleteImage(c, s.lifeImageDir, "/api/uploads/life/")
}

func (s *Server) deleteImage(c *gin.Context, dir, prefix string) {
	filename := c.Param("filename")
	if _, ok := inlineImageContentType(filename); !ok {
		missing(c)
		return
	}
	path := filepath.Join(dir, filename)
	info, err := os.Stat(path)
	if err != nil || !info.Mode().IsRegular() {
		missing(c)
		return
	}
	imageURL := prefix + filename
	referenced, err := imageIsReferenced(s.db, imageURL)
	if err != nil {
		fail(c, err)
		return
	}
	if referenced {
		c.JSON(http.StatusConflict, gin.H{"error": "image is still referenced"})
		return
	}
	if err := os.Remove(path); err != nil {
		if errors.Is(err, os.ErrNotExist) {
			missing(c)
			return
		}
		fail(c, fmt.Errorf("remove image: %w", err))
		return
	}
	c.Status(http.StatusNoContent)
}

func imageIsReferenced(db *gorm.DB, imageURL string) (bool, error) {
	pattern := "%" + imageURL + "%"
	checks := []struct {
		model any
		field string
	}{{&model.Note{}, "body"}, {&model.Chapter{}, "content_html"}, {&model.LifeRecord{}, "photos"}}
	for _, item := range checks {
		var count int64
		if err := db.Model(item.model).Where(item.field+" LIKE ?", pattern).Count(&count).Error; err != nil {
			return false, err
		}
		if count > 0 {
			return true, nil
		}
	}
	return false, nil
}
