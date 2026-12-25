//go:build !linux || android

package display

func Allow(Consent, func()) (Permission, error) {
	return Permission{Remembered: true, Input: true, Clipboard: true}, nil
}
