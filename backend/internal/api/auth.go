package api

import (
	"crypto/rand"
	"crypto/subtle"
	"encoding/hex"
	"log"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/gin-gonic/gin"
)

const sessionCookieName = "zhijian_session"
const sessionLifetime = 12 * time.Hour

type Credentials struct {
	Username string
	Password string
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
	var input struct {
		Username string `json:"username"`
		Password string `json:"password"`
	}
	if !decode(c, &input) {
		log.Printf("authentication login rejected remote=%s reason=malformed_request", c.ClientIP())
		return
	}
	userOK := subtle.ConstantTimeCompare([]byte(input.Username), []byte(s.credentials.Username))
	passwordOK := subtle.ConstantTimeCompare([]byte(input.Password), []byte(s.credentials.Password))
	if userOK&passwordOK != 1 || s.credentials.Username == "" || s.credentials.Password == "" {
		log.Printf("authentication login rejected remote=%s reason=invalid_credentials", c.ClientIP())
		c.JSON(http.StatusUnauthorized, gin.H{"error": "账号或密码错误"})
		return
	}
	token, err := s.sessions.create()
	if err != nil {
		log.Printf("authentication login failed remote=%s reason=session_creation_error", c.ClientIP())
		c.JSON(http.StatusInternalServerError, gin.H{"error": "无法创建登录会话"})
		return
	}
	log.Printf("authentication login succeeded remote=%s", c.ClientIP())
	http.SetCookie(c.Writer, &http.Cookie{Name: sessionCookieName, Value: token, Path: "/", HttpOnly: true, SameSite: http.SameSiteStrictMode, MaxAge: int(sessionLifetime.Seconds())})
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
	http.SetCookie(c.Writer, &http.Cookie{Name: sessionCookieName, Value: "", Path: "/", HttpOnly: true, SameSite: http.SameSiteStrictMode, MaxAge: -1})
	c.Status(http.StatusNoContent)
}
