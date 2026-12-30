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

	"github.com/gin-gonic/gin"
)

const maxInlineImageBytes int64 = 10 << 20

func (s *Server) uploadImage(c *gin.Context) {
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
	contentType := http.DetectContentType(data)
	extension, ok := imageExtension(contentType)
	if !ok {
		badRequest(c, "image must be JPG, PNG, or WebP")
		return
	}
	if err := os.MkdirAll(s.imageDir, 0o750); err != nil {
		fail(c, err)
		return
	}
	filename, err := writeInlineImage(s.imageDir, data, extension)
	if err != nil {
		fail(c, err)
		return
	}
	c.JSON(http.StatusCreated, coverUploadResponse{
		URL:         inlineImageURL(filename),
		FileName:    header.Filename,
		ContentType: contentType,
		Size:        int64(len(data)),
	})
}

func (s *Server) getImage(c *gin.Context) {
	filename := c.Param("filename")
	contentType, ok := inlineImageContentType(filename)
	if !ok {
		missing(c)
		return
	}
	path := filepath.Join(s.imageDir, filename)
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

func inlineImageURL(filename string) string { return "/api/uploads/images/" + filename }
