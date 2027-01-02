package model

import "time"

type Note struct {
	ID        uint      `json:"id" gorm:"primaryKey"`
	Title     string    `json:"title" gorm:"size:300"`
	Body      string    `json:"body" gorm:"type:text"`
	Tags      []string  `json:"tags" gorm:"serializer:json;type:text"`
	CreatedAt time.Time `json:"created_at"`
	UpdatedAt time.Time `json:"updated_at"`
}

type Book struct {
	ID           uint      `json:"id" gorm:"primaryKey"`
	Title        string    `json:"title" gorm:"size:300;not null"`
	Description  string    `json:"description" gorm:"type:text"`
	Cover        string    `json:"cover" gorm:"type:text"`
	Tags         []string  `json:"tags" gorm:"serializer:json;type:text"`
	Chapters     []Chapter `json:"chapters,omitempty" gorm:"foreignKey:BookID;constraint:OnUpdate:CASCADE,OnDelete:CASCADE"`
	ChapterCount int64     `json:"chapter_count,omitempty" gorm:"->;-:migration"`
	CreatedAt    time.Time `json:"created_at"`
	UpdatedAt    time.Time `json:"updated_at"`
}

type Chapter struct {
	ID          uint      `json:"id" gorm:"primaryKey"`
	BookID      uint      `json:"book_id" gorm:"not null;index"`
	ParentID    *uint     `json:"parent_id,omitempty" gorm:"index"`
	Title       string    `json:"title" gorm:"size:300;not null"`
	ContentHTML string    `json:"content_html" gorm:"type:text"`
	Tags        []string  `json:"tags" gorm:"serializer:json;type:text"`
	Book        Book      `json:"-"`
	CreatedAt   time.Time `json:"created_at"`
	UpdatedAt   time.Time `json:"updated_at"`
}

type LifeRecord struct {
	ID         uint      `json:"id" gorm:"primaryKey;index:idx_life_records_occurred_id,priority:2"`
	Text       string    `json:"text" gorm:"type:text"`
	Place      string    `json:"place" gorm:"size:200"`
	OccurredAt time.Time `json:"occurred_at" gorm:"not null;index:idx_life_records_occurred_id,priority:1"`
	Photos     []string  `json:"photos" gorm:"serializer:json;type:text"`
	CreatedAt  time.Time `json:"created_at"`
	UpdatedAt  time.Time `json:"updated_at"`
}

type Tag struct {
	ID        uint      `json:"id" gorm:"primaryKey"`
	Name      string    `json:"name" gorm:"size:100;not null;uniqueIndex"`
	CreatedAt time.Time `json:"created_at"`
}
