//go:build !linux || android

package display

import (
	"context"
	"log/slog"
)

func allowOnDesktop(context.Context, Consent, *slog.Logger, func()) (Permission, error) {
	return Permission{Remembered: true, Input: true, Clipboard: true}, nil
}
