package database

import (
	"fmt"
	"os"
	"path/filepath"

	"zhijian/backend/internal/model"

	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

func Open(path string) (*gorm.DB, error) {
	if path != ":memory:" && filepath.Dir(path) != "." {
		if err := os.MkdirAll(filepath.Dir(path), 0o750); err != nil {
			return nil, fmt.Errorf("create database directory: %w", err)
		}
	}

	dsn := path
	if path != ":memory:" {
		dsn += "?_foreign_keys=on&_busy_timeout=5000&_journal_mode=WAL"
	}
	db, err := gorm.Open(sqlite.Open(dsn), &gorm.Config{})
	if err != nil {
		return nil, fmt.Errorf("open sqlite database: %w", err)
	}
	if err := db.AutoMigrate(&model.Note{}, &model.Book{}, &model.Chapter{}, &model.LifeRecord{}, &model.Tag{}); err != nil {
		return nil, fmt.Errorf("migrate database: %w", err)
	}
	if err := backfillTags(db); err != nil {
		return nil, fmt.Errorf("backfill tag catalog: %w", err)
	}
	return db, nil
}

func backfillTags(db *gorm.DB) error {
	var notes []model.Note
	if err := db.Find(&notes).Error; err != nil {
		return err
	}
	var books []model.Book
	if err := db.Find(&books).Error; err != nil {
		return err
	}
	var chapters []model.Chapter
	if err := db.Find(&chapters).Error; err != nil {
		return err
	}
	unique := map[string]struct{}{}
	add := func(tags []string) {
		for _, tag := range tags {
			if tag != "" {
				unique[tag] = struct{}{}
			}
		}
	}
	for _, item := range notes {
		add(item.Tags)
	}
	for _, item := range books {
		add(item.Tags)
	}
	for _, item := range chapters {
		add(item.Tags)
	}
	if len(unique) == 0 {
		return nil
	}
	records := make([]model.Tag, 0, len(unique))
	for name := range unique {
		records = append(records, model.Tag{Name: name})
	}
	return db.Clauses(clause.OnConflict{Columns: []clause.Column{{Name: "name"}}, DoNothing: true}).Create(&records).Error
}
