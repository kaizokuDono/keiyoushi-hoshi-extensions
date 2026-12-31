#!/usr/bin/env python3
"""Convert Keiyoushi's gzipped protobuf index.pb into a Hoshi extension repo.

Zero third-party dependencies: decodes the protobuf wire format directly with
Python's standard library.

NOTE: Keiyoushi extensions are compiled Android APKs (Kotlin/JVM). Their
scraping logic does NOT live in index.pb, so generated entries are valid Hoshi
metadata stubs that load cleanly and report an informative error when invoked,
unless an actual Hoshi JS implementation is supplied via --impl <id>=<path>.
"""

from __future__ import annotations

import argparse
import gzip
import hashlib
import json
import re
import shutil
import urllib.request
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

DEFAULT_INDEX_PB_URL = "https://github.com/keiyoushi/extensions/raw/repo/index.pb"
DEFAULT_REPO_NAME = "Keiyoushi (Hoshi format)"

LANG_CODE_RE = re.compile(r"^[a-z]{2,3}(-[a-z0-9]+)?$")
ID_RE = re.compile(r"^[a-z][a-z0-9_]*$")

# Verified against Keiyoushi's index.json companion file.
CONTENT_WARNING_SAFE = 1
CONTENT_WARNING_MIXED = 2
CONTENT_WARNING_NSFW = 3

# Extra CDN/API hosts required by implemented Hoshi extensions.
EXTRA_HOSTS_BY_ID = {
    "en_mangahere": [
        "mangahere.cc",
        "*.mangahere.cc",
        "www.mangahere.co",
        "*.mangahere.co",
        "zjcdn.mangahere.org",
        "fmcdn.mangahere.com",
        "static.mangahere.cc",
    ],
    "all_mangadex": [
        "mangadex.org",
        "api.mangadex.org",
        "uploads.mangadex.org",
        "*.mangadex.network",
    ],
}

# Self-hosted apps that can never work in Hoshi (need a local server URL).
UNSUPPORTED_IDS = {
    "all_bookorbit",
    "all_foolslidecustomizable",
    "all_jellyfin",
    "all_komga",
    "all_lanraragi",
    "all_mango",
    "all_networkshare",
    "all_seanime",
    "all_stashapp",
    "en_bakkinselfhosted",
}


def _read_varint(buf: bytes, pos: int) -> tuple[int, int]:
    val = 0
    shift = 0
    while True:
        b = buf[pos]
        pos += 1
        val |= (b & 0x7F) << shift
        if not (b & 0x80):
            return val, pos
        shift += 7


def _parse_proto(buf: bytes) -> list[tuple[int, int, int | bytes]]:
    pos = 0
    end = len(buf)
    fields: list[tuple[int, int, int | bytes]] = []
    while pos < end:
        tag, pos = _read_varint(buf, pos)
        field_num = tag >> 3
        wire_type = tag & 7
        if wire_type == 0:
            val, pos = _read_varint(buf, pos)
            fields.append((field_num, wire_type, val))
        elif wire_type == 2:
            length, pos = _read_varint(buf, pos)
            val = buf[pos : pos + length]
            pos += length
            fields.append((field_num, wire_type, val))
        else:
            raise ValueError(f"Unsupported protobuf wire type {wire_type} at offset {pos}")
    return fields


def decode_keiyoushi_pb(raw_gz: bytes) -> dict[str, Any]:
    """Decode Keiyoushi's gzipped protobuf index.pb into a plain dict."""
    raw = gzip.decompress(raw_gz)
    top_fields = _parse_proto(raw)
    repo_name = ""
    extensions: list[dict[str, Any]] = []

    for fn, wt, val in top_fields:
        if fn == 1 and wt == 2:
            repo_name = val.decode("utf-8")  # type: ignore[union-attr]
        elif fn == 101 and wt == 2:
            for e_fn, e_wt, e_val in _parse_proto(val):  # type: ignore[arg-type]
                if e_wt != 2:
                    continue
                ext = _decode_extension_msg(e_val)  # type: ignore[arg-type]
                extensions.append(ext)

    return {"name": repo_name, "extensions": extensions}


