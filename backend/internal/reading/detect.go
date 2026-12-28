package reading

import (
	"bytes"
	"strings"
	"unicode/utf8"

	"github.com/Fallen-Breath/porthole/backend/internal/files"
)

func byteOrderMark(data []byte) textEncoding {
	for _, enc := range []textEncoding{utf8Text, utf16LE, utf16BE} {
		if enc.bomSize(data) != 0 {
			return enc
		}
	}
	return ""
}

type binaryFileError struct {
	file unsupportedFile
}

func (e *binaryFileError) Error() string { return "binary file" }

// Only a new automatic opening needs a sample. An explicit choice
// still needs the file signature even when reading from the middle.
func fileEncoding(file *files.RegularFile, enc textEncoding, base *segmentRef) (textEncoding, textEncoding, error) {
	if enc == "" && base != nil {
		enc = base.Encoding
	}
	n := 3
	if enc == "" {
		n = segmentSize
	}
	head := make([]byte, min(file.Size(), int64(n)))
	if _, err := file.ReadAt(head, 0); err != nil {
		return "", "", err
	}
	bom := byteOrderMark(head)
	if enc == "" {
		enc = guessEncoding(head, bom, int64(len(head)) == file.Size())
		if enc == "" {
			return "", "", &binaryFileError{unsupportedFile{"binary", file.Size(), file.ModifiedMillis()}}
		}
	}
	return enc, bom, nil
}

func guessEncoding(data []byte, bom textEncoding, final bool) textEncoding {
	if bom != "" {
		return bom
	}
	if zeros := bytes.Count(data, []byte{0}); zeros > 0 {
		return guessUTF16(data, zeros)
	}
	return guessUnmarked(data, final)
}

func decodeFile(data []byte, enc textEncoding) fileContent {
	bom := byteOrderMark(data)
	if enc == "" {
		enc = guessEncoding(data, bom, true)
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
func guessUnmarked(data []byte, final bool) textEncoding {
	prefix := data
	if !final {
		prefix = completeUTF8Prefix(data)
	}
	if utf8.Valid(prefix) || likelyUTF8(prefix) {
		return utf8Text
	}
	// GB18030 also covers GBK. Only a real EOF can be a damaged tail.
	text, used, replaced := gb18030.decode(data, false)
	cleanPrefix := !replaced
	if final && used < len(data) {
		text, _, replaced = gb18030.decode(data, true)
	}
	if !replaced || likelyGB(text, cleanPrefix) {
		return gb18030
	}
	return utf8Text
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
