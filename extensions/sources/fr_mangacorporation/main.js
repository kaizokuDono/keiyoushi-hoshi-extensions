/// <reference path="../../hoshi.d.ts" />

// Manga-Corporation — a "PizzaReader" site.
//
// Ported from Keiyoushi's lib-multisrc/pizzareader together with
// src/fr/mangacorporation.
//
// The pleasantest of these themes to port: everything is a small JSON API and
// nothing has to be scraped.
//
//   /api/comics          every title the site has, in one answer
//   /api/search/<words>  the same shape, narrowed
//   /api/comics/<slug>   one title, with all of its chapters
//   /api/<chapter url>   that chapter, with its pages as plain addresses
//
// How the Kotlin source maps onto Hoshi:
//
//   getPopularMangaList()  -> browse({ listing: 'popular' })  /api/comics
//   getLatestMangaList()   -> browse({ listing: 'latest' })   the same list,
//                             ordered by when each last published
//   getSearchMangaList()   -> search()   /api/search/<words>
//   getMangaUpdate()       -> details()
//   getPageList()          -> pages()
//   getMangaByUrl()        -> locate()

const site = {
  "base": "https://manga-corporation.com",
  "apiPath": "/api",
  "hostPattern": "manga\\-corporation\\.com"
};

const base = site.base;
const api = base + (site.apiPath || '/api');
const jsonHeaders = { Accept: 'application/json', Referer: base + '/' };
const fileHeaders = { Referer: base + '/' };

// ---------------------------------------------------------------------------
// Entries
// ---------------------------------------------------------------------------

/** Kotlin's popularMangaFromObject(). The id is the path the API answers on. */
function entry(comic) {
  if (!comic || !comic.url || !comic.title) return null;
  return {
    id: comic.url,
    type: 'manga',
    title: comic.title,
    cover: comic.thumbnail ? { url: comic.thumbnail, headers: fileHeaders } : undefined,
  };
}

function entriesOf(comics) {
  const entries = [];
  for (const comic of comics || []) {
    const e = entry(comic);
    if (e) entries.push(e);
  }
  return entries;
}

/**
 * For comparing what somebody typed with a title. Punctuation is dropped from
 * both, so "100 fragola" still finds "100% Fragola".
 */
