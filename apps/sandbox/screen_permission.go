package main

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"log/slog"
	"os"
	"path/filepath"

	"github.com/cohub/apps/sandbox/display"
)

// Each share keeps the desktop's permission to itself, since one opens a single session.

func machineScreenPermission(configPath string) string { return configPath + ".screen" }

func screenPermission(workspace string) string {
	config, err := os.UserConfigDir()
	if err != nil {
		config = os.TempDir()
	}
	name := sha256.Sum256([]byte(workspace))
	return filepath.Join(config, "cohub", "screens", hex.EncodeToString(name[:8]))
}

// allowScreen has whoever is at this computer answer the desktop's question
// now, for the owner to open the screen later.
func allowScreen(configPath string, logger *slog.Logger) error {
	if configPath == "" {
		return errors.New("--allow-screen needs --config")
	}
	ctx := context.Background()
	joinDesktop(ctx)
	permission, err := display.Allow(ctx, display.Consent{Path: machineScreenPermission(configPath), Ask: true}, logger, func() {
		fmt.Println("Answer the dialog on this computer's screen: allow remote control, and let it remember the choice.")
	})
	switch {
	case err != nil:
		return err
	case !permission.Remembered:
		return errors.New("the desktop will not remember this, so the screen cannot be opened later; run this again and let it remember the choice")
	case !permission.Input:
		fmt.Println("The screen can be viewed but not controlled. To control it, run this again and allow remote interaction.")
	case !permission.Clipboard:
		fmt.Println("Without the clipboard, only what this computer's keyboard has can be typed. To type any text, run this again and allow it.")
	}
	return nil
}
