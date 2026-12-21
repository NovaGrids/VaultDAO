#!/usr/bin/env bash
# Fails when a contract test file exists without a `mod` declaration in
# src/lib.rs. Undeclared files are never compiled, so their coverage is
# silently lost. Quarantined modules live in src/quarantine/ instead.
#
# Also fails when an uncommented `mod test*;` declaration in src/lib.rs is not
# immediately preceded by a `#[cfg(test)]` attribute (comments and blank lines
# may intervene). Without the guard, test modules are compiled into non-test
# builds, bloating the WASM and risking `no_std` release breakage.
#
# Usage: scripts/check_test_modules.sh   (run from contracts/vault)
set -euo pipefail

cd "$(dirname "$0")/.."

missing=()
count=0
for file in src/test*.rs; do
  count=$((count + 1))
  name="$(basename "$file" .rs)"
  # Only uncommented declarations count, e.g. `mod test_foo;` or `pub mod test_foo;`.
  if ! grep -Eq "^[[:space:]]*(pub[[:space:]]+)?mod[[:space:]]+${name}[[:space:]]*;" src/lib.rs; then
    missing+=("$file")
  fi
done

if ((${#missing[@]} > 0)); then
  echo "Test files without a mod declaration in src/lib.rs:" >&2
  printf '  %s\n' "${missing[@]}" >&2
  echo "Declare them under #[cfg(test)], or move them to src/quarantine/ and" >&2
  echo "list them in docs/reference/TESTING.md." >&2
  exit 1
fi

# Check that every uncommented `mod test*;` declaration is guarded by
# `#[cfg(test)]`, allowing intervening comments and blank lines.
# Accept #[cfg(test)] and #[cfg(all(test, ...))]; both compile only under test.
cfg_test_re='^#\[cfg\((all\()?test[,)]'
unguarded=()
while IFS=: read -r lineno _rest; do
  [[ -z "${lineno}" ]] && continue
  guarded=0
  i=$((lineno - 1))
  while ((i >= 1)); do
    line="$(sed -n "${i}p" src/lib.rs)"
    # Strip leading/trailing whitespace for inspection.
    trimmed="${line#"${line%%[![:space:]]*}"}"
    trimmed="${trimmed%"${trimmed##*[![:space:]]}"}"
    if [[ -z "${trimmed}" || "${trimmed}" == //* ]]; then
      i=$((i - 1))
      continue
    fi
    if [[ "${trimmed}" =~ ${cfg_test_re} ]]; then
      guarded=1
    fi
    break
  done
  if ((guarded == 0)); then
    unguarded+=("${lineno}")
  fi
done < <(grep -En "^[[:space:]]*(pub[[:space:]]+)?mod[[:space:]]+test[A-Za-z0-9_]*[[:space:]]*;" src/lib.rs || true)

if ((${#unguarded[@]} > 0)); then
  echo "Test module declarations in src/lib.rs missing a #[cfg(test)] attribute:" >&2
  printf '  src/lib.rs:%s\n' "${unguarded[@]}" >&2
  echo "Add #[cfg(test)] before each of these declarations." >&2
  exit 1
fi

echo "All ${count} src/test*.rs files are declared in src/lib.rs."
