# keiyoushi-hoshi-extensions

Manga extensions for [Hoshi](https://github.com/Abenezer-Fekadu/Hoshi), ported by
hand from [Keiyoushi's](https://github.com/keiyoushi/extensions) Kotlin sources.

Keiyoushi extensions are compiled Android APKs written in Kotlin, so nothing can
be converted automatically — each one has to be read and rewritten as a Hoshi
JavaScript source.

## Using in Hoshi

1. In Hoshi, go to **Extensions → Add repository**
2. Enter:
   ```text
   https://raw.githubusercontent.com/kaizokuDono/keiyoushi-hoshi-extensions/main/extensions/index.json
   ```
3. Install the extensions you want

## What is in here

| Extension | Site | Label |
| --- | --- | --- |
| `all_mangacrazy` | mangacrazy.net |  |
| `all_mangadex` | mangadex.org |  |
| `en_decadencescans` | reader.decadencescans.com |  |
| `en_flamecomics` | flamecomics.xyz |  |
| `en_ksgroupscans` | ksgroupscans.com |  |
| `en_mangahere` | www.mangahere.cc |  |
| `en_mangahubio` | mangahub.io |  |
| `en_mangaowlio` | mangaowl.io |  |
| `en_mangapill` | mangapill.com |  |
| `en_mangareadorg` | www.mangaread.org |  |
| `en_mangasushi` | mangasushi.org |  |
| `en_manhwaden` | www.manhwaden.com |  |
| `en_manhwahubto` | manhwahub.to |  |
| `en_manhwareads` | manhwareads.com |  |
| `en_manhwatop` | manhwatop.com | Outdated |
| `en_orchisasia` | www.orchisasia.org |  |
| `en_toonizy` | toonizy.com |  |
| `en_tritiniascans` | tritinia.org |  |
| `en_wearehunger` | kokomangas.com |  |
| `es_apollcomics` | apollcomics.es | Outdated |
| `es_hadesnofansub` | lectorhades.latamtoon.com |  |
| `es_houseofotakus` | houseofotakusv2.xyz |  |
| `es_marmota` | marmota.me |  |
| `es_monopolyscan` | monopolymanhua.com |  |
| `it_animeshinigami` | www.animeshinigami.com |  |
| `pt_euphoriascan` | euphoriascan.com |  |
| `th_doujinza` | doujinza.com |  |
| `tr_anikiga` | anikiga.com |  |
| `tr_diamondfansub` | diamondfansub.com |  |
| `tr_tarotscans` | www.tarotscans.com |  |
| `tr_webtoonia` | webtoonia.fun | Not working |
| `vi_truyentranhdammy` | truyentranhdammy.site |  |

## How each one was checked

Nothing goes in here on the strength of its code reading correctly. Every
extension is run against the live site and has to pass each of these:

| Stage | What has to happen |
| --- | --- |
| browse | both the popular and the latest listing return titles |
| search | a title the site just listed can be found again by name |
| filters | the filters are well formed, and a filtered search returns titles |
| details | a title gives its name and its chapters, first chapter first |
| content | the first, middle and last chapter each return a page list |
| play | the first image of each of those three really arrives, as an image |
| locate | a pasted address resolves to the id the details use |

The labelled ones pass every stage but `play`. The two **Outdated** still read
normally except for some chapters whose images their own host no longer serves.
**Webtoonia** is **Not working** because most of its chapters are for site
members only. Each label carries a sentence saying so, which Hoshi shows.

Most of these sit on Keiyoushi's `madara` theme and come from one shared
template: `all_mangadex`, `en_flamecomics`, `en_mangahere`, `en_mangahubio`
and `en_mangapill` are the hand-written ones.

## Labels

An extension can say how well it works, and Hoshi 0.19.1 and newer show that as
a label in the list, on the extension's page and next to the titles that use it:

```json
"status": "outdated",
"statusNote": "Some chapters, mostly the newest, fail to load their images."
```

`outdated` means the site changed and some things fail; `broken` means what
people install it for does not work; `obsolete` means it will not be fixed.
Leave both out when everything works. The label is read from this repository,
so changing it reaches everybody without an update — `version` only goes up when
the code does.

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
            ├── icon.png       # square, 128 px, under 30 kB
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
