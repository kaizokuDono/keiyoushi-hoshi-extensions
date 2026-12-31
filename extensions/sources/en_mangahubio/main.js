/// <reference path="../../hoshi.d.ts" />

// MangaHub — ported from Keiyoushi's lib-multisrc/mangahub theme
// (MangaHub.kt, Queries.kt, Dto.kt, Filters.kt) plus MangaHubIo.kt, which only
// sets `mangaSource = "m01"`.
//
// The site does NOT serve its catalogue as HTML worth scraping: everything goes
// through a GraphQL endpoint at /graphql, and every call needs an
// `x-mhub-access` key. The key is not in any page's HTML — the site hands it
// out as a `mhub_access` cookie when a chapter page is opened with
// `?reloadKey=1`, which is exactly what Kotlin's refreshApiKey() does.
//
// How the Kotlin source maps onto Hoshi:
//
//   getPopularMangaList()  -> browse({ listing: 'popular' })  search(mod: POPULAR)
//   getLatestMangaList()   -> browse({ listing: 'latest' })   search(mod: LATEST)
//   getSearchMangaList()   -> search()                        search(q: …)
//   fetchFilterData()      -> filters()                       genres query
//   getMangaUpdate()       -> details()                       manga query
//   getPageList()          -> pages()                         chapter query
//   getMangaByUrl()        -> locate()
//   refreshApiKey()        -> refreshKey()
//
// Not ported: decryptPages(). When the site turns its page list encryption back
// on it answers "enc:v1:…", which is AES-GCM. Hoshi's sandbox has no crypto, so
// pages() says so plainly instead of failing in a confusing way.

const base = 'https://mangahub.io';
const mangaSource = 'm01'; // MangaHubIo.kt
const thumbCdn = 'https://thumb.mghcdn.com';
const imageCdn = 'https://imgx.mghcdn.com';
const perPage = 30; // the API's fixed page size

// ---------------------------------------------------------------------------
// The access key
// ---------------------------------------------------------------------------

let apiKey = null;

/**
 * Asks the site for a fresh `mhub_access`. Kotlin opens a random chapter of
 * Martial Peak, because any chapter page will set the cookie, and tries twice:
 * once with ?reloadKey=1, then without.
 */
async function refreshKey(refreshUrl) {
  const url =
    refreshUrl ||
    base + '/chapter/martial-peak/chapter-' + (1000 + Math.floor(Math.random() * 2000));
  // Kotlin sends Referer: $baseUrl/manga/<slug of the chapter url>.
  const slug = url.split('/chapter/')[1] ? url.split('/chapter/')[1].split('/')[0] : 'martial-peak';
  const previous = apiKey;

  for (const suffix of ['?reloadKey=1', '']) {
    const response = await http.get(url + suffix, {
      headers: { Referer: base + '/manga/' + slug },
      allowErrors: true,
    });
    // A flat header map joins several Set-Cookie lines, so the value is read
    // without running past a comma.
    const cookies = response.headers['set-cookie'] || response.headers['Set-Cookie'] || '';
    const match = /mhub_access=([^;,\s]+)/.exec(cookies);
    if (match && match[1] && match[1] !== previous) {
      apiKey = match[1];
      return apiKey;
    }
  }
  if (apiKey) return apiKey;
  throw new Error('MangaHub did not hand out an access key.');
}

/** Whether a GraphQL error is one that a new key would fix. */
function isKeyProblem(message) {
  return /rate\s*limit|api\s*key|encryption/i.test(message || '');
}

/** Runs one GraphQL query, fetching a new key if the old one is refused. */
async function graphql(query, refreshUrl) {
  if (!apiKey) await refreshKey(refreshUrl);

  async function attempt() {
    const response = await http.post(base + '/graphql', {
      json: { query: query },
      headers: {
        'x-mhub-access': apiKey,
        Accept: 'application/json',
        Origin: base,
        Referer: base + '/',
      },
      allowErrors: true,
    });
    if (!response.ok) return { failure: 'MangaHub answered ' + response.status + '.' };
    let body;
    try {
      body = response.json();
    } catch (e) {
      return { failure: 'MangaHub did not answer with JSON.' };
    }
    if (body.errors && body.errors.length) {
      return { failure: body.errors[0].message || 'GraphQL error' };
    }
    return { data: body.data };
  }

  let result = await attempt();
  if (result.data) return result.data;

  // Kotlin: refresh the key, retry, and if that still fails give up.
  if (isKeyProblem(result.failure) || /answered 40[0-9]/.test(result.failure)) {
    await refreshKey(refreshUrl);
    result = await attempt();
    if (result.data) return result.data;
  }
  throw new Error(result.failure);
}

