// A small app on the documented middleware. run.mjs reads what it prints.
package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"

	"demo/internal/core/config"
	"demo/internal/core/http/middleware"
	"demo/internal/core/logging"

	"github.com/gin-gonic/gin"
)

type appError struct {
	status       int
	code, reason string
}

func (e appError) Error() string { return e.code }

func render(c *gin.Context, err error) {
	known := appError{500, "internal_error", "internal_error"}
	errors.As(err, &known)
	c.Set(middleware.ErrorReasonKey, known.reason)
	c.AbortWithStatusJSON(known.status, gin.H{"error": gin.H{"code": known.code}})
}

func main() {
	gin.SetMode(gin.ReleaseMode)
	r := gin.New()
	r.Use(middleware.RequestContext(logging.New(config.Config{LogFormat: "json", Service: "svc", Env: "test", Version: "1.0.0"}, os.Stdout)))
	r.Use(gin.CustomRecoveryWithWriter(nil, func(c *gin.Context, _ any) { render(c, errors.New("panic")) }))
	r.Use(func(c *gin.Context) {
		c.Next()
		if last := c.Errors.Last(); last != nil {
			render(c, last.Err)
		}
	})
	v1 := r.Group("/api/v1", func(c *gin.Context) {
		if c.GetHeader("X-Anonymous") != "" {
			_ = c.Error(appError{401, "unauthenticated", "unauthenticated"})
			c.Abort()
		}
	})
	v1.GET("/orders/:id", func(c *gin.Context) {
		switch c.Param("id") {
		case "2":
			_ = c.Error(appError{404, "order_not_found", "order_not_found"})
		case "3":
			_ = c.Error(appError{422, "validation_failed", "query.qty: number"})
		case "9":
			panic("private detail")
		default:
			c.JSON(http.StatusOK, gin.H{})
		}
	})
	probe := func(c *gin.Context) { c.JSON(http.StatusOK, gin.H{"status": "ok"}) }
	r.GET("/health", probe)
	r.GET("/ready", func(c *gin.Context) {
		if c.GetHeader("X-Unready") != "" {
			_ = c.Error(appError{503, "not_ready", "not_ready"})
			return
		}
		probe(c)
	})
	r.NoRoute(func(c *gin.Context) { _ = c.Error(appError{404, "not_found", "not_found"}) })

	for _, tc := range [][2]string{
		{"case-ok", "/api/v1/orders/1"}, {"case-anonymous", "/api/v1/orders/1"}, {"case-missing", "/api/v1/orders/2"},
		{"case-invalid", "/api/v1/orders/3?qty=submitted-value"}, {"case-crash", "/api/v1/orders/9"},
		{"case-unmatched", "/nope"}, {"case-health", "/health"}, {"case-ready", "/ready"}, {"case-unready", "/ready"},
	} {
		req := httptest.NewRequest(http.MethodGet, tc[1], nil)
		req.Header.Set("X-Request-ID", tc[0])
		if tc[0] == "case-anonymous" {
			req.Header.Set("X-Anonymous", "1")
		}
		if tc[0] == "case-unready" {
			req.Header.Set("X-Unready", "1")
		}
		w := httptest.NewRecorder()
		r.ServeHTTP(w, req)
		line, _ := json.Marshal(map[string]any{"reply": tc[0], "status": w.Code, "request_id": w.Header().Get("X-Request-ID")})
		fmt.Println(string(line))
	}
}
