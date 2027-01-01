// Runs the documented body limit behind an error mapper that does what the docs say.
package main

import (
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"demo/internal/core/http/middleware"

	"github.com/gin-gonic/gin"
)

type domainError interface {
	error
	StatusCode() int
	Code() string
}

type invalid struct{}

func (invalid) Error() string   { return "invalid" }
func (invalid) StatusCode() int { return http.StatusUnprocessableEntity }
func (invalid) Code() string    { return "validation_failed" }

func TestBodyLimit(t *testing.T) {
	gin.SetMode(gin.ReleaseMode)
	routeRan := false
	r := gin.New()
	r.Use(func(c *gin.Context) {
		c.Next()
		last := c.Errors.Last()
		if last == nil {
			return
		}
		status, code := http.StatusInternalServerError, "internal_error"
		var known domainError
		if errors.As(last.Err, &known) {
			status, code = known.StatusCode(), known.Code()
		}
		c.JSON(status, gin.H{"error": gin.H{"code": code}})
	})
	r.Use(middleware.BodyLimit(100, map[string]int64{"/files": 200, "/files/large": 300}))
	bind := func(asInvalid bool) gin.HandlerFunc {
		return func(c *gin.Context) {
			routeRan = true
			var body struct{ Notes string }
			if err := c.ShouldBindJSON(&body); err != nil {
				if asInvalid {
					err = invalid{}
				}
				_ = c.Error(err)
				return
			}
			c.Status(http.StatusNoContent)
		}
	}
	r.POST("/raw", bind(false))
	r.POST("/invalid", bind(true))
	r.POST("/files", bind(true))
	r.POST("/files/large", bind(true))

	json := func(size int) string { return `{"Notes":"` + strings.Repeat("a", size-len(`{"Notes":""}`)) + `"}` }
	for _, tc := range []struct {
		name, path, body string
		chunked          bool
		status           int
		code             string
		routeRuns        bool
	}{
		{"at the limit", "/raw", json(100), false, 204, "", true},
		{"at the limit, chunked", "/raw", json(100), true, 204, "", true},
		{"declared too large", "/raw", json(101), false, 413, "payload_too_large", false},
		{"chunked too large, bind error passed on", "/raw", json(5000), true, 413, "payload_too_large", true},
		{"chunked too large, mapped to a 422", "/invalid", json(5000), true, 413, "payload_too_large", true},
		{"small but invalid", "/invalid", "{", false, 422, "validation_failed", true},
		{"a larger limit for files", "/files", json(200), false, 204, "", true},
		{"over the larger limit", "/files", json(201), true, 413, "payload_too_large", true},
		{"the longest prefix wins", "/files/large", json(300), false, 204, "", true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			for range 200 { // Go iterates a map in random order, so one request can pick the right limit by luck
				var body io.Reader = strings.NewReader(tc.body)
				if tc.chunked {
					body = struct{ io.Reader }{body} // hides the length, as a chunked request does
				}
				req := httptest.NewRequest(http.MethodPost, tc.path, body)
				if tc.chunked != (req.ContentLength == -1) {
					t.Fatalf("ContentLength is %d", req.ContentLength)
				}
				routeRan = false
				w := httptest.NewRecorder()
				r.ServeHTTP(w, req)
				if w.Code != tc.status || !strings.Contains(w.Body.String(), tc.code) || strings.Count(w.Body.String(), "error") > 1 {
					t.Fatalf("got %d %s, want %d %s", w.Code, w.Body, tc.status, tc.code)
				}
				if routeRan != tc.routeRuns {
					t.Fatalf("route ran: %v, want %v", routeRan, tc.routeRuns)
				}
			}
		})
	}
}
