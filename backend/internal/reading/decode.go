package reading

import (
	"bytes"
	"encoding/binary"
	"unicode/utf16"
	"unicode/utf8"

	"golang.org/x/text/encoding"
	"golang.org/x/text/encoding/simplifiedchinese"
	"golang.org/x/text/transform"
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

func (e textEncoding) gbDecoder() *encoding.Decoder {
	if e == gbk {
		return simplifiedchinese.GBK.NewDecoder()
	}
	return simplifiedchinese.GB18030.NewDecoder()
}

// A non-final cut can leave part of the next character for the next segment.
// At a known boundary (including the end of the file), all bytes belong here.
func completeUTF8Prefix(src []byte) []byte {
	for i := max(0, len(src)-3); i < len(src); i++ {
		if !utf8.FullRune(src[i:]) {
			return src[:i]
		}
	}
	return src
}

func (e textEncoding) decode(src []byte, final bool) (text string, consumed int, replaced bool) {
	switch e {
	case utf8Text:
		if !final {
			src = completeUTF8Prefix(src)
		}
		if utf8.Valid(src) {
			return string(src), len(src), false
		}
		return string([]rune(string(src))), len(src), true
	case utf16LE, utf16BE:
		return decodeUTF16(src, e.byteOrder(), final)
	default:
		return e.decodeGB(src, final)
	}
}

func decodeUTF16(src []byte, order binary.ByteOrder, final bool) (string, int, bool) {
	dst := make([]byte, 0, len(src))
	bad := false
	i := 0
	for i+1 < len(src) {
		r := rune(order.Uint16(src[i:]))
		if utf16.IsSurrogate(r) {
			if r < 0xdc00 && i+4 > len(src) && !final {
				break
			}
			next := rune(0)
			if i+4 <= len(src) {
				next = rune(order.Uint16(src[i+2:]))
			}
			r = utf16.DecodeRune(r, next)
			if r == utf8.RuneError {
				bad = true
			} else {
				i += 2
			}
		}
		dst = utf8.AppendRune(dst, r)
		i += 2
	}
	if final && i < len(src) {
		dst = utf8.AppendRune(dst, utf8.RuneError)
		i++
		bad = true
	}
	return string(dst), i, bad
}

func (e textEncoding) decodeGB(src []byte, final bool) (string, int, bool) {
	// One bad byte can produce a three-byte replacement. Neither decoder
	// produces more than that per input byte.
	dst := make([]byte, 3*len(src))
	decoder := e.gbDecoder()
	n, used, _ := decoder.Transform(dst, src, final)
	dst = dst[:n]
	bad := bytes.Contains(dst, []byte("\ufffd"))
	if bad && e == gb18030 && bytes.Contains(src, []byte("\x84\x31\xa4\x37")) {
		bad = gbReplaced(decoder, src, dst, final)
	}
	return string(dst), used, bad
}

// GB18030 can also encode a literal U+FFFD. Its bytes can occur across
// character boundaries, so locate the actual input via Transform's nSrc.
func gbReplaced(decoder *encoding.Decoder, src, dst []byte, final bool) bool {
	for {
		i := bytes.Index(dst, []byte("\ufffd"))
		if i == -1 {
			return false
		}
		_, used, err := decoder.Transform(dst[:i], src, final)
		if err != transform.ErrShortDst || !bytes.HasPrefix(src[used:], []byte("\x84\x31\xa4\x37")) {
			return true
		}
		src, dst = src[used+4:], dst[i+3:]
	}
}
