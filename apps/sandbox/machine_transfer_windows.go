package main

import (
	"os"

	"golang.org/x/sys/windows"
)

const transferReadFlags = os.O_RDONLY

func singleTransferLink(file *os.File, _ os.FileInfo) bool {
	var info windows.ByHandleFileInformation
	return windows.GetFileInformationByHandle(windows.Handle(file.Fd()), &info) == nil && info.NumberOfLinks == 1
}
