/// <reference path="../../hoshi.d.ts" />

// Flame Comics — ported from Keiyoushi's FlameComics.kt + Dto.kt.
//
// The site is a Next.js app, so every page it draws also exists as JSON under
//   /_next/data/<buildId>/<page>.json
// The build id changes on every deploy, so it is read from the home page and
// kept until a request comes back 404 — Kotlin does the same in
// buildIdOutdatedInterceptor().
//
// How the Kotlin source maps onto Hoshi:
//
//   getPopularMangaList()  -> browse({ listing: 'popular' })  browse.json,
//                             sorted by popularityRank
//   getLatestMangaList()   -> browse({ listing: 'latest' })   latest.json
//   getSearchMangaList()   -> search()   browse.json, filtered on the client
//   getMangaUpdate()       -> details()  series/<id>.json
//   getPageList()          -> pages()    series/<id>/<token>.json
//   getMangaByUrl()        -> locate()
//   SeriesDto.toSManga()   -> entry()
//   ChapterDto.toSChapter()-> unit, with dateUpload becoming publishedAt

const base = 'https://flamecomics.xyz';
const cdn = 'https://cdn.flamecomics.xyz/uploads/images/series';

// ---------------------------------------------------------------------------
// The JSON routes
// ---------------------------------------------------------------------------

let buildId = null;

async function readBuildId() {
  const response = await http.get(base + '/');
  const match = /"buildId":"([^"]+)"/.exec(response.text);
  if (!match) throw new Error('Could not find the Flame Comics build id.');
  buildId = match[1];
  return buildId;
}

/** One of the site's JSON routes, retried once if the build id went stale. */
async function data(path, query) {
  const id = buildId || (await readBuildId());
  const url = base + '/_next/data/' + id + '/' + path;
  let response = await http.get(url, { query: query, allowErrors: true });
  if (response.status === 404) {
    // The site was deployed again since the id was read.
    const fresh = await readBuildId();
    response = await http.get(base + '/_next/data/' + fresh + '/' + path, { query: query });
  }
  if (!response.ok) throw new Error('Flame Comics answered ' + response.status + '.');
  return response.json();
}

// ---------------------------------------------------------------------------
// Entries
// ---------------------------------------------------------------------------

/**
 * The cover of a series. Kotlin adds last_edit as a bare query parameter so a
 * replaced cover is not served from a cache.
 */
function coverOf(series) {
  if (!series.cover) return undefined;
  const bust = series.last_edit ? '?' + series.last_edit : '';
  return cdn + '/' + series.series_id + '/' + series.cover + bust;
}

/** SeriesDto.toSManga(): series without an id are drafts and are left out. */
function entry(series) {
  if (!series || series.series_id === null || series.series_id === undefined) return null;
  if (!series.title) return null;
  return {
    id: String(series.series_id),
    type: 'manga',
    title: series.title,
    cover: coverOf(series),
  };
}

function entriesOf(list) {
  const entries = [];
  for (const series of list || []) {
    const e = entry(series);
    if (e) entries.push(e);
  }
  return entries;
}

/** Kotlin's normalizeTitle(): lowercase, then drop everything but letters,
 *  digits and spaces, so "[Oshi No Ko]" can be found by typing "oshi no ko". */
function normalizeTitle(text) {
  return String(text || '').toLowerCase().replace(/[^a-z0-9 ]/g, '');
}

// ---------------------------------------------------------------------------
// Details
// ---------------------------------------------------------------------------

/**
 * SeriesDto.toSMangaDetails(). Hoshi has no "dropped" status, so the site's
 * "Dropped", "Cancelled" and "Coming Soon" all become "unknown".
 */
function statusOf(raw) {
  switch (String(raw || '').toLowerCase()) {
    case 'ongoing':
      return 'ongoing';
    case 'completed':
      return 'completed';
    case 'hiatus':
      return 'hiatus';
    default:
      return 'unknown';
  }
}

/**
 * The site stores the description as HTML. Kotlin runs it through
 * Jsoup.parseBodyFragment(it).wholeText(); parseHtml() is Hoshi's equivalent.
 */
function plainText(html) {
  if (!html) return undefined;
  const text = parseHtml(String(html)).text;
  return text || undefined;
}

/**
 * ChapterDto.toSChapter(). The JSON writes the number as a string such as
 * "319.00", so it is parsed before being printed again: Kotlin reads it into a
 * Double and strips a trailing ".0", which gives "Chapter 319", not
 * "Chapter 319.00".
 */
function unitOf(chapter) {
  const number = parseFloat(chapter.chapter);
  let title = 'Chapter ' + (isNaN(number) ? chapter.chapter : number);
  if (chapter.title) title += ' - ' + chapter.title;
  const unit = {
    id: chapter.series_id + '/' + chapter.token,
    title: title,
  };
  if (!isNaN(number)) unit.number = number;
  // release_date is in seconds; Kotlin's dateUpload is in milliseconds.
  if (chapter.release_date) unit.publishedAt = chapter.release_date * 1000;
  return unit;
}

