package main

import (
	"crypto/rand"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"maps"
	"net/http"
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"strings"

	"github.com/cohub/apps/sandbox/tunnel"
)

// settingsChange is one thing the machine's owner allows, or stops allowing,
// from Cohub. The CLI makes the same changes on this computer.
type settingsChange struct {
	AllowFolder  string `json:"allowFolder"`
	AllowPort    int    `json:"allowPort"`
	DisallowPort int    `json:"disallowPort"`
}

type settingsResult struct {
	Ports []int `json:"ports"`
	// Folder is AllowFolder with its links resolved: the path to serve.
	Folder string `json:"folder,omitempty"`
}

var errInvalidSetting = errors.New("expected a folder or a port between 1 and 65535")

func validPort(port int) bool { return port > 0 && port <= 65535 }

// realFolder is an existing folder with its links resolved, as the CLI records
// it; `~` is the home folder.
func realFolder(path string) (string, error) {
	if rest, ok := strings.CutPrefix(path, "~"); ok && (rest == "" || os.IsPathSeparator(rest[0])) {
		home, err := os.UserHomeDir()
		if err != nil {
			return "", err
		}
		path = filepath.Join(home, rest)
	}
	if !filepath.IsAbs(path) {
		return "", fmt.Errorf("%s is not an absolute path", path)
	}
	resolved, err := filepath.EvalSymlinks(path)
	if errors.Is(err, os.ErrNotExist) {
		return "", fmt.Errorf("%s %w", path, errFolderMissing)
	}
	if err != nil {
		return "", err
	}
	if info, err := os.Stat(resolved); err != nil || !info.IsDir() {
		return "", fmt.Errorf("%s is not a folder", path)
	}
	return resolved, nil
}

func (m *machine) changeSettings(change settingsChange) (settingsResult, error) {
	m.settingsMu.Lock()
	defer m.settingsMu.Unlock()
	config, err := loadMachineConfig(m.configPath)
	if err != nil {
		return settingsResult{}, err
	}
	result := settingsResult{Ports: append([]int{}, config.Ports...)}
	switch {
	case change.AllowFolder != "":
		if result.Folder, err = realFolder(change.AllowFolder); err != nil {
			return result, fmt.Errorf("%w: %w", errInvalidSetting, err)
		}
		if config.checkRoot(result.Folder) == nil {
			return result, nil
		}
		return result, updateMachineConfig(m.configPath, map[string]any{"roots": append(config.Roots, result.Folder)})
	case validPort(change.AllowPort):
		if slices.Contains(result.Ports, change.AllowPort) {
			return result, nil
		}
		result.Ports = append(result.Ports, change.AllowPort)
		slices.Sort(result.Ports)
		delete(config.PortKeys, change.AllowPort)
	case validPort(change.DisallowPort):
		result.Ports = slices.DeleteFunc(result.Ports, func(port int) bool { return port == change.DisallowPort })
		delete(config.PortKeys, change.DisallowPort)
	default:
		return result, errInvalidSetting
	}
	return result, updateMachineConfig(m.configPath, map[string]any{"ports": result.Ports, "portKeys": config.PortKeys})
}

// portAddresses gives every allowed port a key, and drops those of other ports.
func (m *machine) portAddresses() ([]portAddress, error) {
	m.settingsMu.Lock()
	defer m.settingsMu.Unlock()
	config, err := loadMachineConfig(m.configPath)
	if err != nil {
		return nil, err
	}
	addresses, keys := []portAddress{}, map[int]string{}
	for _, port := range config.Ports {
		if keys[port] = config.PortKeys[port]; keys[port] == "" {
			keys[port] = rand.Text()
		}
		addresses = append(addresses, portAddress{Port: port, Key: keys[port]})
	}
	if maps.Equal(keys, config.PortKeys) {
		return addresses, nil
	}
	return addresses, updateMachineConfig(m.configPath, map[string]any{"portKeys": keys})
}

