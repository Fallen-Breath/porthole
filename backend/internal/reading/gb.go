package reading

import (
	"context"
	"io"
)

const autoScanLimit = 16 << 20

func gbLead(b byte) bool {
	return b >= 0x81 && b <= 0xfe
}

// A byte that can't start a character or occur inside a four-byte sequence
// is always followed by a boundary.
func (e textEncoding) gbRestart(data []byte) int {
	for i := len(data) - 1; i >= 0; i-- {
		b := data[i]
		if gbLead(b) {
			continue
		}
		// x/text accepts 30..3f as the second byte, but only after a
		// lead. Two consecutive ASCII digits always end on a boundary.
		if e == gb18030 && b >= 0x30 && b < 0x40 && (i == 0 || gbLead(data[i-1])) {
			continue
		}
		return i + 1
	}
	return 0
}

func (e textEncoding) gbBoundary(ctx context.Context, src io.ReaderAt, offset int64, data []byte, cut int, allowLongScan bool) (int, error) {
	anchor := offset + int64(e.gbRestart(data[:cut]))
	target := offset + int64(cut)
	if anchor == target {
		return 0, nil
	}

	// A valid decoding of a short suffix need not agree with the file.
	// Count the prefix already in data towards the automatic scan limit.
	floor := int64(0)
	if !allowLongScan {
		floor = max(0, target-autoScanLimit)
	}
	const blockSize = 32 << 10
	var block []byte
	if anchor == offset && offset > 0 {
		block = make([]byte, blockSize+1)
	}
	next := data[0]
	for anchor == offset && offset > 0 {
		if err := ctx.Err(); err != nil {
			return 0, err
		}
		if offset == floor {
			return 0, errScanLimitExceeded
		}
		n := min(blockSize, offset-floor)
		offset -= n
		if _, err := src.ReadAt(block[:n], offset); err != nil {
			return 0, err
		}
		// The two bytes that establish a boundary can straddle blocks.
		block[n] = next
		next = block[0]
		anchor = offset + int64(e.gbRestart(block[:n+1]))
	}

	if e == gbk {
		// All bytes up to the cut are both lead and trail bytes. An
		// unpaired lead consumes the next byte only if it is a valid trail.
		b := data[cut]
		if (target-anchor)%2 != 0 && b >= 0x40 && b != 0x7f && b != 0xff {
			return 1, nil
		}
		return 0, nil
	}

	// GB18030 also has four-byte sequences. Let the same decoder determine
	// how far to advance, including its recovery from unmapped sequences.
	// With three bytes of lookahead it must consume through the cut.
	decoder := e.gbDecoder()
	dst := make([]byte, 3*min(blockSize, target+3-anchor))
	for anchor < target {
		if err := ctx.Err(); err != nil {
			return 0, err
		}
		n := min(blockSize, target+3-anchor)
		var part []byte
		if anchor >= target-int64(cut) {
			i := int64(cut) + anchor - target
			part = data[i : i+n]
		} else {
			part = block[:n]
			if _, err := src.ReadAt(part, anchor); err != nil {
				return 0, err
			}
		}
		_, used, _ := decoder.Transform(dst, part, false)
		anchor += int64(used)
	}
	return int(anchor - target), nil
}
