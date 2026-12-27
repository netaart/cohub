package display

import (
	"strings"
	"testing"
)

func TestCursorAndClipboardKeepToWhatFits(t *testing.T) {
	cursor := ScreenCursor{X: 2, Y: -1, Shape: "hand"}.clean()
	if cursor.X != 1 || cursor.Y != 0 || cursor.Shape != "default" || cursor.Visible {
		t.Errorf("unexpected cursor %+v", cursor)
	}
	long := strings.Repeat("你", MaxClipboardLen)
	text := Clipboard{Text: long}.clean().Text
	if len(text) > MaxClipboardLen || !strings.HasPrefix(long, text) || strings.ContainsRune(text, '\uFFFD') {
		t.Errorf("clipboard kept %d bytes, not a prefix of what it was given", len(text))
	}
}
