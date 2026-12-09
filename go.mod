module github.com/openweir/openwrt

go 1.26.0

require (
	aead.dev/minisign v0.3.0
	github.com/dlclark/regexp2 v1.12.0
	github.com/klauspost/compress v1.20.5
	golang.org/x/sys v0.51.0
	google.golang.org/protobuf v1.36.11
)

require (
	github.com/openweir/subconv v0.5.0
	go.yaml.in/yaml/v3 v3.0.5
	golang.org/x/crypto v0.60.0 // indirect
)

ignore ./build