def _decode_extension_msg(buf: bytes) -> dict[str, Any]:
    ext: dict[str, Any] = {
        "name": "",
        "packageName": "",
        "apkUrl": "",
        "iconUrl": "",
        "jarUrl": "",
        "extensionLib": "",
        "versionCode": 0,
        "versionName": "",
        "contentWarning": 0,
        "sources": [],
    }
    for fn, wt, val in _parse_proto(buf):
        if fn == 1 and wt == 2:
            ext["name"] = val.decode("utf-8")  # type: ignore[union-attr]
        elif fn == 2 and wt == 2:
            ext["packageName"] = val.decode("utf-8")  # type: ignore[union-attr]
        elif fn == 3 and wt == 2:
            for r_fn, r_wt, r_val in _parse_proto(val):  # type: ignore[arg-type]
                if r_wt != 2:
                    continue
                text = r_val.decode("utf-8")  # type: ignore[union-attr]
                if r_fn == 1:
                    ext["apkUrl"] = text
                elif r_fn == 2:
                    ext["iconUrl"] = text
                elif r_fn == 501:
                    ext["jarUrl"] = text
        elif fn == 4 and wt == 2:
            ext["extensionLib"] = val.decode("utf-8")  # type: ignore[union-attr]
        elif fn == 5 and wt == 0:
            ext["versionCode"] = int(val)
        elif fn == 6 and wt == 2:
            ext["versionName"] = val.decode("utf-8")  # type: ignore[union-attr]
        elif fn == 7 and wt == 0:
            ext["contentWarning"] = int(val)
        elif fn == 8 and wt == 2:
            ext["sources"].append(_decode_source_msg(val))  # type: ignore[arg-type]
    return ext


def _decode_source_msg(buf: bytes) -> dict[str, Any]:
    src: dict[str, Any] = {
        "id": 0,
        "name": "",
        "language": "",
        "homeUrl": "",
        "mirrorUrls": [],
    }
    for fn, wt, val in _parse_proto(buf):
        if fn == 1 and wt == 0:
            src["id"] = int(val)
        elif fn == 2 and wt == 2:
            src["name"] = val.decode("utf-8")  # type: ignore[union-attr]
        elif fn == 3 and wt == 2:
            src["language"] = val.decode("utf-8")  # type: ignore[union-attr]
        elif fn == 4 and wt == 2:
            src["homeUrl"] = val.decode("utf-8")  # type: ignore[union-attr]
        elif fn == 5 and wt == 2:
            src["mirrorUrls"].append(val.decode("utf-8"))  # type: ignore[union-attr]
    return src


def make_hoshi_id(package_name: str, used: set[str]) -> str:
    """Derive a schema-valid, collision-free Hoshi id from a Tachiyomi packageName."""
    parts = package_name.split(".")
    raw = "_".join(parts[4:]) if len(parts) >= 6 else parts[-1]
    slug = re.sub(r"[^a-z0-9]+", "_", raw.lower()).strip("_")
    if not slug or not slug[0].isalpha():
        slug = f"ext_{slug}" if slug else "ext"
    candidate = slug
    counter = 2
    while candidate in used:
        candidate = f"{slug}_{counter}"
        counter += 1
    if not ID_RE.match(candidate):
        raise ValueError(f"Generated invalid Hoshi id {candidate!r} from {package_name!r}")
    used.add(candidate)
    return candidate


def normalize_languages(pkg_lang: str, source_langs: list[str]) -> tuple[str, list[str] | None]:
    """Normalize Keiyoushi language tags into Hoshi's `language` and optional `languages`."""
    raw_langs = [l.lower() for l in source_langs if l]
    unique_valid: list[str] = []
    seen: set[str] = set()
    for lang in raw_langs:
        if lang == "other":
            continue
        if LANG_CODE_RE.match(lang) and lang not in seen:
            seen.add(lang)
            unique_valid.append(lang)

    pkg_l = pkg_lang.lower()
    if pkg_l == "other":
        pkg_l = "all"

    if pkg_l == "all" or len(unique_valid) > 1:
        language = "all"
        languages = unique_valid if len(unique_valid) > 1 else (unique_valid or None)
        return language, languages

    if unique_valid:
        return unique_valid[0], None
    return (pkg_l if LANG_CODE_RE.match(pkg_l) else "all"), None


