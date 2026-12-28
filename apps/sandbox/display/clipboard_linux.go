//go:build linux && !android

package display

import (
	"context"
	"fmt"
	"os/exec"
	"strings"
)

// clipboardTool reads and sets the clipboard through xclip or xsel, which stay
// behind to serve the text to other apps.
type clipboardTool struct {
	program string
}

func findClipboardTool() *clipboardTool {
	for _, program := range []string{"xclip", "xsel"} {
		if path, err := exec.LookPath(program); err == nil {
			return &clipboardTool{program: path}
		}
	}
	return nil
}

func (t *clipboardTool) read(ctx context.Context) (string, error) {
	runCtx, cancel := context.WithTimeout(ctx, clipboardTimeout)
	defer cancel()
	var cmd *exec.Cmd
	if strings.HasSuffix(t.program, "xclip") {
		cmd = exec.CommandContext(runCtx, t.program, "-selection", "clipboard", "-o")
	} else {
		cmd = exec.CommandContext(runCtx, t.program, "--clipboard", "--output")
	}
	out, err := cmd.Output()
	if err != nil {
		// An empty clipboard makes both tools fail.
		return "", nil
	}
	return string(out), nil
}

func (t *clipboardTool) write(ctx context.Context, text string) error {
	if text == "" {
		return nil
	}
	runCtx, cancel := context.WithTimeout(ctx, clipboardTimeout)
	defer cancel()
	var cmd *exec.Cmd
	if strings.HasSuffix(t.program, "xclip") {
		cmd = exec.CommandContext(runCtx, t.program, "-selection", "clipboard", "-i")
	} else {
		cmd = exec.CommandContext(runCtx, t.program, "--clipboard", "--input")
	}
	cmd.Stdin = strings.NewReader(text)
	if err := cmd.Run(); err != nil {
		return fmt.Errorf("set the clipboard: %w", err)
	}
	return nil
}

func (s *x11Screen) Clipboard(ctx context.Context) (string, error) {
	tool := findClipboardTool()
	if tool == nil {
		return "", nil
	}
	return tool.read(ctx)
}

func (s *x11Screen) SetClipboard(ctx context.Context, text string) error {
	tool := findClipboardTool()
	if tool == nil {
		return errorf(CodeUnsupported, "install xclip or xsel to set the clipboard")
	}
	return tool.write(ctx, text)
}

// Clipboard is what the portal shares of the machine's clipboard.
func (s *portalScreen) Clipboard(context.Context) (string, error) {
	if !s.session.pastes {
		return "", nil
	}
	return s.session.clipboard.read()
}

func (s *portalScreen) SetClipboard(_ context.Context, text string) error {
	if !s.session.pastes {
		return errorf(CodeUnsupported, "the desktop does not let this session use the clipboard")
	}
	return s.session.clipboard.write(text)
}

func (c *portalClipboard) read() (string, error) {
	c.mu.Lock()
	ours, text := c.owned, c.text
	c.mu.Unlock()
	if ours {
		return text, nil
	}
	if before, ok := c.copied(); ok {
		return before, nil
	}
	return "", nil
}

func (c *portalClipboard) write(text string) error {
	if text == "" {
		return nil
	}
	return c.offer(text, nil)
}
