/// <reference path="../../hoshi.d.ts" />

// MangaPill — ported from Keiyoushi's MangaPill.kt + Filters.kt.
//
// How the Kotlin source maps onto Hoshi:
//
//   getPopularMangaList(page)              -> browse({ listing: 'popular' })
//   getLatestMangaList(page)               -> browse({ listing: 'latest' })
//   getSearchMangaList(page, query, flt)   -> search({ query, page, filters })
//   getFilterList()                        -> filters()
//   getMangaUpdate(manga, …)               -> details()   (details + chapters
//                                             are one call in both APIs)
//   getPageList(chapter)                   -> pages()
//   setUrlWithoutDomain(href)              -> the entry id is the site path
//   SManga.Status.ONGOING                  -> status: 'ongoing'
//
// Two deliberate differences from the Kotlin:
//   * Kotlin hands the app its chapters newest first. Hoshi's Details.units is
//     documented as "First episode or chapter first", so the list is reversed.
//   * Kotlin decides hasNextPage from `selectFirst("a.btn.btn-sm")`, but that
//     button is also the "Previous"/"Report Missing Manga" button, so it is
//     still there on the last page. Looking for the "Next" link is correct.

const base = 'https://mangapill.com';
// The covers live on a CDN that wants to see where the request came from.
const fileHeaders = { Referer: base + '/' };

// ---------------------------------------------------------------------------
// Entries
// ---------------------------------------------------------------------------

/**
 * One card of a grid. Kotlin's latestUpdatesFromElement():
 *   thumbnailUrl = img[data-src]
 *   url          = a[href^='/manga/']
 *   title        = div.line-clamp-2
 * The cover is lazy-loaded, so the address is in data-src and `src` is empty.
 */
