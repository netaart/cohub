package process

import (
	"os/exec"
	"sync"
)

var commandShell = sync.OnceValue(func() string {
	if _, err := exec.LookPath("bash"); err == nil {
		return "bash"
	}
	return "sh"
})

// shellFlag asks for a login shell only of bash: some sh reject -l.
func shellFlag(shell string, login bool) string {
	if login && shell == "bash" {
		return "-lc"
	}
	return "-c"
}