def extract_hosts(sources: list[dict[str, Any]], extra: list[str] | None = None) -> list[str]:
    hosts: list[str] = []
    seen: set[str] = set()

    def add(host: str) -> None:
        h = host.strip().lower()
        if h and h not in seen:
            seen.add(h)
            hosts.append(h)

    for src in sources:
        for url in [src.get("homeUrl", "")] + list(src.get("mirrorUrls", [])):
            if not url:
                continue
            parsed = urlparse(url)
            if parsed.hostname:
                add(parsed.hostname)

    for h in extra or []:
        add(h)

    return hosts


def pick_icon_char(name: str) -> str:
    for ch in name.strip():
        if ch.isalnum():
            return ch.upper() if ch.isascii() else ch
    return "M"


def render_stub_js(ext: dict[str, Any], hoshi_id: str) -> str:
    msg = (
        f"{ext['name']} ({ext['packageName']}) was imported as a metadata stub "
        f"from Keiyoushi index.pb. Keiyoushi extensions are Android APKs; "
        f"implement Hoshi scraping logic in extensions/sources/{hoshi_id}/main.js."
    )
    msg_literal = json.dumps(msg, ensure_ascii=False)
    return (
        '/// <reference path="../../hoshi.d.ts" />\n'
        "\n"
        f"// Metadata stub generated from Keiyoushi index.pb for {ext['packageName']}.\n"
        "// Original APKs are written in Kotlin/JVM and cannot run directly in Hoshi.\n"
        f"const _stubMessage = {msg_literal};\n"
        "\n"
        "function _notImplemented() {\n"
        "  throw new Error(_stubMessage);\n"
        "}\n"
        "\n"
        "registerSource({\n"
        "  browse: async function () { _notImplemented(); },\n"
        "  search: async function () { _notImplemented(); },\n"
        "  details: async function () { _notImplemented(); },\n"
        "  pages: async function () { _notImplemented(); },\n"
        "});\n"
    )


def build_manifest(
    ext: dict[str, Any],
    hoshi_id: str,
    *,
    is_implemented: bool = False,
    extra_hosts: list[str] | None = None,
) -> dict[str, Any]:
    parts = ext["packageName"].split(".")
    pkg_lang = parts[4] if len(parts) >= 6 else "all"
    source_langs = [s["language"] for s in ext["sources"] if s.get("language")]
    language, languages = normalize_languages(pkg_lang, source_langs)
    hosts = extract_hosts(ext["sources"], extra=extra_hosts)

    primary_url = next((s["homeUrl"] for s in ext["sources"] if s.get("homeUrl")), "")
    if is_implemented:
        desc = (
            f"Manga from {ext['name']} ({primary_url}). "
            f"Converted from Keiyoushi {ext['packageName']} v{ext['versionName']} "
            f"with a working Hoshi JS implementation."
        )
        author = "Abenezer Fekadu"
    else:
        url_part = f" ({primary_url})" if primary_url else ""
        desc = (
            f"Metadata stub converted from Keiyoushi {ext['packageName']} "
            f"v{ext['versionName']}{url_part}. Original APK is Kotlin; "
            f"JS scraper not yet implemented."
        )
        author = "Abenezer Fekadu"

    manifest: dict[str, Any] = {
        "id": hoshi_id,
        "name": ext["name"],
        "version": max(1, int(ext["versionCode"])),
        "apiVersion": 1,
        "language": language,
    }
    if languages:
        manifest["languages"] = languages
    manifest["types"] = ["manga"]
    manifest["description"] = desc
    manifest["author"] = author
    manifest["icon"] = pick_icon_char(ext["name"])
    manifest["hosts"] = hosts
    manifest["minRequestIntervalMs"] = 500
    if ext["contentWarning"] == CONTENT_WARNING_NSFW:
        manifest["adult"] = True
    return manifest


