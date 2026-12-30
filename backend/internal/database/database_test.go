package database

import (
	"path/filepath"
	"testing"

	"zhijian/backend/internal/model"

	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
)

func TestOpenMigratesNestedPathAndEnablesBookChapterDelete(t *testing.T) {
	db, err := Open(filepath.Join(t.TempDir(), "nested", "app.db"))
	if err != nil {
		t.Fatal(err)
	}
	sqlDB, err := db.DB()
	if err != nil {
		t.Fatal(err)
	}
	defer sqlDB.Close()
	book := model.Book{Title: "Book"}
	if err := db.Create(&book).Error; err != nil {
		t.Fatal(err)
	}
	chapter := model.Chapter{BookID: book.ID, Title: "Chapter"}
	if err := db.Create(&chapter).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Delete(&book).Error; err != nil {
		t.Fatal(err)
	}
	var count int64
	if err := db.Model(&model.Chapter{}).Count(&count).Error; err != nil {
		t.Fatal(err)
	}
	if count != 0 {
		t.Fatalf("expected database cascade, found %d chapters", count)
	}
}

func TestOpenBackfillsUniqueTagCatalog(t *testing.T) {
	path := filepath.Join(t.TempDir(), "legacy.db")
	legacy, err := gorm.Open(sqlite.Open(path), &gorm.Config{})
	if err != nil {
		t.Fatal(err)
	}
	if err := legacy.AutoMigrate(&model.Note{}, &model.Book{}, &model.Chapter{}); err != nil {
		t.Fatal(err)
	}
	if err := legacy.Create(&model.Note{Body: "old", Tags: []string{"go", "writing"}}).Error; err != nil {
		t.Fatal(err)
	}
	if err := legacy.Create(&model.Book{Title: "Book", Tags: []string{"go"}}).Error; err != nil {
		t.Fatal(err)
	}
	legacyDB, err := legacy.DB()
	if err != nil {
		t.Fatal(err)
	}
	if err := legacyDB.Close(); err != nil {
		t.Fatal(err)
	}

	db, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { sqlDB, _ := db.DB(); _ = sqlDB.Close() }()
	var tags []model.Tag
	if err := db.Order("name").Find(&tags).Error; err != nil {
		t.Fatal(err)
	}
	if len(tags) != 2 || tags[0].Name != "go" || tags[1].Name != "writing" {
		t.Fatalf("unexpected tag catalog: %+v", tags)
	}
}
