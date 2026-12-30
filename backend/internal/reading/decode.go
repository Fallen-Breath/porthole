package reading

import (
	"bytes"
	"encoding/binary"
	"unicode/utf16"
	"unicode/utf8"

	"golang.org/x/text/encoding/simplifiedchinese"
)

type textEncoding string

const (
	utf8Text textEncoding = "utf-8"
	utf16LE  textEncoding = "utf-16le"
	utf16BE  textEncoding = "utf-16be"
	gbk      textEncoding = "gbk"
	gb18030  textEncoding = "gb18030"
)

func (e textEncoding) valid() bool {
	switch e {
	case utf8Text, utf16LE, utf16BE, gbk, gb18030:
		return true
	}
	return false
}

func (e textEncoding) bomSize(head []byte) int {
	switch e {
	case utf8Text:
		if bytes.HasPrefix(head, []byte("\xef\xbb\xbf")) {
			return 3
		}
	case utf16LE:
		if bytes.HasPrefix(head, []byte("\xff\xfe")) {
			return 2
		}
	case utf16BE:
		if bytes.HasPrefix(head, []byte("\xfe\xff")) {
			return 2
		}
	}
	return 0
}

func (e textEncoding) byteOrder() binary.ByteOrder {
	if e == utf16LE {
		return binary.LittleEndian
	}
	return binary.BigEndian
}

func byteOrderMark(head []byte) textEncoding {
	for _, enc := range []textEncoding{utf8Text, utf16LE, utf16BE} {
		if enc.bomSize(head) != 0 {
			return enc
		}
	}
	return ""
}

// Only a non-final cut can leave part of a character for the next read.
func (e textEncoding) prefixLength(src []byte) int {
	switch e {
	case utf8Text:
		for i := max(0, len(src)-3); i < len(src); i++ {
			if !utf8.FullRune(src[i:]) {
				return i
			}
		}
		return len(src)
	case utf16LE, utf16BE:
		n := len(src) &^ 1
		if n >= 2 {
			last := e.byteOrder().Uint16(src[n-2:])
			if last >= 0xd800 && last < 0xdc00 {
				n -= 2
			}
		}
		return n
	default:
		_, used := decodeGB(src, false)
		return used
	}
}

// Column scans need both the decoded text and the number of original
// bytes it spans. The GB decoder determines both in a single pass.
func (e textEncoding) decodePrefix(src []byte, offset int64, final bool) (string, int) {
	if e == gbk || e == gb18030 {
		text, used := decodeGB(src, final)
		return string(text), used
	}
	if !final {
		src = src[:e.prefixLength(src)]
	}
	used := len(src)
	if offset == 0 {
		src = src[e.bomSize(src):]
	}
	if e == utf8Text {
		return string(src), used
	}
	order := e.byteOrder()
	units := make([]uint16, (len(src)+1)/2)
	for i := 0; i+1 < len(src); i += 2 {
		units[i/2] = order.Uint16(src[i:])
	}
	if len(src)%2 != 0 {
		units[len(units)-1] = utf8.RuneError
	}
	return string(utf16.Decode(units)), used
}

func decodeGB(src []byte, final bool) ([]byte, int) {
	// A replacement can produce three bytes per input byte.
	dst := make([]byte, 3*len(src))
	n, used, _ := simplifiedchinese.GB18030.NewDecoder().Transform(dst, src, final)
	return dst[:n], used
}
