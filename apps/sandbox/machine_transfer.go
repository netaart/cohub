package main

import (
	"crypto/rand"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"

	"github.com/cohub/apps/sandbox/tunnel"
)

const transferSize = "X-Transfer-Size"

func (r *machineRouter) transfer(scope []string, pin *tunnel.Pin, method string) (http.Handler, int, string) {
	needed := "transfer:read"
	if method == http.MethodPut {
		needed = "transfer:write"
	} else if method != http.MethodGet {
		return nil, http.StatusMethodNotAllowed, "Method not allowed"
	}
	if r.config == nil || pin == nil || pin.Path == "" || !slices.Equal(scope, []string{needed}) {
		return nil, http.StatusForbidden, "A transfer ticket for this file is required"
	}
	return http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
		dir, name, err := r.config().transferParent(pin.Path)
		if err == nil {
			defer dir.Close()
			if method == http.MethodGet {
				err = downloadTransfer(w, dir, name)
			} else {
				err = uploadTransfer(req, dir, name)
				if err == nil {
					w.WriteHeader(http.StatusNoContent)
				}
			}
		}
		if err == nil {
			return
		}
		status, message := http.StatusInternalServerError, "Could not transfer the file"
		switch {
		case errors.Is(err, os.ErrPermission):
			status, message = http.StatusForbidden, "Choose a regular file inside an allowed folder, without links"
		case errors.Is(err, os.ErrNotExist):
			status, message = http.StatusNotFound, "File or parent folder not found"
		case errors.Is(err, os.ErrExist):
			status, message = http.StatusConflict, "Destination already exists"
		case errors.Is(err, os.ErrInvalid):
			status, message = http.StatusBadRequest, "Upload size mismatch"
		}
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(status)
		_ = json.NewEncoder(w).Encode(map[string]string{"message": message})
	}), 0, ""
}

// The CLI records real paths. Walk from the volume down, including the allowed
// root itself, so replacing it or an ancestor with a link cannot redirect I/O.
func (c machineConfig) transferParent(path string) (*os.Root, string, error) {
	if strings.ContainsAny(path, "\x00\r\n") || strings.HasSuffix(path, "/") || strings.HasSuffix(path, `\`) {
		return nil, "", os.ErrPermission
	}
	for _, part := range strings.FieldsFunc(path, func(r rune) bool { return r == '/' || r == '\\' }) {
		if part == ".." || part == "." {
			return nil, "", os.ErrPermission
		}
	}
	if strings.HasPrefix(path, "~/") {
		home, err := os.UserHomeDir()
		if err != nil {
			return nil, "", err
		}
		path = filepath.Join(home, path[2:])
	}
	path = filepath.Clean(path)
	parent, name := filepath.Dir(path), filepath.Base(path)
	if !filepath.IsAbs(path) || !slices.ContainsFunc(c.Roots, func(root string) bool { return filepath.IsAbs(root) && within(root, parent) }) {
		return nil, "", os.ErrPermission
	}
	volume := filepath.VolumeName(path) + string(filepath.Separator)
	dir, err := os.OpenRoot(volume)
	if err != nil {
		return nil, "", err
	}
	for _, part := range strings.Split(strings.TrimPrefix(parent, volume), string(filepath.Separator)) {
		if part == "" {
			continue
		}
		info, err := dir.Lstat(part)
		if err != nil || !info.IsDir() {
			dir.Close()
			if err == nil {
				err = os.ErrPermission
			}
			return nil, "", err
		}
		next, err := dir.OpenRoot(part)
		dir.Close()
		if err != nil {
			return nil, "", err
		}
		opened, err := next.Stat(".")
		if err != nil || !os.SameFile(info, opened) {
			next.Close()
			return nil, "", os.ErrPermission
		}
		dir = next
	}
	return dir, name, nil
}

func downloadTransfer(w http.ResponseWriter, dir *os.Root, name string) error {
	before, err := dir.Lstat(name)
	if err != nil {
		return err
	}
	if !before.Mode().IsRegular() {
		return os.ErrPermission
	}
	file, err := dir.OpenFile(name, transferReadFlags, 0)
	if err != nil {
		return err
	}
	defer file.Close()
	info, err := file.Stat()
	if err != nil || !os.SameFile(info, before) || !singleTransferLink(file, info) {
		return os.ErrPermission
	}
	w.Header().Set(transferSize, strconv.FormatInt(info.Size(), 10))
	w.WriteHeader(http.StatusOK)
	// The receiver checks the count before publishing a download.
	_, _ = io.CopyN(w, file, info.Size())
	return nil
}

func uploadTransfer(req *http.Request, dir *os.Root, name string) error {
	size, err := strconv.ParseInt(req.Header.Get(transferSize), 10, 64)
	if err != nil || size < 0 || size >= 1e15 {
		return os.ErrInvalid
	}
	if _, err := dir.Lstat(name); !errors.Is(err, os.ErrNotExist) {
		if err == nil {
			return os.ErrExist
		}
		return err
	}
	temp := ".cohub-transfer-" + rand.Text()
	file, err := dir.OpenFile(temp, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o600)
	if err != nil {
		return err
	}
	defer dir.Remove(temp)
	n, err := io.Copy(file, io.LimitReader(req.Body, size+1))
	if err == nil && n != size {
		err = os.ErrInvalid
	}
	if err == nil {
		err = file.Sync()
	}
	if closeErr := file.Close(); err == nil {
		err = closeErr
	}
	if err != nil {
		return err
	}
	if err := req.Context().Err(); err != nil {
		return err
	}
	// Link publishes atomically and, unlike rename, never replaces a racing writer.
	return dir.Link(temp, name)
}
