//go:build linux && !android

package display

import (
	"fmt"
	"slices"
	"strings"
	"time"

	"golang.org/x/sys/unix"
)

// evdevRows lists the characters of a US keyboard by the Linux code of the
// first key in each row, plain and with Shift.
var evdevRows = []struct {
	first          uint32
	plain, shifted string
}{
	{2, "1234567890-=", "!@#$%^&*()_+"},
	{16, "qwertyuiop[]", "QWERTYUIOP{}"},
	{30, "asdfghjkl;'`", "ASDFGHJKL:\"~"},
	{43, "\\zxcvbnm,./", "|ZXCVBNM<>?"},
}

// The codes from F13 to the last one X11 apps can receive take the
// characters a US keyboard lacks.
const (
	evdevSpareFirst = 183
	evdevSpareLast  = 247
	evdevSpares     = evdevSpareLast - evdevSpareFirst + 1
	xkbEvdevOffset  = 8
)

type waylandKey struct {
	code  uint32
	shift bool
}

var waylandKeys = func() map[uint32]waylandKey {
	keys := map[uint32]waylandKey{}
	for _, key := range namedKeys {
		keys[key.x11] = waylandKey{code: uint32(key.evdev)}
	}
	for _, row := range evdevRows {
		for i := range row.plain {
			code := row.first + uint32(i)
			keys[uint32(row.plain[i])] = waylandKey{code: code}
			keys[uint32(row.shifted[i])] = waylandKey{code: code, shift: true}
		}
	}
	return keys
}()

var waylandModifiers = map[uint32]uint32{ // XKB masks, by keysym
	namedKeys["Shift"].x11:   1 << 0,
	namedKeys["Control"].x11: 1 << 2,
	namedKeys["Alt"].x11:     1 << 3,
	namedKeys["Meta"].x11:    1 << 6,
}

const waylandCapsLock = 1 << 1

// X11 apps look keys up in the keymap of the moment, so those already sent
// need this long to be read before their codes mean something else.
const waylandRekeyDelay = 100 * time.Millisecond

type waylandKeyboard struct {
	screen *waylandScreen
	id     uint32
	extra  []uint32 // the keysyms on the spare codes
	held   uint32   // modifier masks
	locked uint32
}

// waylandKeymap is a US keyboard with extra on its spare codes. Real key codes
// matter to apps that read them, such as browsers and games.
func waylandKeymap(extra []uint32) string {
	levels := map[uint32][2]uint32{}
	for keysym, key := range waylandKeys {
		syms := levels[key.code]
		if key.shift {
			syms[1] = keysym
		} else {
			syms[0] = keysym
		}
		levels[key.code] = syms
	}
	for i, keysym := range extra {
		levels[evdevSpareFirst+uint32(i)] = [2]uint32{keysym}
	}
	var codes, symbols strings.Builder
	for code := range uint32(evdevSpareLast + 1) {
		syms, ok := levels[code]
		if !ok {
			continue
		}
		fmt.Fprintf(&codes, "<K%d> = %d;\n", code, code+xkbEvdevOffset)
		if syms[1] == 0 {
			fmt.Fprintf(&symbols, "key <K%d> { [ %#x ] };\n", code, syms[0])
		} else {
			fmt.Fprintf(&symbols, "key <K%d> { [ %#x, %#x ] };\n", code, syms[0], syms[1])
		}
	}
	for _, modifier := range [][2]string{{"Shift", "Shift"}, {"Lock", "CapsLock"}, {"Control", "Control"}, {"Mod1", "Alt"}, {"Mod4", "Meta"}} {
		fmt.Fprintf(&symbols, "modifier_map %s { <K%d> };\n", modifier[0], namedKeys[modifier[1]].evdev)
	}
	return fmt.Sprintf(`xkb_keymap {
xkb_keycodes "cohub" { minimum = %d; maximum = 255;
%s};
xkb_types "cohub" { include "complete" };
xkb_compatibility "cohub" { include "complete" };
xkb_symbols "cohub" {
%s};
};
`, xkbEvdevOffset, &codes, &symbols)
}

