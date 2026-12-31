# keiyoushi-hoshi-extensions

Manga extensions for [Hoshi](https://github.com/Abenezer-Fekadu/Hoshi), ported by
hand from [Keiyoushi's](https://github.com/keiyoushi/extensions) Kotlin sources.

Keiyoushi extensions are compiled Android APKs written in Kotlin, so nothing can
be converted automatically — each one has to be read and rewritten as a Hoshi
JavaScript source. Everything in this repository was checked against the live
site: browse, search, details and chapter pages all return real data, and the
first image of a chapter was fetched to confirm it loads.

## Using in Hoshi

1. In Hoshi, go to **Extensions → Add repository**
2. Enter:
   ```text
   https://raw.githubusercontent.com/kaizokuDono/keiyoushi-hoshi-extensions/main/extensions/index.json
   ```
3. Install the extensions you want

## What is in here

| Extension | Site | Ported from |
| --- | --- | --- |
| `all_mangadex` | mangadex.org | `src/all/mangadex/MangaDex.kt` |
| `en_flamecomics` | flamecomics.xyz | `src/en/flamecomics/FlameComics.kt`, `Dto.kt` |
| `en_mangahere` | mangahere.cc | `src/en/mangahere/Mangahere.kt`, `Filters.kt` |
| `en_mangahubio` | mangahub.io | `lib-multisrc/mangahub` + `src/en/mangahubio` |
| `en_mangapill` | mangapill.com | `src/en/mangapill/MangaPill.kt`, `Filters.kt` |
| `en_mangareadorg` | mangaread.org | `lib-multisrc/madara` + `src/en/mangareadorg` |

Each `main.js` opens with a comment mapping the Kotlin methods onto Hoshi's, and
marks the places where the port deliberately differs — for example Kotlin hands
its chapters over newest first, while Hoshi's `Details.units` is documented
"First episode or chapter first", so the ports reverse them.

Two limits worth knowing:

- **MangaHub** reads its catalogue from a GraphQL API that needs an
  `mhub_access` key, which the site only hands out as a cookie on a chapter
  page. If it ever turns its page-list encryption (`enc:v1`, AES-GCM) back on,
  `pages()` says so rather than failing obscurely — Hoshi's sandbox has no
  crypto.
- **MangaDex** lists many licensed titles whose chapters are external links with
  no pages hosted on MangaDex. Those come back with an empty chapter list,
  which is correct: there is nothing there to read.

## Repository structure

```text
.
├── README.md
├── tools/
│   ├── convert_keiyoushi.py   # generates metadata stubs for the whole index
│   └── validate_index.py      # schema, parity and SHA-256 validator
└── extensions/
    ├── hoshi.d.ts             # Hoshi JS runtime type definitions
    ├── repository.json        # repository display name
    ├── index.json             # the index Hoshi reads
    ├── schema/
    │   └── manifest.schema.json
    ├── built/
    │   └── <id>.js            # the script index.json points at
    └── sources/
        └── <id>/
            ├── manifest.json
            └── main.js
```

`built/<id>.js` has to be byte-identical to `sources/<id>/main.js`, and
`index.json` records its SHA-256 — `tools/validate_index.py` checks both.

## Validating

```bash
python3 tools/validate_index.py
```

`tools/convert_keiyoushi.py` is kept for reference only. It generates a stub for
every extension in the Keiyoushi index — running it would add back around 1,800
entries that throw "not implemented" as soon as the app calls them.
