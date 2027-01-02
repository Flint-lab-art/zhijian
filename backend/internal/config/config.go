package config

import (
	"bufio"
	"errors"
	"fmt"
	"net"
	"os"
	"strconv"
	"strings"
)

type Config struct {
	Address        string
	Database       string
	Username       string
	Password       string
	CookieSecure   bool
	TrustedProxies []string
}

func Load() (Config, error) {
	cookieSecure, err := strconv.ParseBool(valueOrDefault("ZHIJIAN_COOKIE_SECURE", "false"))
	if err != nil {
		return Config{}, errors.New("ZHIJIAN_COOKIE_SECURE must be true or false")
	}
	trustedProxies, err := parseTrustedProxies(os.Getenv("ZHIJIAN_TRUSTED_PROXIES"))
	if err != nil {
		return Config{}, err
	}
	cfg := Config{
		Address:        valueOrDefault("ZHIJIAN_ADDR", ":8080"),
		Database:       valueOrDefault("ZHIJIAN_DB_PATH", "./data/zhijian.db"),
		Username:       strings.TrimSpace(os.Getenv("ZHIJIAN_USERNAME")),
		Password:       os.Getenv("ZHIJIAN_PASSWORD"),
		CookieSecure:   cookieSecure,
		TrustedProxies: trustedProxies,
	}
	if cfg.Username == "" || strings.TrimSpace(cfg.Password) == "" {
		return Config{}, errors.New("ZHIJIAN_USERNAME and ZHIJIAN_PASSWORD must both be set in .env or the environment")
	}
	return cfg, nil
}

func parseTrustedProxies(value string) ([]string, error) {
	if strings.TrimSpace(value) == "" {
		return nil, nil
	}
	var proxies []string
	for _, item := range strings.Split(value, ",") {
		item = strings.TrimSpace(item)
		if item == "" {
			return nil, errors.New("ZHIJIAN_TRUSTED_PROXIES must contain only IP addresses or CIDRs")
		}
		if ip := net.ParseIP(item); ip != nil {
			proxies = append(proxies, item)
			continue
		}
		_, network, err := net.ParseCIDR(item)
		if err != nil {
			return nil, errors.New("ZHIJIAN_TRUSTED_PROXIES must contain only IP addresses or CIDRs")
		}
		ones, _ := network.Mask.Size()
		if ones == 0 {
			return nil, errors.New("ZHIJIAN_TRUSTED_PROXIES cannot trust all IP addresses")
		}
		proxies = append(proxies, item)
	}
	return proxies, nil
}

// LoadDotEnv reads KEY=VALUE entries without overriding variables already set by the process.
func LoadDotEnv(path string) error {
	file, err := os.Open(path)
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err != nil {
		return fmt.Errorf("read environment file: %w", err)
	}
	defer file.Close()

	scanner := bufio.NewScanner(file)
	lineNumber := 0
	for scanner.Scan() {
		lineNumber++
		line := strings.TrimSpace(scanner.Text())
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		line = strings.TrimPrefix(line, "export ")
		key, value, ok := strings.Cut(line, "=")
		key = strings.TrimSpace(key)
		if !ok || key == "" {
			return fmt.Errorf("invalid .env entry at line %d", lineNumber)
		}
		value = parseDotEnvValue(strings.TrimSpace(value))
		if _, exists := os.LookupEnv(key); !exists {
			if err := os.Setenv(key, value); err != nil {
				return fmt.Errorf("invalid .env key at line %d", lineNumber)
			}
		}
	}
	if err := scanner.Err(); err != nil {
		return fmt.Errorf("read environment file: %w", err)
	}
	return nil
}

func parseDotEnvValue(value string) string {
	var quote byte
	for i := 0; i < len(value); i++ {
		if quote != 0 {
			if value[i] == quote {
				quote = 0
			}
			continue
		}
		if value[i] == '\'' || value[i] == '"' {
			quote = value[i]
			continue
		}
		if value[i] == '#' && i > 0 && value[i-1] == ' ' {
			value = strings.TrimSpace(value[:i])
			break
		}
	}
	if len(value) >= 2 && ((value[0] == '\'' && value[len(value)-1] == '\'') || (value[0] == '"' && value[len(value)-1] == '"')) {
		return value[1 : len(value)-1]
	}
	return value
}

func valueOrDefault(key, fallback string) string {
	if value := os.Getenv(key); value != "" {
		return value
	}
	return fallback
}
