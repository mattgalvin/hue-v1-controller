package env

import (
	"os"
	"path/filepath"
	"testing"
)

func TestLoad(t *testing.T) {
	for _, k := range []string{"ENVT_A", "ENVT_B"} {
		t.Setenv(k, "") // registers cleanup
		os.Unsetenv(k)
	}
	t.Setenv("ENVT_C", "from-environment")

	path := filepath.Join(t.TempDir(), ".env")
	os.WriteFile(path, []byte("# comment\n\nENVT_A = one\nENVT_B=\"two=2\"\nENVT_C=from-file\n"), 0o600)
	if err := Load(path); err != nil {
		t.Fatal(err)
	}
	for k, want := range map[string]string{"ENVT_A": "one", "ENVT_B": "two=2", "ENVT_C": "from-environment"} {
		if got := os.Getenv(k); got != want {
			t.Errorf("%s = %q, want %q", k, got, want)
		}
	}
}

func TestLoadMissingAndInvalid(t *testing.T) {
	dir := t.TempDir()
	if err := Load(filepath.Join(dir, "none")); err != nil {
		t.Errorf("missing file: %v", err)
	}
	bad := filepath.Join(dir, "bad")
	os.WriteFile(bad, []byte("nonsense\n"), 0o600)
	if Load(bad) == nil {
		t.Error("invalid line: expected an error")
	}
}
