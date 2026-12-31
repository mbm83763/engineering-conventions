package config

import "log/slog"

type Config struct {
	LogLevel                         slog.Level
	LogFormat, Service, Env, Version string
}
