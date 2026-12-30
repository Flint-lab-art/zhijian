package config

import "os"

type Config struct {
	Address  string
	Database string
}

func Load() Config {
	return Config{
		Address:  valueOrDefault("ZHIJIAN_ADDR", ":8080"),
		Database: valueOrDefault("ZHIJIAN_DB_PATH", "./data/zhijian.db"),
	}
}

func valueOrDefault(key, fallback string) string {
	if value := os.Getenv(key); value != "" {
		return value
	}
	return fallback
}
