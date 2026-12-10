"""Extract a version section from CHANGELOG.md to use as GitHub Release body."""
import pathlib
import re
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent


def extract_section(changelog_text, tag):
    ver = tag.lstrip("vV").strip()
    pattern = re.compile(rf"^## \[{re.escape(ver)}\][^\r\n]*\r?\n(.*?)(?=^## \[|\Z)", re.M | re.S)
    m = pattern.search(changelog_text)
    if not m:
        raise ValueError(f"Version [{ver}] not found in CHANGELOG.md")
    return m.group(1).strip()


def build_notes(tag, sha256_path=None):
    text = (ROOT / "CHANGELOG.md").read_text("utf-8")
    body = extract_section(text, tag)
    footer = [
        "### Download and verify",
        "Download `FolderWeb.exe` from the Assets section below and run it. No Python installation is required.",
    ]
    if sha256_path and pathlib.Path(sha256_path).is_file():
        digest = pathlib.Path(sha256_path).read_text("ascii").strip()
        footer += ["", "```text", digest, "```"]
    footer += [
        "",
        "Verify in PowerShell:",
        "```powershell",
        "Get-FileHash .\\FolderWeb.exe -Algorithm SHA256",
        "```",
    ]
    return body + "\n\n" + "\n".join(footer) + "\n"


def main():
    if len(sys.argv) < 2:
        print("Usage: python scripts/release_notes.py <tag> [output_path] [sha256_path]", file=sys.stderr)
        sys.exit(2)
    tag = sys.argv[1]
    out_path = pathlib.Path(sys.argv[2]) if len(sys.argv) >= 3 else ROOT / "build" / "release_notes.md"
    sha_path = sys.argv[3] if len(sys.argv) >= 4 else ROOT / "dist" / "SHA256SUMS.txt"
    notes = build_notes(tag, sha_path)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(notes, "utf-8")
    print(f"Wrote release notes for {tag} to {out_path}")


if __name__ == "__main__":
    main()