function entry(card) {
  var link = null;
  var links = card.select('a');
  for (var i = 0; i < links.length; i++) {
    var href = links[i].attr('href') || '';
    if (href.indexOf('/manga/') === 0) {
      link = links[i];
      break;
    }
  }
  if (!link) return null;

  // Ids are the site path, as Kotlin's setUrlWithoutDomain() stores it:
  // /manga/2/one-piece
  var path = link.attr('href');
  if (!path) return null;
  path = path.split(/[?#]/)[0].replace(/\/$/, '');

  var titleEl = card.selectOne('div.line-clamp-2');
  var title = titleEl ? titleEl.text : '';
  if (!title) return null;

  var img = card.selectOne('img');
  var cover = img ? img.attr('data-src') || img.absUrl('src') : null;

  var result = { id: path, type: 'manga', title: title };
  if (cover) result.cover = { url: cover, headers: fileHeaders };
  return result;
}

/** Turns a list of cards into entries, dropping cards that are not a manga. */
function entriesOf(cards) {
  var seen = {};
  var entries = [];
  for (var i = 0; i < cards.length; i++) {
    var e = entry(cards[i]);
    // The same title can be in a grid twice; show it once.
    if (e && !seen[e.id]) {
      seen[e.id] = true;
      entries.push(e);
    }
  }
  return entries;
}

/**
 * Whether the pager has a link to the page after this one. The button says
 * "Next" on every page but the last.
 */
function hasNext(doc) {
  var links = doc.select('a');
  for (var i = 0; i < links.length; i++) {
    if (links[i].text === 'Next') return true;
  }
  return false;
}

// ---------------------------------------------------------------------------
// Details
// ---------------------------------------------------------------------------

/**
 * The value beside a label on a details page. The page writes each fact as
 *   <div><label>Status</label><div>publishing</div></div>
 * so the block is found by the label it holds.
 */
function fact(doc, label) {
  var blocks = doc.select('div.grid > div');
  for (var i = 0; i < blocks.length; i++) {
    var labelEl = blocks[i].selectOne('label');
    if (labelEl && labelEl.text === label) {
      var value = blocks[i].selectOne('div');
      if (value) return value.text;
    }
  }
  return '';
}

/** Kotlin's parseStatus(): "publishing" is ongoing, "finished" is completed. */
function parseStatus(text) {
  var value = text.toLowerCase();
  if (value.indexOf('publishing') >= 0) return 'ongoing';
  if (value.indexOf('finished') >= 0) return 'completed';
  return 'unknown';
}

/** "Chapter 1203" -> 1203, "Chapter 1203.5" -> 1203.5. */
function chapterNumber(title) {
  var match = /chapter\s*([0-9]+(?:\.[0-9]+)?)/i.exec(title || '');
  return match ? parseFloat(match[1]) : undefined;
}

// ---------------------------------------------------------------------------
// Filters — Filters.kt turned into what Hoshi draws
// ---------------------------------------------------------------------------

// Kotlin's UriPartFilter: the label is shown, the value goes into the query.
// These are the options of the site's own <select name="type">. Kotlin still
// offers "manhwa", which the site dropped: it now matches nothing.
const types = [
  { value: '', label: 'All' },
  { value: 'manga', label: 'Manga' },
  { value: 'novel', label: 'Novel' },
  { value: 'one-shot', label: 'One-Shot' },
  { value: 'doujinshi', label: 'Doujinshi' },
  { value: 'manhua', label: 'Manhua' },
  { value: 'oel', label: 'Oel' },
];

const statuses = [
  { value: '', label: 'All' },
  { value: 'publishing', label: 'Publishing' },
  { value: 'finished', label: 'Finished' },
  { value: 'on hiatus', label: 'On Hiatus' },
  { value: 'discontinued', label: 'Discontinued' },
  { value: 'not yet published', label: 'Not yet Published' },
];

// Kotlin's getGenreList(): the id a genre is sent as is its own name.
const genres = [
  'Action', 'Adventure', 'Cars', 'Comedy', 'Dementia', 'Demons', 'Drama',
  'Ecchi', 'Fantasy', 'Game', 'Harem', 'Hentai', 'Historical', 'Horror',
  'Josei', 'Kids', 'Magic', 'Martial Arts', 'Mecha', 'Military', 'Music',
  'Mystery', 'Parody', 'Police', 'Psychological', 'Romance', 'Samurai',
  'School', 'Sci-Fi', 'Seinen', 'Shoujo', 'Shoujo Ai', 'Shounen',
  'Shounen Ai', 'Slice of Life', 'Space', 'Sports', 'Super Power',
  'Supernatural', 'Thriller', 'Vampire', 'Yaoi', 'Yuri',
];

// ---------------------------------------------------------------------------
// The source
// ---------------------------------------------------------------------------

registerSource({
  browse: async function ({ listing, page }) {
    // Both listings are a single page on this site: Kotlin returns
    // MangasPage(mangas, false) for each.
    if (page > 1) return { entries: [], hasNextPage: false };

    if (listing === 'popular') {
      // The home page's "Trending Mangas" section. Kotlin finds it with
      // `div:has(h4:contains(Trending)) > .grid`; it is the only grid on the
      // page whose classes include "my-3".
      var home = (await http.get(base + '/')).document();
      return {
        entries: entriesOf(home.select('div.my-3.grid > div')),
        hasNextPage: false,
      };
    }

    // Latest: /chapters, which has one grid of recently released chapters.
    var latest = (await http.get(base + '/chapters')).document();
    return {
      entries: entriesOf(latest.select('div.grid > div')),
      hasNextPage: false,
    };
  },

  filters: function () {
    return [
      { key: 'status', title: 'Status', kind: 'one', options: statuses },
      { key: 'type', title: 'Type', kind: 'one', options: types },
      { key: 'genre', title: 'Genres', kind: 'many', options: genres },
    ];
  },

  search: async function ({ query, page, filters }) {
    // Hoshi gives every chosen filter as a list, so a "one" filter arrives as
    // a list of one. The site takes `genre` once per genre.
    var chosen = filters || {};
    var search = { q: query || '', page: String(page) };

    var status = (chosen.status || [])[0];
    if (status) search.status = status;
    var type = (chosen.type || [])[0];
    if (type) search.type = type;

    var url = base + '/search';
    var genreList = chosen.genre || [];
    if (genreList.length) {
      // `query` cannot hold the same name twice, so repeated genres are put
      // into the address by hand.
      var parts = [];
      for (var i = 0; i < genreList.length; i++) {
        parts.push('genre=' + encodeURIComponent(genreList[i]));
      }
      url += '?' + parts.join('&');
    }

    var doc = (await http.get(url, { query: search })).document();
    return {
      entries: entriesOf(doc.select('div.my-3.grid > div')),
      hasNextPage: hasNext(doc),
    };
  },

  details: async function ({ id }) {
    var response = await http.get(base + id);
    var doc = response.document();

    var titleEl = doc.selectOne('h1');
    var cover = doc.selectOne('meta[property="og:image"]');
    var coverUrl = cover ? cover.attr('content') : null;
    if (!coverUrl) {
      // Kotlin reads the lazy-loaded cover image instead.
      var img = doc.selectOne('div.container > div:first-child > div:first-child > img');
      if (img) coverUrl = img.attr('data-src') || img.absUrl('src');
    }

    // Kotlin: document.select("a[href*=genre]").
    var genreNames = [];
    var genreLinks = doc.select('a[href*=genre]');
    for (var g = 0; g < genreLinks.length; g++) {
      var name = genreLinks[g].text;
      if (name && genreNames.indexOf(name) < 0) genreNames.push(name);
    }

    var descEl = doc.selectOne('p.text--secondary');

    // Kotlin: document.select("#chapters > div > a"), newest first.
    let units = [];
    var chapters = doc.select('#chapters > div > a');
    for (var c = 0; c < chapters.length; c++) {
      var href = chapters[c].attr('href');
      if (!href) continue;
      var label = chapters[c].text;
      var unit = { id: resolveUrl(base, href), title: label || 'Chapter' };
      var number = chapterNumber(label);
      if (number !== undefined) unit.number = number;
      units.push(unit);
    }
    // Newest first on the page, so reversing is the base order. Some titles
    // list a second scanlation group's chapters after the first, which breaks
    // that order, so the numbered ones are sorted and the rest keep their place.
    units.reverse();
    const numbered = units.filter(function (u) { return typeof u.number === 'number'; });
    const unnumbered = units.filter(function (u) { return typeof u.number !== 'number'; });
    numbered.sort(function (a, b) { return a.number - b.number; });
    units = numbered.concat(unnumbered);

    return {
      id: id,
      type: 'manga',
      title: titleEl ? titleEl.text : id,
      cover: coverUrl ? { url: coverUrl, headers: fileHeaders } : undefined,
      description: descEl ? descEl.text : undefined,
      // Kotlin sets author and artist to "": the site does not say.
      genres: genreNames.length ? genreNames : undefined,
      status: parseStatus(fact(doc, 'Status')),
      webUrl: base + id,
      units: units,
    };
  },

  pages: async function ({ id }) {
    // Kotlin: document.select("picture img") and its data-src.
    var doc = (await http.get(id)).document();
    var images = doc.select('picture img');
    var files = [];
    for (var i = 0; i < images.length; i++) {
      var url = images[i].attr('data-src') || images[i].absUrl('src');
      if (url) files.push({ url: url, headers: fileHeaders });
    }
    if (!files.length) throw new Error('Could not find the pages of this chapter.');
    return files;
  },

  locate: function ({ url }) {
    var match = /mangapill\.com(\/manga\/[^?#]+)/.exec(url || '');
    if (!match) return null;
    return { id: match[1].replace(/\/$/, ''), type: 'manga' };
  },
});
