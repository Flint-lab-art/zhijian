package api

import (
	"crypto/rand"
	"crypto/subtle"
	"encoding/hex"
	"log"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/gin-gonic/gin"
)

const sessionCookieName = "zhijian_session"
const sessionLifetime = 12 * time.Hour
const loginFailureLimit = 5
const loginFailureWindow = 15 * time.Minute
const maxLoginRateLimitEntries = 4096

type Credentials struct {
	Username string
	Password string
}

type Options struct {
	SecureCookies  bool
	TrustedProxies []string
}

type loginFailures struct {
	count        int
	resetAt      time.Time
	blockedUntil time.Time
}

type loginRateLimiter struct {
	mu      sync.Mutex
	entries map[string]loginFailures
}

func newLoginRateLimiter() *loginRateLimiter {
	return &loginRateLimiter{entries: make(map[string]loginFailures)}
}

func (l *loginRateLimiter) allow(key string, now time.Time) (time.Duration, bool) {
	l.mu.Lock()
	defer l.mu.Unlock()
	l.prune(now)
	entry, ok := l.entries[key]
	if !ok {
		return 0, true
	}
	if now.Before(entry.blockedUntil) {
		return entry.blockedUntil.Sub(now), false
	}
	if now.After(entry.resetAt) {
		delete(l.entries, key)
	}
	return 0, true
}

func (l *loginRateLimiter) fail(key string, now time.Time) {
	l.mu.Lock()
	defer l.mu.Unlock()
	l.prune(now)
	entry, ok := l.entries[key]
	if !ok || now.After(entry.resetAt) {
		entry = loginFailures{resetAt: now.Add(loginFailureWindow)}
	}
	entry.count++
	if entry.count >= loginFailureLimit {
		entry.blockedUntil = now.Add(loginFailureWindow)
	}
	l.entries[key] = entry
}

func (l *loginRateLimiter) succeed(key string) {
	l.mu.Lock()
	delete(l.entries, key)
	l.mu.Unlock()
}

func (l *loginRateLimiter) prune(now time.Time) {
	for key, entry := range l.entries {
		if now.After(entry.resetAt) && now.After(entry.blockedUntil) {
			delete(l.entries, key)
		}
	}
	for len(l.entries) >= maxLoginRateLimitEntries {
		var oldestKey string
		var oldest time.Time
		for key, entry := range l.entries {
			if oldest.IsZero() || entry.resetAt.Before(oldest) {
				oldestKey, oldest = key, entry.resetAt
			}
		}
		delete(l.entries, oldestKey)
	}
}

type sessionStore struct {
	mu     sync.Mutex
	tokens map[string]time.Time
}

func newSessionStore() *sessionStore { return &sessionStore{tokens: make(map[string]time.Time)} }

func (s *sessionStore) create() (string, error) {
	value := make([]byte, 32)
	if _, err := rand.Read(value); err != nil {
		return "", err
	}
	token := hex.EncodeToString(value)
	s.mu.Lock()
	defer s.mu.Unlock()
	s.tokens[token] = time.Now().Add(sessionLifetime)
	return token, nil
}

func (s *sessionStore) valid(token string) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	expires, ok := s.tokens[token]
	if !ok {
		return false
	}
	if time.Now().After(expires) {
		delete(s.tokens, token)
		return false
	}
	return true
}

func (s *sessionStore) delete(token string) {
	s.mu.Lock()
	delete(s.tokens, token)
	s.mu.Unlock()
}

func (s *Server) authMiddleware(c *gin.Context) {
	if !strings.HasPrefix(c.Request.URL.Path, "/api/") || c.Request.URL.Path == "/api/health" || c.Request.URL.Path == "/api/auth/login" || c.Request.URL.Path == "/api/auth/session" {
		c.Next()
		return
	}
	if s.credentials.Username == "" || s.credentials.Password == "" {
		c.AbortWithStatusJSON(http.StatusServiceUnavailable, gin.H{"error": "account credentials are not configured"})
		return
	}
	cookie, err := c.Cookie(sessionCookieName)
	if err != nil || !s.sessions.valid(cookie) {
		c.AbortWithStatusJSON(http.StatusUnauthorized, gin.H{"error": "authentication required"})
		return
	}
	c.Next()
}

func (s *Server) login(c *gin.Context) {
	remote := c.ClientIP()
	if wait, ok := s.loginLimiter.allow(remote, time.Now()); !ok {
		c.Header("Retry-After", strconv.Itoa(max(1, int(wait.Seconds()))))
		c.JSON(http.StatusTooManyRequests, gin.H{"error": "登录尝试过多，请稍后重试"})
		return
	}
	var input struct {
		Username string `json:"username"`
		Password string `json:"password"`
	}
	if !decode(c, &input) {
		log.Printf("authentication login rejected remote=%s reason=malformed_request", remote)
		return
	}
	userOK := subtle.ConstantTimeCompare([]byte(input.Username), []byte(s.credentials.Username))
	passwordOK := subtle.ConstantTimeCompare([]byte(input.Password), []byte(s.credentials.Password))
	if userOK&passwordOK != 1 || s.credentials.Username == "" || s.credentials.Password == "" {
		s.loginLimiter.fail(remote, time.Now())
		log.Printf("authentication login rejected remote=%s reason=invalid_credentials", remote)
		c.JSON(http.StatusUnauthorized, gin.H{"error": "账号或密码错误"})
		return
	}
	token, err := s.sessions.create()
	if err != nil {
		log.Printf("authentication login failed remote=%s reason=session_creation_error", remote)
		c.JSON(http.StatusInternalServerError, gin.H{"error": "无法创建登录会话"})
		return
	}
	s.loginLimiter.succeed(remote)
	log.Printf("authentication login succeeded remote=%s", remote)
	http.SetCookie(c.Writer, &http.Cookie{Name: sessionCookieName, Value: token, Path: "/", HttpOnly: true, Secure: s.secureCookies, SameSite: http.SameSiteStrictMode, MaxAge: int(sessionLifetime.Seconds())})
	c.JSON(http.StatusOK, gin.H{"username": s.credentials.Username})
}

func (s *Server) currentSession(c *gin.Context) {
	cookie, err := c.Cookie(sessionCookieName)
	if err != nil || !s.sessions.valid(cookie) {
		c.JSON(http.StatusOK, gin.H{"authenticated": false})
		return
	}
	c.JSON(http.StatusOK, gin.H{"authenticated": true, "username": s.credentials.Username})
}

func (s *Server) logout(c *gin.Context) {
	if cookie, err := c.Cookie(sessionCookieName); err == nil {
		s.sessions.delete(cookie)
	}
	http.SetCookie(c.Writer, &http.Cookie{Name: sessionCookieName, Value: "", Path: "/", HttpOnly: true, Secure: s.secureCookies, SameSite: http.SameSiteStrictMode, MaxAge: -1})
	c.Status(http.StatusNoContent)
}