// ---------------------------------------------------------------------------
// Queries — Queries.kt
// ---------------------------------------------------------------------------

/** Puts a user's words into a GraphQL string literal safely. */
function literal(text) {
  return JSON.stringify(String(text || '')).slice(1, -1);
}

function searchQuery(query, genre, order, hideNsfw, hideYaoi, page) {
  return (
    '{ search(x: ' + mangaSource + ', q: "' + literal(query) + '", genre: "' + genre +
    '", mod: ' + order + ', hideNSFW: ' + !!hideNsfw + ', hideYaoi: ' + !!hideYaoi +
    ', offset: ' + (page - 1) * perPage + ') { rows { title, slug, image } } }'
  );
}

function mangaQuery(slug) {
  return (
    '{ manga(x: ' + mangaSource + ', slug: "' + literal(slug) + '") { title, slug, status, ' +
    'image, author, artist, genres, description, alternativeTitle, ' +
    'chapters { number, title, date } } }'
  );
}

function pagesQuery(slug, number) {
  return (
    '{ chapter(x: ' + mangaSource + ', slug: "' + literal(slug) + '", number: ' + number +
    ') { pages, mangaID, number } }'
  );
}

const genresQuery = '{ genres { title, slug, group } }';

// ---------------------------------------------------------------------------
// Entries
// ---------------------------------------------------------------------------

function entry(row) {
  return {
    id: '/manga/' + row.slug,
    type: 'manga',
    title: row.title,
    cover: row.image ? thumbCdn + '/' + row.image : undefined,
  };
}

/** Kotlin's getMangaList(): one page is 30 rows, so a full page means more. */
async function mangaList(page, order, query, genre, hideNsfw, hideYaoi) {
  const data = await graphql(
    searchQuery(query || '', genre || 'all', order, hideNsfw, hideYaoi, page),
  );
  const rows = ((data.search || {}).rows) || [];
  return { entries: rows.map(entry), hasNextPage: rows.length === perPage };
}

// ---------------------------------------------------------------------------
// Details
// ---------------------------------------------------------------------------

/**
 * ChapterDto name: the site's own chapter title often already contains the
 * number, in which case Kotlin shows it as it is.
 */
function chapterName(title, number) {
  const clean = String(title || '').trim().replace(/\s+/g, ' ');
  if (clean.indexOf(number) >= 0) return clean;
  if (clean) return 'Chapter ' + number + ' - ' + clean;
  return 'Chapter ' + number;
}

// ---------------------------------------------------------------------------
// The source
// ---------------------------------------------------------------------------

