package display

import "unicode/utf8"

type namedKey struct {
	x11   uint32 // keysym
	mac   uint16 // virtual key code
	win   uint16 // virtual-key code
	evdev uint16 // Linux key code
}

var namedKeys = map[string]namedKey{
	"Enter":      {0xff0d, 0x24, 0x0d, 28},
	"Tab":        {0xff09, 0x30, 0x09, 15},
	"Backspace":  {0xff08, 0x33, 0x08, 14},
	"Escape":     {0xff1b, 0x35, 0x1b, 1},
	"Delete":     {0xffff, 0x75, 0x2e, 111},
	"Insert":     {0xff63, 0x72, 0x2d, 110},
	"Home":       {0xff50, 0x73, 0x24, 102},
	"End":        {0xff57, 0x77, 0x23, 107},
	"PageUp":     {0xff55, 0x74, 0x21, 104},
	"PageDown":   {0xff56, 0x79, 0x22, 109},
	"ArrowLeft":  {0xff51, 0x7b, 0x25, 105},
	"ArrowUp":    {0xff52, 0x7e, 0x26, 103},
	"ArrowRight": {0xff53, 0x7c, 0x27, 106},
	"ArrowDown":  {0xff54, 0x7d, 0x28, 108},
	"Shift":      {0xffe1, 0x38, 0x10, 42},
	"Control":    {0xffe3, 0x3b, 0x11, 29},
	"Alt":        {0xffe9, 0x3a, 0x12, 56},
	"Meta":       {0xffeb, 0x37, 0x5b, 125},
	"CapsLock":   {0xffe5, 0x39, 0x14, 58},
	" ":          {0x0020, 0x31, 0x20, 57},
	"F1":         {0xffbe, 0x7a, 0x70, 59},
	"F2":         {0xffbf, 0x78, 0x71, 60},
	"F3":         {0xffc0, 0x63, 0x72, 61},
	"F4":         {0xffc1, 0x76, 0x73, 62},
	"F5":         {0xffc2, 0x60, 0x74, 63},
	"F6":         {0xffc3, 0x61, 0x75, 64},
	"F7":         {0xffc4, 0x62, 0x76, 65},
	"F8":         {0xffc5, 0x64, 0x77, 66},
	"F9":         {0xffc6, 0x65, 0x78, 67},
	"F10":        {0xffc7, 0x6d, 0x79, 68},
	"F11":        {0xffc8, 0x67, 0x7a, 87},
	"F12":        {0xffc9, 0x6f, 0x7b, 88},
}

var macCharKeys = map[rune]uint16{
	'a': 0x00, 's': 0x01, 'd': 0x02, 'f': 0x03, 'h': 0x04, 'g': 0x05, 'z': 0x06, 'x': 0x07,
	'c': 0x08, 'v': 0x09, 'b': 0x0b, 'q': 0x0c, 'w': 0x0d, 'e': 0x0e, 'r': 0x0f, 'y': 0x10,
	't': 0x11, '1': 0x12, '2': 0x13, '3': 0x14, '4': 0x15, '6': 0x16, '5': 0x17, '=': 0x18,
	'9': 0x19, '7': 0x1a, '-': 0x1b, '8': 0x1c, '0': 0x1d, ']': 0x1e, 'o': 0x1f, 'u': 0x20,
	'[': 0x21, 'i': 0x22, 'p': 0x23, 'l': 0x25, 'j': 0x26, '\'': 0x27, 'k': 0x28, ';': 0x29,
	'\\': 0x2a, ',': 0x2b, '/': 0x2c, 'n': 0x2d, 'm': 0x2e, '.': 0x2f, '`': 0x32,
}

var macShifted = map[rune]rune{
	'~': '`', '!': '1', '@': '2', '#': '3', '$': '4', '%': '5', '^': '6', '&': '7', '*': '8', '(': '9',
	')': '0', '_': '-', '+': '=', '{': '[', '}': ']', '|': '\\', ':': ';', '"': '\'', '<': ',', '>': '.', '?': '/',
}

const (
	macShift    uint64 = 0x00020000
	macControl  uint64 = 0x00040000
	macAlt      uint64 = 0x00080000
	macCommand  uint64 = 0x00100000
	macShortcut        = macControl | macAlt | macCommand
)

var macModifiers = map[string]uint64{"Shift": macShift, "Control": macControl, "Alt": macAlt, "Meta": macCommand}

type macStroke struct {
	code  uint16
	down  bool
	flags uint64
	text  string
}

func macStrokes(r rune, held uint64, down bool) ([]macStroke, bool) {
	code, shift, ok := macKey(r)
	if !ok {
		return []macStroke{{down: down, flags: held, text: string(r)}}, held&macShortcut == 0
	}
	text := string(r)
	if held&macShortcut != 0 {
		text = ""
	}
	if !shift || held&macShift != 0 {
		return []macStroke{{code, down, held, text}}, true
	}
	key := macStroke{code, down, held | macShift, text}
	if down {
		return []macStroke{{namedKeys["Shift"].mac, true, held | macShift, ""}, key}, true
	}
	return []macStroke{key, {namedKeys["Shift"].mac, false, held, ""}}, true
}

func macKey(r rune) (code uint16, shift bool, ok bool) {
	switch base, shifted := macShifted[r]; {
	case shifted:
		r, shift = base, true
	case r >= 'A' && r <= 'Z':
		r, shift = r-'A'+'a', true
	}
	code, ok = macCharKeys[r]
	return code, shift, ok
}

func x11Keysym(key string) (uint32, bool) {
	if named, ok := namedKeys[key]; ok {
		return named.x11, true
	}
	r, size := utf8.DecodeRuneInString(key)
	if r == utf8.RuneError || size != len(key) {
		return 0, false
	}
	return runeKeysym(r), true
}

func textKeysym(r rune) uint32 {
	switch r {
	case '\n':
		return namedKeys["Enter"].x11
	case '\t':
		return namedKeys["Tab"].x11
	}
	return runeKeysym(r)
}

func runeKeysym(r rune) uint32 {
	if r >= 0x20 && r <= 0x7e || r >= 0xa0 && r <= 0xff {
		return uint32(r)
	}
	return 0x01000000 | uint32(r)
}
