package reading

import (
	"bytes"
	"strings"
	"unicode/utf8"
)

func byteOrderMark(data []byte) textEncoding {
	for _, enc := range []textEncoding{utf8Text, utf16LE, utf16BE} {
		if enc.bomSize(data) != 0 {
			return enc
		}
	}
	return ""
}

func decodeFile(data []byte, enc textEncoding) fileContent {
	bom := byteOrderMark(data)
	if enc == "" {
		enc = bom
	}
	if enc == "" {
		zeros := bytes.Count(data, []byte{0})
		if zeros == 0 {
			return decodeUnmarked(data)
		}
		enc = guessUTF16(data, zeros)
		if enc == "" {
			return fileContent{}
		}
	}
	text, _, replaced := enc.decode(data[enc.bomSize(data):], true)
	return fileContent{
		Encoding: enc, Text: text, BOM: bom == enc, HadReplacement: replaced,
		Suspect: (bom != "" && bom != enc) || strings.IndexByte(text, 0) >= 0,
	}
}

// Chinese characters need not contain any zero bytes. Look at the
// alignment of the zeros we do have, discounting binary padding.
func guessUTF16(data []byte, zeros int) textEncoding {
	ascii := func(b byte) bool {
		return b == '\t' || b == '\n' || b == '\r' || (b >= ' ' && b <= '~')
	}
	var le, be int
	for i := 1; i < len(data); i += 2 {
		if data[i] == 0 && ascii(data[i-1]) {
			le++
		}
		if data[i-1] == 0 && ascii(data[i]) {
			be++
		}
	}
	switch {
	case le >= 2 && le*2 > zeros:
		return utf16LE
	case be >= 2 && be*2 > zeros:
		return utf16BE
	}
	return ""
}

// Only non-ASCII characters distinguish these encodings. Preserve
// mostly valid text despite local damage (cf. ICU's UTF-8 recognizer).
func decodeUnmarked(data []byte) fileContent {
	if utf8.Valid(data) {
		return fileContent{Encoding: utf8Text, Text: string(data)}
	}
	if !likelyUTF8(data) {
		// Test GB18030, which also decodes GBK. A truncated character
		// alone should not change the encoding of an otherwise clean prefix.
		text, used, replaced := gb18030.decode(data, false)
		cleanPrefix := !replaced
		if used < len(data) {
			text, _, replaced = gb18030.decode(data, true)
		}
		if !replaced || likelyGB(text, cleanPrefix) {
			return fileContent{Encoding: gb18030, Text: text, HadReplacement: replaced}
		}
	}
	text, _, replaced := utf8Text.decode(data, true)
	return fileContent{Encoding: utf8Text, Text: text, HadReplacement: replaced}
}

func likelyUTF8(data []byte) bool {
	var valid, invalid int
	for len(data) > 0 {
		r, n := utf8.DecodeRune(data)
		if r == utf8.RuneError && n == 1 {
			if invalid == 0 && !utf8.FullRune(data) {
				return valid > 0
			}
			invalid++
		} else if n > 1 {
			valid++
		}
		data = data[n:]
	}
	return valid > 10*invalid
}

func likelyGB(text string, cleanPrefix bool) bool {
	var valid, invalid int
	for _, r := range text {
		switch {
		case r == utf8.RuneError:
			invalid++
		case r >= utf8.RuneSelf:
			valid++
		}
	}
	return valid > 0 && (cleanPrefix || valid > 10*invalid)
}