function plain(text) {
  return String(text || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

async function allComics() {
  const response = await http.get(api + '/comics', { headers: jsonHeaders });
  return response.json().comics || [];
}

// ---------------------------------------------------------------------------
// Details
// ---------------------------------------------------------------------------

/**
 * Kotlin's toStatus(): these sites write their status in their own language,
 * and it is matched on the first few letters.
 */
function statusOf(text) {
  const start = String(text || '').slice(0, 7);
  switch (start) {
    case 'In cors':
    case 'On goin':
      return 'ongoing';
    case 'Complet':
    case 'Conclus':
    case 'Conclud':
    case 'Terminé':
      return 'completed';
    default:
      return 'unknown';
  }
}

/** Kotlin's chapterFromObject(): the number is "<chapter>.<subchapter>". */
function unitOf(chapter) {
  if (!chapter || !chapter.url) return null;
  const unit = {
    id: chapter.url,
    title: chapter.full_title || chapter.title || 'Chapter',
  };
  if (chapter.chapter !== null && chapter.chapter !== undefined) {
    const main = Number(chapter.chapter);
    const sub = Number(chapter.subchapter || 0);
    if (!isNaN(main)) unit.number = parseFloat(main + '.' + (isNaN(sub) ? 0 : sub));
  }
  if (chapter.volume !== null && chapter.volume !== undefined) {
    const volume = parseInt(chapter.volume, 10);
    if (!isNaN(volume)) unit.volume = volume;
  }
  if (chapter.published_on) unit.publishedAt = String(chapter.published_on).slice(0, 10);
  return unit;
}

// ---------------------------------------------------------------------------
// The source
// ---------------------------------------------------------------------------

registerSource({
  browse: async function ({ listing, page }) {
    // The whole catalogue comes in one answer, so there is only ever one page.
    if (page > 1) return { entries: [], hasNextPage: false };
    const comics = await allComics();

    if (listing === 'latest') {
      // Kotlin keeps the ones that have published something and puts the most
      // recent first.
      const recent = comics
        .filter(function (comic) { return comic.last_chapter; })
        .slice()
        .sort(function (a, b) {
          const left = String((a.last_chapter || {}).published_on || '');
          const right = String((b.last_chapter || {}).published_on || '');
          return left < right ? 1 : left > right ? -1 : 0;
        });
      return { entries: entriesOf(recent), hasNextPage: false };
    }
    return { entries: entriesOf(comics), hasNextPage: false };
  },

  /**
   * The API has no filter of its own, but every title carries its genres and
   * status, so both are offered and applied to the one list it returns.
   */
  filters: async function () {
    const comics = await allComics();
    const genres = [];
    const statuses = [];
    const seenGenre = {};
    const seenStatus = {};
    for (const comic of comics) {
      for (const genre of comic.genres || []) {
        const name = genre && genre.name;
        if (name && !seenGenre[name]) {
          seenGenre[name] = true;
          genres.push(name);
        }
      }
      if (comic.status && !seenStatus[comic.status]) {
        seenStatus[comic.status] = true;
        statuses.push(comic.status);
      }
    }
    genres.sort();
    statuses.sort();

    const filters = [];
    if (genres.length) {
      filters.push({ key: 'genre', title: 'Genres', kind: 'many', options: genres });
    }
    if (statuses.length) {
      filters.push({ key: 'status', title: 'Status', kind: 'many', options: statuses });
    }
    return filters;
  },

  search: async function ({ query, page, filters }) {
    if (page > 1) return { entries: [], hasNextPage: false };
    const chosen = filters || {};
    const text = (query || '').trim();
    const wantedGenres = chosen.genre || [];
    const wantedStatuses = chosen.status || [];

    let comics = null;
    if (text && !wantedGenres.length && !wantedStatuses.length) {
      // The API searches by itself when there is nothing else to apply. It
      // matches whole words only, so a search it finds nothing for is tried
      // again against the catalogue rather than reported as no results.
      const response = await http.get(api + '/search/' + encodeURIComponent(text), {
        headers: jsonHeaders,
        allowErrors: true,
      });
      if (response.ok) {
        try {
          const found = response.json().comics || [];
          if (found.length) comics = found;
        } catch (e) {
          comics = null;
        }
      }
    }
    if (comics === null) {
      comics = await allComics();
      const wanted = plain(text);
      comics = comics.filter(function (comic) {
        if (wanted && plain(comic.title).indexOf(wanted) < 0) {
          // The other names a title goes by count as a match too.
          if (plain(comic.alt_titles).indexOf(wanted) < 0) return false;
        }
        if (wantedStatuses.length && wantedStatuses.indexOf(comic.status) < 0) return false;
        if (wantedGenres.length) {
          const names = (comic.genres || []).map(function (g) { return g && g.name; });
          for (const genre of wantedGenres) {
            if (names.indexOf(genre) < 0) return false;
          }
        }
        return true;
      });
    }
    return { entries: entriesOf(comics), hasNextPage: false };
  },

  details: async function ({ id }) {
    const response = await http.get(api + id, { headers: jsonHeaders });
    const comic = response.json().comic;
    if (!comic) throw new Error('This title is not on the site any more.');

    const genres = [];
    for (const genre of comic.genres || []) {
      const name = genre && genre.name;
      if (name && genres.indexOf(name) < 0) genres.push(name);
    }

    const people = [comic.author, comic.artist].filter(Boolean);

    // The API lists them newest first.
    const units = [];
    for (const chapter of comic.chapters || []) {
      const unit = unitOf(chapter);
      if (unit) units.push(unit);
    }
    units.reverse();
    const numbered = units.filter(function (u) { return typeof u.number === 'number'; });
    const rest = units.filter(function (u) { return typeof u.number !== 'number'; });
    numbered.sort(function (a, b) { return a.number - b.number; });

    return {
      id: id,
      type: 'manga',
      title: comic.title,
      cover: comic.thumbnail ? { url: comic.thumbnail, headers: fileHeaders } : undefined,
      description: comic.description || undefined,
      author: people.length ? people.join(', ') : undefined,
      genres: genres.length ? genres : undefined,
      status: statusOf(comic.status),
      webUrl: base + id,
      units: numbered.concat(rest),
    };
  },

  pages: async function ({ id }) {
    const response = await http.get(api + id, { headers: jsonHeaders });
    const chapter = response.json().chapter;
    const pages = (chapter && chapter.pages) || [];
    const files = [];
    for (const page of pages) {
      if (typeof page === 'string' && page) {
        files.push({ url: page, headers: fileHeaders });
      } else if (page && page.url) {
        files.push({ url: page.url, headers: fileHeaders });
      }
    }
    if (!files.length) throw new Error('Could not find the pages of this chapter.');
    return files;
  },

  locate: function ({ url }) {
    // The reader's address and the API's share their path: /comics/<slug>
    const match = new RegExp(
      '^https?://[^/]*' + site.hostPattern + '(/comics/[^/?#]+)',
    ).exec(url || '');
    return match ? { id: match[1], type: 'manga' } : null;
  },
});
