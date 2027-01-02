package api

import (
	"encoding/base64"
	"errors"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"zhijian/backend/internal/model"

	"github.com/gin-gonic/gin"
)

const (
	defaultLifePageSize = 20
	maxLifePageSize     = 50
	maxLifeTextLength   = 100_000
	maxLifePhotos       = 20
)

type lifeRecordInput struct {
	Text       string    `json:"text"`
	Place      string    `json:"place"`
	OccurredAt time.Time `json:"occurred_at"`
	Photos     []string  `json:"photos"`
}

type lifeRecordsPage struct {
	Items      []model.LifeRecord `json:"items"`
	NextCursor string             `json:"next_cursor,omitempty"`
}

func (s *Server) listLifeRecords(c *gin.Context) {
	limit := defaultLifePageSize
	if raw := c.Query("limit"); raw != "" {
		parsed, err := strconv.Atoi(raw)
		if err != nil || parsed < 1 || parsed > maxLifePageSize {
			badRequest(c, "limit must be between 1 and 50")
			return
		}
		limit = parsed
	}

	query := s.db.Model(&model.LifeRecord{}).Order("occurred_at desc").Order("id desc")
	if rawCursor := c.Query("cursor"); rawCursor != "" {
		occurredAt, id, ok := decodeLifeCursor(rawCursor)
		if !ok {
			badRequest(c, "invalid cursor")
			return
		}
		query = query.Where("occurred_at < ? OR (occurred_at = ? AND id < ?)", occurredAt, occurredAt, id)
	}

	records := make([]model.LifeRecord, 0, limit+1)
	if err := query.Limit(limit + 1).Find(&records).Error; err != nil {
		fail(c, err)
		return
	}
	page := lifeRecordsPage{Items: records}
	if len(records) > limit {
		page.Items = records[:limit]
		last := page.Items[len(page.Items)-1]
		page.NextCursor = encodeLifeCursor(last.OccurredAt, last.ID)
	}
	c.JSON(http.StatusOK, page)
}

func (s *Server) createLifeRecord(c *gin.Context) {
	var input lifeRecordInput
	if !decode(c, &input) {
		return
	}
	input.Text = strings.TrimSpace(input.Text)
	input.Place = strings.TrimSpace(input.Place)
	if input.Text == "" && len(input.Photos) == 0 {
		badRequest(c, "life record text or photos are required")
		return
	}
	if len([]rune(input.Text)) > maxLifeTextLength {
		badRequest(c, "life record text is too long")
		return
	}
	if len([]rune(input.Place)) > 200 {
		badRequest(c, "place must be at most 200 characters")
		return
	}
	if input.OccurredAt.IsZero() {
		badRequest(c, "occurred_at is required")
		return
	}
	if len(input.Photos) > maxLifePhotos {
		badRequest(c, "a life record can contain at most 20 photos")
		return
	}
	for _, photo := range input.Photos {
		if !s.validLifePhoto(photo) {
			badRequest(c, "photo URL is invalid or unavailable")
			return
		}
	}
	photos := append([]string{}, input.Photos...)
	record := model.LifeRecord{Text: input.Text, Place: input.Place, OccurredAt: input.OccurredAt.UTC(), Photos: photos}
	if err := s.db.Create(&record).Error; err != nil {
		fail(c, err)
		return
	}
	c.JSON(http.StatusCreated, record)
}

func (s *Server) deleteLifeRecord(c *gin.Context) {
	id, ok := pathID(c, "id")
	if !ok {
		return
	}
	var record model.LifeRecord
	if err := s.db.First(&record, id).Error; err != nil {
		fail(c, err)
		return
	}
	if err := s.db.Delete(&record).Error; err != nil {
		fail(c, err)
		return
	}
	for _, photo := range record.Photos {
		s.removeImageIfUnused(photo)
	}
	c.Status(http.StatusNoContent)
}

func (s *Server) validLifePhoto(photo string) bool {
	const prefix = "/api/uploads/life/"
	if !strings.HasPrefix(photo, prefix) {
		return false
	}
	filename := strings.TrimPrefix(photo, prefix)
	if _, ok := inlineImageContentType(filename); !ok {
		return false
	}
	info, err := os.Stat(filepath.Join(s.lifeImageDir, filename))
	return err == nil && info.Mode().IsRegular()
}

func encodeLifeCursor(occurredAt time.Time, id uint) string {
	value := occurredAt.UTC().Format(time.RFC3339Nano) + "|" + strconv.FormatUint(uint64(id), 10)
	return base64.RawURLEncoding.EncodeToString([]byte(value))
}

func decodeLifeCursor(value string) (time.Time, uint, bool) {
	decoded, err := base64.RawURLEncoding.DecodeString(value)
	if err != nil {
		return time.Time{}, 0, false
	}
	separator := strings.LastIndexByte(string(decoded), '|')
	if separator < 0 {
		return time.Time{}, 0, false
	}
	occurredAt, err := time.Parse(time.RFC3339Nano, string(decoded[:separator]))
	if err != nil {
		return time.Time{}, 0, false
	}
	id, err := strconv.ParseUint(string(decoded[separator+1:]), 10, 32)
	if err != nil || id == 0 {
		return time.Time{}, 0, false
	}
	return occurredAt.UTC(), uint(id), true
}

func (s *Server) removeImageIfUnused(imageURL string) {
	for _, route := range []struct{ prefix, dir string }{
		{prefix: "/api/uploads/notes/", dir: s.noteImageDir},
		{prefix: "/api/uploads/life/", dir: s.lifeImageDir},
	} {
		if strings.HasPrefix(imageURL, route.prefix) {
			filename := strings.TrimPrefix(imageURL, route.prefix)
			if _, ok := inlineImageContentType(filename); !ok {
				return
			}
			referenced, err := imageIsReferenced(s.db, imageURL)
			if err != nil || referenced {
				return
			}
			if err := os.Remove(filepath.Join(route.dir, filename)); err != nil && !errors.Is(err, os.ErrNotExist) {
				return
			}
			return
		}
	}
}
