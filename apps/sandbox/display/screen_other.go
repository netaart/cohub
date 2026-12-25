//go:build !(linux && !android) && !darwin && !windows

package display

import (
	"fmt"
	"log/slog"
)

func platformDialer(spec string, _ Consent, _ *slog.Logger) (Dialer, error) {
	return nil, fmt.Errorf("display spec %q is not supported on this platform", spec)
}