registerSource({
  browse: function ({ listing, page }) {
    return mangaList(page, listing === 'popular' ? 'POPULAR' : 'LATEST', '', 'all', false, false);
  },

  filters: async function () {
    // Kotlin's fetchFilterData(): the genre list comes from the API, sorted by
    // title. If it cannot be fetched, the other filters are still useful.
    let genres = [];
    try {
      const data = await graphql(genresQuery);
      genres = (data.genres || []).slice().sort(function (a, b) {
        return a.title < b.title ? -1 : a.title > b.title ? 1 : 0;
      });
    } catch (e) {
      log('MangaHub genres could not be fetched: ' + e.message);
    }

    const filters = [];
    if (genres.length) {
      filters.push({
        key: 'genre',
        title: 'Genre',
        kind: 'one',
        options: [{ value: 'all', label: 'All' }].concat(
          genres.map(function (g) {
            return { value: g.slug, label: g.title };
          }),
        ),
      });
    }
    filters.push({
      key: 'order',
      title: 'Order',
      kind: 'one',
      options: [
        { value: 'POPULAR', label: 'Popular' },
        { value: 'LATEST', label: 'Updates' },
        { value: 'ALPHABET', label: 'A-Z' },
        { value: 'NEW', label: 'New' },
        { value: 'COMPLETED', label: 'Completed' },
      ],
    });
    filters.push({ key: 'hideNsfw', title: 'Hide NSFW', kind: 'toggle' });
    filters.push({ key: 'hideYaoi', title: 'Hide Yaoi', kind: 'toggle' });
    return filters;
  },

  search: function ({ query, page, filters }) {
    const chosen = filters || {};
    // A toggle that is on arrives as ['true'].
    const order = (chosen.order || [])[0] || 'POPULAR';
    const genre = (chosen.genre || [])[0] || 'all';
    const hideNsfw = (chosen.hideNsfw || [])[0] === 'true';
    const hideYaoi = (chosen.hideYaoi || [])[0] === 'true';
    return mangaList(page, order, query, genre, hideNsfw, hideYaoi);
  },

  details: async function ({ id }) {
    const slug = String(id).replace(/^\/manga\//, '');
    const data = await graphql(mangaQuery(slug), base + '/manga/' + slug);
    const manga = data.manga;
    if (!manga) throw new Error('MangaHub knows no manga called ' + slug + '.');

    // genres arrive as one comma-separated string.
    const genres = String(manga.genres || '')
      .split(',')
      .map(function (g) {
        return g.trim();
      })
      .filter(Boolean);

    // The API lists chapters oldest first. Kotlin reverses them because
    // Tachiyomi wants newest first; Hoshi wants oldest first, so they are
    // left as they come.
    const units = (manga.chapters || []).map(function (chapter) {
      // 12.0 is written as "12", 12.5 stays "12.5" — as Kotlin's
      // removeSuffix(".0") does.
      const number = Number(chapter.number);
      const label = String(number);
      return {
        id: '/' + slug + '/chapter-' + label,
        title: chapterName(chapter.title, label),
        number: isNaN(number) ? undefined : number,
        // "date" is a plain ISO day, which Hoshi reads as it is.
        publishedAt: chapter.date || undefined,
        webUrl: base + '/chapter/' + slug + '/chapter-' + label,
      };
    });

    return {
      id: '/manga/' + slug,
      type: 'manga',
      title: manga.title || slug,
      cover: manga.image ? thumbCdn + '/' + manga.image : undefined,
      description: manga.description || undefined,
      // Kotlin keeps author and artist apart; Hoshi has one field.
      author: manga.author || manga.artist || undefined,
      genres: genres.length ? genres : undefined,
      status:
        manga.status === 'ongoing' ? 'ongoing'
        : manga.status === 'completed' ? 'completed'
        : 'unknown',
      webUrl: base + '/manga/' + slug,
      units: units,
    };
  },

  pages: async function ({ id }) {
    // The unit id is "/<slug>/chapter-<number>", as Kotlin stores it.
    const parts = String(id).split('/').filter(Boolean);
    const slug = parts[0];
    const number = parseFloat(String(parts[1] || '').replace(/^chapter-/, ''));
    if (!slug || isNaN(number)) throw new Error('Not a MangaHub chapter: ' + id);

    const data = await graphql(pagesQuery(slug, number), base + '/chapter' + id);
    const chapter = data.chapter;
    if (!chapter) throw new Error('MangaHub gave no pages for this chapter.');

    if (String(chapter.pages).startsWith('enc:v1')) {
      throw new Error(
        'MangaHub has encrypted this chapter (AES-GCM), which Hoshi cannot ' +
        'decode. Read it in a browser instead.',
      );
    }

    const pages = JSON.parse(chapter.pages);

    // Three shapes, all of which Kotlin handles:
    //   { p: "slug/1/", i: ["1.jpg", …] }  a prefix and the file names
    //   [ "…", … ]                         plain paths
    //   { "0": "…", … }                    paths keyed by position
    let paths;
    if (Array.isArray(pages)) {
      paths = pages;
    } else if (pages && pages.i) {
      const prefix = pages.p || '';
      paths = pages.i.map(function (name) {
        return prefix + name;
      });
    } else {
      paths = Object.keys(pages)
        .sort(function (a, b) {
          return Number(a) - Number(b);
        })
        .map(function (key) {
          return pages[key];
        });
    }

    return paths.map(function (path) {
      const url = /^https?:\/\//.test(path)
        ? path
        : imageCdn + '/' + String(path).replace(/^\//, '');
      return { url: url };
    });
  },

  locate: function ({ url }) {
    // Kotlin: the host has to match, and /manga/<slug> or /chapter/<slug>
    // both point at the same title.
    const match = /^https?:\/\/(?:www\.)?mangahub\.io\/(?:manga|chapter)\/([^/?#]+)/.exec(url || '');
    return match ? { id: '/manga/' + match[1], type: 'manga' } : null;
  },
});
