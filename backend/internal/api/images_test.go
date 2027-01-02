package api

import (
	"os"
	"path/filepath"
	"testing"
	"time"

	"zhijian/backend/internal/database"
	"zhijian/backend/internal/model"
)

func TestCleanupUnusedImagesKeepsReferencedAndRecentFiles(t *testing.T) {
	db, err := database.Open(filepath.Join(t.TempDir(), "test.db"))
	if err != nil {
		t.Fatal(err)
	}
	sqlDB, err := db.DB()
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = sqlDB.Close() }()

	noteDir := filepath.Join(t.TempDir(), "note")
	lifeDir := filepath.Join(t.TempDir(), "life")
	if err := os.MkdirAll(noteDir, 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(lifeDir, 0o700); err != nil {
		t.Fatal(err)
	}
	old := time.Now().Add(-8 * 24 * time.Hour)
	filenames := []string{
		"image-00000000000000000000000000000001.png",
		"image-00000000000000000000000000000002.png",
		"image-00000000000000000000000000000003.png",
		"image-00000000000000000000000000000004.png",
		"image-00000000000000000000000000000005.png",
	}
	for i, name := range filenames {
		dir := noteDir
		if i == 3 {
			dir = lifeDir
		}
		path := filepath.Join(dir, name)
		if err := os.WriteFile(path, []byte(name), 0o600); err != nil {
			t.Fatal(err)
		}
		if name != filenames[4] {
			if err := os.Chtimes(path, old, old); err != nil {
				t.Fatal(err)
			}
		}
	}
	noteURL := inlineImageURL("/api/uploads/notes/", filenames[1])
	chapterURL := inlineImageURL("/api/uploads/notes/", filenames[2])
	lifeURL := inlineImageURL("/api/uploads/life/", filenames[3])
	if err := db.Create(&model.Note{Body: "<p><img src=\"" + noteURL + "\"></p>"}).Error; err != nil {
		t.Fatal(err)
	}
	book := model.Book{Title: "book"}
	if err := db.Create(&book).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Create(&model.Chapter{BookID: book.ID, Title: "chapter", ContentHTML: "<img src=\"" + chapterURL + "\">"}).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Create(&model.LifeRecord{Text: "life", OccurredAt: time.Now(), Photos: []string{lifeURL}}).Error; err != nil {
		t.Fatal(err)
	}

	removed, err := CleanupUnusedImages(db, map[string]string{"/api/uploads/notes/": noteDir, "/api/uploads/life/": lifeDir}, 7*24*time.Hour)
	if err != nil {
		t.Fatal(err)
	}
	if removed != 1 {
		t.Fatalf("removed %d images, want only the old unreferenced image", removed)
	}
	for _, filename := range filenames {
		dir := noteDir
		if filename == filenames[3] {
			dir = lifeDir
		}
		path := filepath.Join(dir, filename)
		_, err := os.Stat(path)
		if filename == filenames[0] {
			if !os.IsNotExist(err) {
				t.Fatalf("unused old image still exists or stat failed: %v", err)
			}
			continue
		}
		if err != nil {
			t.Fatalf("referenced or recent image %q was removed: %v", path, err)
		}
	}
}

func TestCleanupUnusedImagesFailsClosedWhenDatabaseUnavailable(t *testing.T) {
	db, err := database.Open(filepath.Join(t.TempDir(), "test.db"))
	if err != nil {
		t.Fatal(err)
	}
	sqlDB, err := db.DB()
	if err != nil {
		t.Fatal(err)
	}
	if err := sqlDB.Close(); err != nil {
		t.Fatal(err)
	}

	dir := t.TempDir()
	filename := "image-1234567890abcdef1234567890abcdef.png"
	path := filepath.Join(dir, filename)
	if err := os.WriteFile(path, []byte("image"), 0o600); err != nil {
		t.Fatal(err)
	}
	old := time.Now().Add(-8 * 24 * time.Hour)
	if err := os.Chtimes(path, old, old); err != nil {
		t.Fatal(err)
	}

	if _, err := CleanupUnusedImages(db, map[string]string{"/api/uploads/notes/": dir}, 7*24*time.Hour); err == nil {
		t.Fatal("cleanup succeeded despite database error")
	}
	if _, err := os.Stat(path); err != nil {
		t.Fatalf("cleanup removed an image without confirming references: %v", err)
	}
}
