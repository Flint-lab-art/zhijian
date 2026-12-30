package database

import (
	"path/filepath"
	"testing"

	"zhijian/backend/internal/model"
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
