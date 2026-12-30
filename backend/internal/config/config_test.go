package config

import "testing"

func TestLoadDefaultsAndEnvironment(t *testing.T) {
	t.Setenv("ZHIJIAN_ADDR", "")
	t.Setenv("ZHIJIAN_DB_PATH", "")
	if got := Load(); got.Address != ":8080" || got.Database != "./data/zhijian.db" {
		t.Fatalf("unexpected defaults: %+v", got)
	}
	t.Setenv("ZHIJIAN_ADDR", "127.0.0.1:9000")
	t.Setenv("ZHIJIAN_DB_PATH", "./tmp/test.db")
	if got := Load(); got.Address != "127.0.0.1:9000" || got.Database != "./tmp/test.db" {
		t.Fatalf("environment not loaded: %+v", got)
	}
}