// updateMachineConfig replaces values of machine.json in one step, keeping
// everything else a newer CLI may have written there.
func updateMachineConfig(path string, values map[string]any) error {
	data, err := os.ReadFile(path)
	if err != nil {
		return err
	}
	config := map[string]json.RawMessage{}
	if err := json.Unmarshal(data, &config); err != nil {
		return err
	}
	for key, value := range values {
		if config[key], err = json.Marshal(value); err != nil {
			return err
		}
	}
	if data, err = json.MarshalIndent(config, "", "  "); err != nil {
		return err
	}
	temp, err := os.CreateTemp(filepath.Dir(path), filepath.Base(path)+".*.tmp") // mode 0600
	if err != nil {
		return err
	}
	defer os.Remove(temp.Name())
	_, err = temp.Write(append(data, '\n'))
	if err = errors.Join(err, temp.Close()); err != nil {
		return err
	}
	return os.Rename(temp.Name(), path)
}

func (r *machineRouter) settings(scope []string, pin *tunnel.Pin, method string) (http.Handler, int, string) {
	if method != http.MethodPost {
		return nil, http.StatusMethodNotAllowed, "Method not allowed"
	}
	if r.change == nil || pin != nil || !slices.Equal(scope, []string{"settings:write"}) {
		return nil, http.StatusForbidden, "The relay token does not allow settings:write"
	}
	return http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
		var change settingsChange
		var result settingsResult
		err := json.NewDecoder(io.LimitReader(req.Body, 32<<10)).Decode(&change)
		if err != nil {
			err = errInvalidSetting
		} else {
			result, err = r.change(change)
		}
		w.Header().Set("Content-Type", "application/json")
		if err != nil {
			status := http.StatusInternalServerError
			if errors.Is(err, errInvalidSetting) {
				status = http.StatusUnprocessableEntity
			}
			w.WriteHeader(status)
			message := strings.TrimPrefix(err.Error(), errInvalidSetting.Error()+": ")
			_ = json.NewEncoder(w).Encode(map[string]string{"message": message})
			return
		}
		_ = json.NewEncoder(w).Encode(result)
	}), 0, ""
}

// browseFolders lists any folder for the machine's owner, to pick one to
// allow; without a path, the places to start from.
func (c machineConfig) browseFolders(path string) (folderListing, int, error) {
	folders := []folderEntry{}
	if path == "" {
		places := append([]string{}, c.Roots...)
		if home, err := os.UserHomeDir(); err == nil {
			places = append([]string{home}, places...)
		}
		for _, place := range append(places, volumes()...) {
			if place, err := realFolder(place); err == nil && !slices.ContainsFunc(folders, func(item folderEntry) bool { return item.Path == place }) {
				folders = append(folders, folderEntry{Name: place, Path: place})
			}
		}
		return folderListing{Folders: folders}, 0, nil
	}
	path, err := realFolder(path)
	if err != nil {
		return folderListing{}, http.StatusNotFound, err
	}
	entries, err := os.ReadDir(path)
	if errors.Is(err, os.ErrPermission) {
		return folderListing{}, http.StatusForbidden, fmt.Errorf("this computer does not let Cohub open %s", path)
	}
	if err != nil {
		return folderListing{}, http.StatusInternalServerError, err
	}
	for _, entry := range entries {
		if len(folders) == maxListedFolders {
			break
		}
		if strings.HasPrefix(entry.Name(), ".") || !entry.IsDir() && entry.Type()&(os.ModeSymlink|os.ModeIrregular) == 0 {
			continue
		}
		full := filepath.Join(path, entry.Name())
		if !entry.IsDir() {
			if full, err = realFolder(full); err != nil {
				continue
			}
		}
		folders = append(folders, folderEntry{Name: entry.Name(), Path: full})
	}
	listing := folderListing{Path: &path, Folders: folders}
	if parent := filepath.Dir(path); parent != path {
		listing.Parent = &parent
	}
	return listing, 0, nil
}

// volumes are the tops of this computer's file system.
func volumes() []string {
	if runtime.GOOS != "windows" {
		return []string{"/"}
	}
	return windowsDrives()
}
