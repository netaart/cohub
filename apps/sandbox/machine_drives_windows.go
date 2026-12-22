package main

import "golang.org/x/sys/windows"

func windowsDrives() []string {
	mask, err := windows.GetLogicalDrives()
	if err != nil {
		return nil
	}
	var drives []string
	for letter := 0; letter < 26; letter++ {
		if mask&(1<<letter) != 0 {
			drives = append(drives, string(rune('A'+letter))+`:\`)
		}
	}
	return drives
}