func (k *waylandKeyboard) load(extra []uint32) error {
	if len(k.extra) > 0 {
		time.Sleep(waylandRekeyDelay)
	}
	keymap := append([]byte(waylandKeymap(extra)), 0)
	fd, err := memoryFile("cohub-keymap", int64(len(keymap)))
	if err != nil {
		return errorf(CodeFailed, "write a keymap: %v", err)
	}
	defer unix.Close(fd)
	if _, err := unix.Pwrite(fd, keymap, 0); err != nil {
		return errorf(CodeFailed, "write a keymap: %v", err)
	}
	const xkbV1 = uint32(1)
	if _, err := k.screen.conn.request(k.id, 0, xkbV1, wlFD(fd), uint32(len(keymap))); err != nil {
		return k.screen.settle(err)
	}
	k.extra = extra
	return k.modifiers()
}

func (k *waylandKeyboard) find(keysym uint32) (waylandKey, bool) {
	if key, ok := waylandKeys[keysym]; ok {
		return key, true
	}
	if i := slices.Index(k.extra, keysym); i >= 0 {
		return waylandKey{code: evdevSpareFirst + uint32(i)}, true
	}
	return waylandKey{}, false
}

func (k *waylandKeyboard) modifiers() error {
	_, err := k.screen.conn.request(k.id, 2, k.held, uint32(0), k.locked, uint32(0))
	return k.screen.settle(err)
}

func (k *waylandKeyboard) send(code uint32, down bool) error {
	state := uint32(0)
	if down {
		state = 1
	}
	_, err := k.screen.conn.request(k.id, 1, k.screen.stamp(), code, state)
	return k.screen.settle(err)
}

func (k *waylandKeyboard) press(keysym uint32, down bool) error {
	key, ok := k.find(keysym)
	if !ok {
		if err := k.load([]uint32{keysym}); err != nil {
			return err
		}
		key, _ = k.find(keysym)
	}
	if mask := waylandModifiers[keysym]; mask != 0 {
		if err := k.send(key.code, down); err != nil {
			return err
		}
		k.held &^= mask
		if down {
			k.held |= mask
		}
		return k.modifiers()
	}
	shift := namedKeys["Shift"].x11
	borrowed := down && key.shift && k.held&waylandModifiers[shift] == 0
	if borrowed {
		if err := k.press(shift, true); err != nil {
			return err
		}
	}
	err := k.send(key.code, down)
	if borrowed {
		if released := k.press(shift, false); err == nil {
			err = released
		}
	}
	if err == nil && down && keysym == namedKeys["CapsLock"].x11 {
		k.locked ^= waylandCapsLock
		err = k.modifiers()
	}
	return err
}

func (k *waylandKeyboard) text(text string) error {
	keysyms := make([]uint32, 0, len(text))
	for _, r := range text {
		switch r {
		case '\n':
			keysyms = append(keysyms, namedKeys["Enter"].x11)
		case '\t':
			keysyms = append(keysyms, namedKeys["Tab"].x11)
		default:
			keysyms = append(keysyms, runeKeysym(r))
		}
	}
	for i, keysym := range keysyms {
		if _, ok := k.find(keysym); !ok {
			if err := k.load(k.missing(keysyms[i:])); err != nil {
				return err
			}
		}
		if err := k.press(keysym, true); err != nil {
			return err
		}
		if err := k.press(keysym, false); err != nil {
			return err
		}
	}
	return nil
}

// missing picks the next characters to put on the spare codes, as many as fit.
func (k *waylandKeyboard) missing(keysyms []uint32) []uint32 {
	var extra []uint32
	for _, keysym := range keysyms {
		if _, ok := waylandKeys[keysym]; ok || slices.Contains(extra, keysym) {
			continue
		}
		if extra = append(extra, keysym); len(extra) == evdevSpares {
			break
		}
	}
	return extra
}
