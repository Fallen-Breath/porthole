package response

import (
	"mime"
	"net/http"
	"strconv"
	"strings"
)

func Encodings(header http.Header) (preferGzip, allowIdentity bool) {
	gzip, identity, wildcard := -1.0, -1.0, -1.0
	for _, line := range header.Values("Accept-Encoding") {
		for item := range strings.SplitSeq(line, ",") {
			coding, params, err := mime.ParseMediaType(item)
			if err != nil {
				continue
			}
			q := 1.0
			if value, ok := params["q"]; ok {
				q, err = strconv.ParseFloat(value, 64)
				if err != nil || q < 0 || q > 1 {
					continue
				}
			}
			switch coding {
			case "gzip":
				gzip = q
			case "identity":
				identity = q
			case "*":
				wildcard = q
			}
		}
	}
	if gzip < 0 {
		gzip = wildcard
	}
	// An omitted identity is acceptable unless explicitly excluded by "*;q=0".
	return gzip > 0 && gzip >= identity, identity > 0 || (identity < 0 && wildcard != 0)
}