def parse_impl_arg(items: list[str]) -> dict[str, Path]:
    mapping: dict[str, Path] = {}
    for item in items:
        if "=" not in item:
            raise ValueError(f"Expected <id>=<path> for --impl, got {item!r}")
        ext_id, path_str = item.split("=", 1)
        path = Path(path_str)
        if not path.is_file():
            raise FileNotFoundError(f"Implementation file not found: {path}")
        mapping[ext_id.strip()] = path
    return mapping


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--input",
        type=Path,
        help="Path to local Keiyoushi index.pb (downloads from GitHub if omitted).",
    )
    parser.add_argument(
        "--url",
        default=DEFAULT_INDEX_PB_URL,
        help="URL to download index.pb from when --input is omitted.",
    )
    parser.add_argument(
        "--out",
        type=Path,
        default=Path(__file__).resolve().parent.parent,
        help="Output repository root (default: parent of tools/).",
    )
    parser.add_argument(
        "--repo-name",
        default=DEFAULT_REPO_NAME,
        help="Display name stored in repository.json and index.json.",
    )
    parser.add_argument(
        "--impl",
        action="append",
        default=[],
        help="Optional working Hoshi JS file to embed: <hoshi_id>=<path/to/main.js>.",
    )
    parser.add_argument(
        "--clean",
        action="store_true",
        help="Remove existing extensions/built and extensions/sources before generating.",
    )
    args = parser.parse_args()

    impl_map = parse_impl_arg(args.impl)

    if args.input:
        raw_gz = args.input.read_bytes()
    else:
        with urllib.request.urlopen(args.url, timeout=30) as resp:
            raw_gz = resp.read()

    decoded = decode_keiyoushi_pb(raw_gz)
    exts = decoded["extensions"]

    ext_dir = args.out / "extensions"
    built_dir = ext_dir / "built"
    sources_dir = ext_dir / "sources"

    if args.clean:
        if built_dir.exists():
            shutil.rmtree(built_dir)
        if sources_dir.exists():
            shutil.rmtree(sources_dir)

    built_dir.mkdir(parents=True, exist_ok=True)
    sources_dir.mkdir(parents=True, exist_ok=True)

    used_ids: set[str] = set()
    index_entries: list[dict[str, Any]] = []
    implemented_ids: list[str] = []

    for ext in exts:
        hoshi_id = make_hoshi_id(ext["packageName"], used_ids)
        if hoshi_id in UNSUPPORTED_IDS:
            continue
        impl_path = impl_map.get(hoshi_id)
        is_impl = impl_path is not None

        extra_hosts = EXTRA_HOSTS_BY_ID.get(hoshi_id) if is_impl else None
        manifest = build_manifest(
            ext,
            hoshi_id,
            is_implemented=is_impl,
            extra_hosts=extra_hosts,
        )

        # Write sources/<id>/manifest.json with $schema, matching hoshi-extensions.
        src_folder = sources_dir / hoshi_id
        src_folder.mkdir(parents=True, exist_ok=True)
        src_manifest = {"$schema": "../../schema/manifest.schema.json", **manifest}
        (src_folder / "manifest.json").write_text(
            json.dumps(src_manifest, indent=2, ensure_ascii=False) + "\n",
            encoding="utf-8",
        )

        # Write sources/<id>/main.js and built/<id>.js identically.
        if is_impl and impl_path is not None:
            js_bytes = impl_path.read_bytes()
            implemented_ids.append(hoshi_id)
        else:
            js_bytes = render_stub_js(ext, hoshi_id).encode("utf-8")

        (src_folder / "main.js").write_bytes(js_bytes)
        (built_dir / f"{hoshi_id}.js").write_bytes(js_bytes)

        sha256 = hashlib.sha256(js_bytes).hexdigest()
        index_entries.append(
            {
                "manifest": manifest,
                "script": f"built/{hoshi_id}.js",
                "sha256": sha256,
            }
        )

    # Sort deterministically by id.
    index_entries.sort(key=lambda item: item["manifest"]["id"])

    repo_json = {"name": args.repo_name}
    (ext_dir / "repository.json").write_text(
        json.dumps(repo_json, indent=2, ensure_ascii=False) + "\n",
        encoding="utf-8",
    )

    index_json = {"name": args.repo_name, "extensions": index_entries}
    (ext_dir / "index.json").write_text(
        json.dumps(index_json, indent=2, ensure_ascii=False) + "\n",
        encoding="utf-8",
    )

    print(
        f"Generated {len(index_entries)} extensions in {ext_dir} "
        f"({len(implemented_ids)} implemented: {implemented_ids or 'none'}, "
        f"{len(index_entries) - len(implemented_ids)} metadata stubs)."
    )


if __name__ == "__main__":
    main()
