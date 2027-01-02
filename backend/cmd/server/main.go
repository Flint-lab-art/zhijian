package main

import (
	"context"
	"embed"
	"errors"
	"io/fs"
	"log"
	"net/http"
	"os/signal"
	"path/filepath"
	"syscall"
	"time"

	"zhijian/backend/internal/api"
	"zhijian/backend/internal/config"
	"zhijian/backend/internal/database"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
)

//go:embed web/*
var webFiles embed.FS

func main() {
	gin.SetMode(gin.ReleaseMode)
	if err := config.LoadDotEnv(".env"); err != nil {
		log.Fatal(err)
	}
	cfg, err := config.Load()
	if err != nil {
		log.Fatal(err)
	}
	db, err := database.Open(cfg.Database)
	if err != nil {
		log.Fatal(err)
	}
	sqlDB, err := db.DB()
	if err != nil {
		log.Fatal(err)
	}
	defer sqlDB.Close()

	uploadRoot := filepath.Join(filepath.Dir(cfg.Database), "uploads")
	coverDir := filepath.Join(uploadRoot, "cover")
	webRoot, err := fs.Sub(webFiles, "web")
	if err != nil {
		log.Fatal(err)
	}
	server := &http.Server{
		Addr:              cfg.Address,
		Handler:           api.New(db, coverDir, webRoot, api.Credentials{Username: cfg.Username, Password: cfg.Password}, api.Options{SecureCookies: cfg.CookieSecure, TrustedProxies: cfg.TrustedProxies}),
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout:       30 * time.Second,
		WriteTimeout:      3 * time.Minute,
		IdleTimeout:       2 * time.Minute,
		MaxHeaderBytes:    1 << 20,
	}
	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()
	go cleanImagesPeriodically(ctx, db, map[string]string{
		"/api/uploads/notes/": filepath.Join(uploadRoot, "note"),
		"/api/uploads/life/":  filepath.Join(uploadRoot, "life"),
	})
	go func() {
		<-ctx.Done()
		shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		if err := server.Shutdown(shutdownCtx); err != nil {
			log.Printf("server shutdown: %v", err)
		}
	}()
	log.Printf("知笺 API listening on %s", cfg.Address)
	if err := server.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
		log.Fatal(err)
	}
}

func cleanImagesPeriodically(ctx context.Context, db *gorm.DB, imageDirs map[string]string) {
	const gracePeriod = 7 * 24 * time.Hour
	const interval = 24 * time.Hour
	cleanup := func() {
		removed, err := api.CleanupUnusedImages(db, imageDirs, gracePeriod)
		if err != nil {
			log.Printf("unused image cleanup failed: %v", err)
			return
		}
		if removed > 0 {
			log.Printf("unused image cleanup removed %d images", removed)
		}
	}
	cleanup()
	ticker := time.NewTicker(interval)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			cleanup()
		}
	}
}