// ---------------------------------------------------------------------------
// The source
// ---------------------------------------------------------------------------

registerSource({
  browse: async function ({ listing, page }) {
    // Both listings come back whole: Kotlin returns MangasPage(series, false).
    if (page > 1) return { entries: [], hasNextPage: false };

    if (listing === 'popular') {
      const body = await data('browse.json');
      const series = ((body.pageProps || {}).series || []).slice();
      // Kotlin: sortedBy { it.popularityRank ?: Int.MAX_VALUE }
      series.sort(function (a, b) {
        const left = a.popularityRank === null || a.popularityRank === undefined
          ? Infinity : a.popularityRank;
        const right = b.popularityRank === null || b.popularityRank === undefined
          ? Infinity : b.popularityRank;
        return left - right;
      });
      return { entries: entriesOf(series), hasNextPage: false };
    }

    const body = await data('latest.json');
    return {
      entries: entriesOf((body.pageProps || {}).allSeries),
      hasNextPage: false,
    };
  },

  /**
   * Kotlin has no filter list for this site, but it does not need one: the whole
   * catalogue arrives in browse.json, and every row carries its type and
   * status. Both are offered here and applied the same way the title match is.
   */
  filters: async function () {
    const body = await data('browse.json');
    const series = (body.pageProps || {}).series || [];
    const types = [];
    const statuses = [];
    for (const row of series) {
      if (row.type && types.indexOf(row.type) < 0) types.push(row.type);
      if (row.status && statuses.indexOf(row.status) < 0) statuses.push(row.status);
    }
    types.sort();
    statuses.sort();
    return [
      { key: 'type', title: 'Type', kind: 'many', options: types },
      { key: 'status', title: 'Status', kind: 'many', options: statuses },
    ];
  },

  search: async function ({ query, page, filters }) {
    // The site has no search endpoint; Kotlin downloads the whole catalogue
    // and matches titles itself, so there is only ever one page.
    if (page > 1) return { entries: [], hasNextPage: false };
    const chosen = filters || {};
    const wantedTypes = chosen.type || [];
    const wantedStatuses = chosen.status || [];
    const wanted = normalizeTitle(query);

    const body = await data('browse.json');
    const series = ((body.pageProps || {}).series || []).filter(function (s) {
      if (normalizeTitle(s.title).indexOf(wanted) < 0) return false;
      if (wantedTypes.length && wantedTypes.indexOf(s.type) < 0) return false;
      if (wantedStatuses.length && wantedStatuses.indexOf(s.status) < 0) return false;
      return true;
    });
    return { entries: entriesOf(series), hasNextPage: false };
  },

  details: async function ({ id }) {
    const body = await data('series/' + id + '.json', { id: id });
    const props = body.pageProps || {};
    const series = props.series || {};

    // Kotlin: (listOf(type) + tags.orEmpty()).distinct()
    const genres = [];
    for (const tag of [series.type].concat(series.tags || [])) {
      const name = String(tag || '').trim();
      if (name && genres.indexOf(name) < 0) genres.push(name);
    }

    // The site lists its chapters newest first; Hoshi wants the first one first.
    const units = (props.chapters || []).map(unitOf).reverse();

    return {
      id: id,
      type: 'manga',
      title: series.title || id,
      cover: coverOf(series),
      description: plainText(series.description),
      author: (series.author || []).join(', ') || undefined,
      genres: genres.length ? genres : undefined,
      status: statusOf(series.status),
      webUrl: base + '/series/' + id,
      units: units,
    };
  },

  pages: async function ({ id }) {
    // The unit id is "<seriesId>/<token>", as unitOf() built it.
    const [seriesId, token] = String(id || '').split('/');
    if (!seriesId || !token) throw new Error('Not a Flame Comics chapter: ' + id);

    const body = await data('series/' + seriesId + '/' + token + '.json', {
      id: seriesId,
      token: token,
    });
    const chapter = (body.pageProps || {}).chapter || {};
    const images = chapter.images || {};

    // images is an object keyed by position: { "0": {…}, "1": {…} }. Sorting
    // by that key keeps the pages in the right order whatever the key order.
    const keys = Object.keys(images).sort(function (a, b) {
      return Number(a) - Number(b);
    });

    const bust = chapter.release_date ? '?' + chapter.release_date : '';
    const files = [];
    for (const key of keys) {
      const image = images[key];
      if (image && image.name) {
        files.push({ url: cdn + '/' + seriesId + '/' + token + '/' + image.name + bust });
      }
    }
    if (!files.length) throw new Error('Could not find the pages of this chapter.');
    return files;
  },

  locate: function ({ url }) {
    // Kotlin's getMangaByUrl(): the host has to match and the path has to
    // start with /series/<number>.
    const match = /^https?:\/\/(?:www\.)?flamecomics\.xyz\/series\/(\d+)/.exec(url || '');
    return match ? { id: match[1], type: 'manga' } : null;
  },
});
