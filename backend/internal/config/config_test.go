package config

import (
	"os"
	"path/filepath"
	"testing"
)

func TestLoadDefaultsAndEnvironment(t *testing.T) {
	t.Setenv("ZHIJIAN_ADDR", "")
	t.Setenv("ZHIJIAN_DB_PATH", "")
	if _, err := Load(); err == nil {
		t.Fatal("Load should reject missing account credentials")
	}
	t.Setenv("ZHIJIAN_ADDR", "127.0.0.1:9000")
	t.Setenv("ZHIJIAN_DB_PATH", "./tmp/test.db")
	t.Setenv("ZHIJIAN_USERNAME", "reader")
	t.Setenv("ZHIJIAN_PASSWORD", "secret")
	got, err := Load()
	if err != nil || got.Address != "127.0.0.1:9000" || got.Database != "./tmp/test.db" || got.Username != "reader" || got.Password != "secret" {
		t.Fatalf("environment not loaded: %+v", got)
	}
}

func TestLoadDotEnv(t *testing.T) {
	for _, key := range []string{"ZHIJIAN_USERNAME", "ZHIJIAN_PASSWORD"} {
		previous, exists := os.LookupEnv(key)
		if err := os.Unsetenv(key); err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() {
			if exists {
				_ = os.Setenv(key, previous)
			} else {
				_ = os.Unsetenv(key)
			}
		})
	}
	path := filepath.Join(t.TempDir(), ".env")
	if err := os.WriteFile(path, []byte("# account\nZHIJIAN_USERNAME=reader\nZHIJIAN_PASSWORD='a # secret' # comment\n"), 0600); err != nil {
		t.Fatal(err)
	}
	if err := LoadDotEnv(path); err != nil {
		t.Fatal(err)
	}
	got, err := Load()
	if err != nil || got.Username != "reader" || got.Password != "a # secret" {
		t.Fatalf("unexpected dotenv configuration: username=%q, err=%v", got.Username, err)
	}
}

func TestLoadDotEnvDoesNotOverrideEnvironment(t *testing.T) {
	t.Setenv("ZHIJIAN_USERNAME", "shell-user")
	path := filepath.Join(t.TempDir(), ".env")
	if err := os.WriteFile(path, []byte("ZHIJIAN_USERNAME=file-user\nZHIJIAN_PASSWORD=file-pass\n"), 0600); err != nil {
		t.Fatal(err)
	}
	if err := LoadDotEnv(path); err != nil {
		t.Fatal(err)
	}
	if os.Getenv("ZHIJIAN_USERNAME") != "shell-user" {
		t.Fatalf("existing environment value was overwritten")
	}
}
