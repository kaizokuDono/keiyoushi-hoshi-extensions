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
| `all_mangacrazy` | cdn.mangadistrict.com |  |
| `all_mangadex` | api.mangadex.org |  |
| `ar_arabtaku` | arabtaku.com |  |
| `en_akazascans` | akazascans.org |  |
| `en_asterscans` | asterscans.com |  |
| `en_decadencescans` | reader.decadencescans.com |  |
| `en_flamecomics` | cdn.flamecomics.xyz |  |
| `en_hentaideck` | hentaideck.com |  |
| `en_hentaidesi` | hentaidesi.com |  |
| `en_hunlightcomics` | hunlightcomics.com |  |
| `en_kingofshojo` | i.ibb.co |  |
| `en_ksgroupscans` | ksgroupscans.com |  |
| `en_lovesjanescans` | lovesjane.site |  |
| `en_mangahere` | fmcdn.mangahere.com |  |
| `en_mangahubio` | imgx.mghcdn.com |  |
| `en_mangaowlio` | mangaowl.io |  |
| `en_mangaparktv` | mangapark.tv |  |
| `en_mangapill` | cdn.readdetectiveconan.com |  |
| `en_mangareadorg` | www.mangaread.org |  |
| `en_mangasushi` | mangasushi.org |  |
| `en_manhwaden` | i.ibb.co |  |
| `en_manhwahubto` | manhwahub.to |  |
| `en_manhwareads` | manhwareads.com |  |
| `en_manhwatop` | manhwatop.com | Outdated |
| `en_novatoon` | novatoon.com |  |
| `en_orchisasia` | www.orchisasia.org |  |
| `en_paritehaber` | www.paritehaber.com |  |
| `en_pornhwaz` | www.pornhwaz.com |  |
| `en_rackus` | rackusreads.com |  |
| `en_toonizy` | toonizy.com |  |
| `en_tritiniascans` | files.catbox.moe |  |
| `en_wearehunger` | kokomangas.com |  |
| `es_apollcomics` | apollcomics.es | Outdated |
| `es_cerberusseries` | i0.wp.com |  |
| `es_hadesnofansub` | lectorhades.latamtoon.com |  |
| `es_houseofotakus` | houseofotakusv2.xyz |  |
| `es_marmota` | marmota.me |  |
| `es_monopolyscan` | monopolymanhua.com |  |
| `es_rakuentranslations` | rakuentranslations.com |  |
| `es_undertranslations` | undertranslations.com |  |
| `es_yurionline` | yuri-online.com |  |
| `id_kanzenin` | cdn.uqni.net |  |
| `id_komikmu` | blogger.googleusercontent.com |  |
| `id_noromax` | blogger.googleusercontent.com |  |
| `id_sasangeyou` | cdn.sasangeyouku.com |  |
| `it_animeshinigami` | www.animeshinigami.com |  |
| `pt_euphoriascan` | euphoriascan.com |  |
| `pt_hentaiteca` | hentaiteca.online |  |
| `th_doujinza` | doujinza.com |  |
| `th_finmanga` | www.fin-manga.com |  |
| `th_manganeko` | manga-neko.com |  |
| `th_mangastep` | bbb.webtoon168.com |  |
| `th_one08read` | www.108read.com |  |
| `th_slowmanga` | img3.sing-manga.com | Outdated |
| `th_toomtammanga` | toomtam-manga.com |  |
| `th_toonhunter` | bbb.webtoon168.com |  |
| `th_upmanga` | www.up-manga.com |  |
| `tr_amangaplanet` | www.amangaplanet.com.tr |  |
| `tr_anikiga` | anikiga.com |  |
| `tr_diamondfansub` | diamondfansub.com |  |
| `tr_gaiatoon` | gaiatoon.com | Outdated |
| `tr_sereinscan` | blogger.googleusercontent.com |  |
| `tr_tarotscans` | cdn1.cdnformanga.xyz |  |
| `tr_tortugaceviri` | c.mng1.lol |  |
| `tr_turkcemangaoku` | trmangaoku.com |  |
| `tr_webtoonia` | webtoonia.fun | Not working |
| `vi_ruahapchanhday` | ruahapchanhday2.com |  |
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

The labelled ones pass every stage but `play`. The **Outdated** ones still read
normally except for some chapters whose own image host no longer serves them.
**Webtoonia** is **Not working** because most of its chapters are for site
members only. Each label carries a sentence saying so, which Hoshi shows.

Hoshi only lets an extension reach the hosts its manifest lists, so every
extension here was also run past a check that resolves its covers and pages and
compares where they came from against what it declared. Several of these sites
keep their pages on a separate CDN, and a few hand out a different subdomain
every time, which is why some manifests list a wildcard.

Most of these come from two shared templates, one per Keiyoushi theme:
`madara` and `mangathemesia`. The hand-written ones are `all_mangadex`,
`en_flamecomics`, `en_mangahere`, `en_mangahubio` and `en_mangapill`.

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
