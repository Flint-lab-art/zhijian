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
	ID          uint      `json:"id" gorm:"primaryKey"`
	Title       string    `json:"title" gorm:"size:300;not null"`
	Description string    `json:"description" gorm:"type:text"`
	Cover       string    `json:"cover" gorm:"type:text"`
	Tags        []string  `json:"tags" gorm:"serializer:json;type:text"`
	Chapters    []Chapter `json:"chapters,omitempty" gorm:"foreignKey:BookID;constraint:OnUpdate:CASCADE,OnDelete:CASCADE"`
	CreatedAt   time.Time `json:"created_at"`
	UpdatedAt   time.Time `json:"updated_at"`
}

type Chapter struct {
	ID          uint      `json:"id" gorm:"primaryKey"`
	BookID      uint      `json:"book_id" gorm:"not null;index"`
	Title       string    `json:"title" gorm:"size:300;not null"`
	ContentHTML string    `json:"content_html" gorm:"type:text"`
	Tags        []string  `json:"tags" gorm:"serializer:json;type:text"`
	Book        Book      `json:"-"`
	CreatedAt   time.Time `json:"created_at"`
	UpdatedAt   time.Time `json:"updated_at"`
}

type Tag struct {
	ID        uint      `json:"id" gorm:"primaryKey"`
	Name      string    `json:"name" gorm:"size:100;not null;uniqueIndex"`
	CreatedAt time.Time `json:"created_at"`
}
