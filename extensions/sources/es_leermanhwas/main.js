/// <reference path="../../hoshi.d.ts" />

// LeerManhwas — a "Yiimanga" site.
//
// Ported from Keiyoushi's lib-multisrc/yiimanga together with
// src/es/leermanhwas, which says what this site calls its titles ("manga",
// "manhwa", "comic", "webtoon", "read"), which catalogue route it sorts by
// views, and what it names the search parameter.
//
// The page number is a path segment rather than a parameter: /page/2/
//
// How the Kotlin source maps onto Hoshi:
//
//   getPopularMangaList()  -> browse({ listing: 'popular' })  ?order=views on
//                             the catalogue route, or the latest list for a
//                             site that has no such route
//   getLatestMangaList()   -> browse({ listing: 'latest' })
//   getSearchMangaList()   -> search()   /search/?<param>=…, or a genre route
//   fetchFilterData()      -> filters()  the genres the site's own menu lists
//   getMangaUpdate()       -> details()
//   getPageList()          -> pages()
//   getMangaByUrl()        -> locate()

const site = {
  "base": "https://leermanhwas.com",
  "mangaPath": "manhwa",
  "hostPattern": "leermanhwas\\.com",
  "genrePath": "genero",
  "genres": [
    {
      "value": "accion",
      "label": "Acción"
    },
    {
      "value": "adulto",
      "label": "Adulto"
    },
    {
      "value": "aventura",
      "label": "Aventura"
    },
    {
      "value": "ciencia-ficcion",
      "label": "Ciencia ficción"
    },
    {
      "value": "comedia",
      "label": "Comedia"
    },
    {
      "value": "drama",
      "label": "Drama"
    },
    {
      "value": "ecchi",
      "label": "Ecchi"
    },
    {
      "value": "familia",
      "label": "Familia"
    },
    {
      "value": "fantasia",
      "label": "Fantasía"
    },
    {
      "value": "harem",
      "label": "Harem"
    },
    {
      "value": "isekai",
      "label": "Isekai"
    },
    {
      "value": "josei",
      "label": "Josei"
    },
    {
      "value": "maduro",
      "label": "Maduro"
    },
    {
      "value": "magia",
      "label": "Magia"
    },
    {
      "value": "recuentos-de-la-vida",
      "label": "Recuentos de la vida"
    },
    {
      "value": "reencarnacion",
      "label": "Reencarnación"
    },
    {
      "value": "romance",
      "label": "Romance"
    },
    {
      "value": "seinen",
      "label": "Seinen"
    },
    {
      "value": "shonen",
      "label": "Shonen"
    },
    {
      "value": "sin-censura",
      "label": "Sin censura"
    },
    {
      "value": "smut",
      "label": "Smut"
    },
    {
      "value": "sobrenatural",
      "label": "Sobrenatural"
    },
    {
      "value": "supervivencia",
      "label": "Supervivencia"
    },
    {
      "value": "vida-escolar",
      "label": "Vida escolar"
    }
  ],
  "genreTitle": "Género"
};

const base = site.base;
const mangaPath = site.mangaPath;
const popularPath = site.popularPath || null;
const searchParam = site.searchParam || 's';
const genrePath = site.genrePath || 'genre';
const fileHeaders = { Referer: base + '/' };

// ---------------------------------------------------------------------------
// Entries
// ---------------------------------------------------------------------------

/** Kotlin's listUrl(): every segment, then "page", then the number. */
function listUrl(page, segments) {
  let url = base;
  for (const segment of segments || []) url += '/' + encodeURIComponent(segment);
  return url + '/page/' + page + '/';
}

/** The site-relative path of a link, which is what an id is here. */
function pathOf(href) {
  if (!href) return null;
  const match = /^(?:https?:\/\/[^/]+)?(\/[^?#]*)/.exec(href);
  return match ? match[1] : null;
}

/**
 * Kotlin's mangaListParse(). These sites use one of two card layouts, and the
 * title link is told apart by the heading inside it — written there as
 * ":has(h3, h4)", which only jsoup understands.
 */
function entriesOf(doc) {
  const entries = [];
  const seen = {};
  for (const card of doc.select('.latest-list .latest-item, .list .list-item')) {
    let link = null;
    for (const candidate of card.select('.latest-right a')) {
      if (candidate.selectOne('h3') || candidate.selectOne('h4')) {
        link = candidate;
        break;
      }
    }
    link = link || card.selectOne('.item-title a') || card.selectOne('a[href]');
    if (!link) continue;

    const id = pathOf(link.attr('href'));
    const title = link.text;
    if (!id || !title || seen[id]) continue;
    seen[id] = true;

    const img = card.selectOne('.latest-left img, .item-img img') || card.selectOne('img');
    const cover = img ? img.absUrl('src') || img.attr('data-src') : null;
    entries.push({
      id: id,
      type: 'manga',
      title: title,
      cover: cover ? { url: cover, headers: fileHeaders } : undefined,
    });
  }
  return entries;
}

/** Kotlin: "#pagination li.next a" */
function hasNextPage(doc) {
  return doc.selectOne('#pagination li.next a') !== null;
}

async function listPage(url, order) {
  const doc = (await http.get(url, {
    query: order ? { order: order } : undefined,
    allowErrors: true,
  })).document();
  return { entries: entriesOf(doc), hasNextPage: hasNextPage(doc) };
}

/** The other shape a genre route takes: the number without a "page" before it. */
function genreUrlUnpaged(genre, page) {
  return base + '/' + genrePath + '/' + encodeURIComponent(genre) + '/' + page + '/';
}

async function searchFor(words, page) {
  const params = { page: String(page) };
  params[searchParam] = words;
  const doc = (await http.get(base + '/search/', {
    query: params,
    allowErrors: true,
  })).document();
  return { entries: entriesOf(doc), hasNextPage: hasNextPage(doc) };
}

function byLabel(a, b) {
  return a.label < b.label ? -1 : a.label > b.label ? 1 : 0;
}

/** Pages in the menu that are not catalogues: about, dmca, sign-in and so on. */
const NOT_CATALOGUES = [
  'about', 'contact', 'dmca', 'privacy', 'terms', 'policy', 'login', 'logout',
  'register', 'signin', 'sign-in', 'signup', 'sign-up', 'account', 'profile',
  'bookmark', 'search', 'page', 'random', 'request', 'faq', 'advertise',
  '2257', 'disclaimer', 'tag', 'author', 'artist', 'user',
];

function notACatalogue(segment) {
  const name = segment.toLowerCase();
  for (const word of NOT_CATALOGUES) {
    if (name.indexOf(word) >= 0) return true;
  }
  return name === genrePath || name === mangaPath;
}

// ---------------------------------------------------------------------------
// Details
// ---------------------------------------------------------------------------

/**
 * Kotlin's Document.info(): the value beside one of these labels. It finds the
 * heading and walks up with closest(), which Hoshi's elements cannot do, so
 * each row is taken whole instead and its heading taken off the front.
 */
function infoRow(doc, labels) {
  for (const row of doc.select('.main-info-list li, .post-content_item, .info-item')) {
    const heading =
      row.selectOne('h5') || row.selectOne('.summary-heading > h5') || row.selectOne('span.sh');
    if (!heading) continue;
    const name = heading.text.replace(/:$/, '').replace(/ -$/, '').trim();
    if (labels.indexOf(name) >= 0) return { row: row, heading: heading };
  }
  return null;
}

/** The text of that value. */
function infoText(doc, labels) {
  const found = infoRow(doc, labels);
  if (!found) return '';
  const text = found.row.text;
  const label = found.heading.text;
  return (text.indexOf(label) === 0 ? text.slice(label.length) : text.replace(label, '')).trim();
}

/**
 * Kotlin's Element.nameList(): links when there are any — by their own text,
 * because a link's trailing comma sits in a span inside it — and otherwise the
 * text split on commas.
 */
function infoNames(doc, labels) {
  const found = infoRow(doc, labels);
  if (!found) return [];
  const names = [];
  const links = found.row.select('a');
  if (links.length) {
    for (const link of links) {
      const name = link.rawText.replace(/[,\s]+$/, '').trim();
      if (name && names.indexOf(name) < 0) names.push(name);
    }
    if (names.length) return names;
  }
  for (const part of infoText(doc, labels).split(',')) {
    const name = part.trim();
    if (name && names.indexOf(name) < 0) names.push(name);
  }
  return names;
}

function statusOf(text) {
  switch (String(text || '').trim().toLowerCase()) {
    case 'ongoing':
      return 'ongoing';
    case 'completed':
      return 'completed';
    default:
      return 'unknown';
  }
}

const months = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6,
  jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
};

/**
 * Kotlin's "[dd ]MMM [yyyy][yy]" with the day defaulting to the first:
 * "06 Oct 2026", "12 Oct 26", or a month and two-digit year alone, "Oct 26".
 */
function publishedAt(text) {
  const match = /^(?:(\d{1,2})\s+)?([A-Za-z]{3,})\.?,?\s+(\d{2}|\d{4})$/.exec(
    String(text || '').trim(),
  );
  if (!match) return undefined;
  const month = months[match[2].slice(0, 3).toLowerCase()];
  if (!month) return undefined;
  const day = match[1] ? parseInt(match[1], 10) : 1;
  let year = parseInt(match[3], 10);
  if (match[3].length === 2) year += 2000;
  const pad = function (n) { return (n < 10 ? '0' : '') + n; };
  return year + '-' + pad(month) + '-' + pad(day);
}

/** "Chapter 12", "Cap. 12" or a number on its own. */
function chapterNumber(label) {
  const text = String(label || '');
  let match = /(?:chapter|chap|cap[ií]tulo|cap|ch|episode|ep)[-_.\s]*([0-9]+(?:[.,][0-9]+)?)/i.exec(text);
  if (!match) match = /([0-9]+(?:[.,][0-9]+)?)\s*$/.exec(text);
  if (!match) return undefined;
  const number = parseFloat(String(match[1]).replace(',', '.'));
  return isNaN(number) ? undefined : number;
}

// ---------------------------------------------------------------------------
// The source
// ---------------------------------------------------------------------------

registerSource({
  browse: async function ({ listing, page }) {
    if (listing === 'popular') {
      // This site builds its own popular list out of the cards on its front
      // page, so there is only the one page of it.
      if (site.popularFromHome) {
        if (page > 1) return { entries: [], hasNextPage: false };
        const doc = (await http.get(base + '/')).document();
        const entries = [];
        const seen = {};
        for (const card of doc.select('.item-move')) {
          const link = card.selectOne('.name a');
          if (!link) continue;
          const id = pathOf(link.attr('href'));
          if (!id || !link.text || seen[id]) continue;
          seen[id] = true;
          const img = card.selectOne('img');
          const cover = img ? img.absUrl('src') || img.attr('data-src') : null;
          entries.push({
            id: id,
            type: 'manga',
            title: link.text,
            cover: cover ? { url: cover, headers: fileHeaders } : undefined,
          });
        }
        return { entries: entries, hasNextPage: false };
      }
      // Kotlin: a site with no catalogue route of its own shows the latest
      // list for both, which is what supportsLatest being false means here.
      if (popularPath) return listPage(listUrl(page, [popularPath]), 'views');
    }
    return listPage(listUrl(page, []), null);
  },

  /**
   * Kotlin reads the genres off the site's own menu and keeps the route each
   * one is served under. A few of these sites have no genre routes at all —
   * their menu offers whole catalogues instead ("Completed", "Uncensored"),
   * which the same paged listing serves, so those are offered in its place.
   */
  filters: async function () {
    if (site.genres) {
      return [{ key: 'genre', title: site.genreTitle || 'Genre', kind: 'one', options: site.genres }];
    }
    try {
      const doc = (await http.get(base + '/')).document();
      const links = doc.select('.genre-list a, a.item-nav, a.item-nav-mb');

      const genres = [];
      const seenGenre = {};
      for (const link of links) {
        // Kotlin takes the second path segment: /genre/<slug>/
        const match = new RegExp('^https?://[^/]+/' + genrePath + '/([^/?#]+)').exec(
          link.absUrl('href') || '',
        );
        const name = link.text;
        if (!match || !name || seenGenre[match[1]]) continue;
        seenGenre[match[1]] = true;
        genres.push({ value: match[1], label: name });
      }
      if (genres.length) {
        genres.sort(byLabel);
        return [{ key: 'genre', title: 'Genre', kind: 'one', options: genres }];
      }

      const categories = [];
      const seenCategory = {};
      for (const link of links) {
        const match = /^https?:\/\/[^/]+\/([^/?#]+)\/?$/.exec(link.absUrl('href') || '');
        const name = link.text;
        if (!match || !name || seenCategory[match[1]]) continue;
        if (notACatalogue(match[1])) continue;
        seenCategory[match[1]] = true;
        categories.push({ value: match[1], label: name });
      }
      if (categories.length) {
        categories.sort(byLabel);
        return [{ key: 'category', title: 'Category', kind: 'one', options: categories }];
      }
    } catch (e) {
      log('The genre list could not be read: ' + e.message);
    }
    return [];
  },

  search: async function ({ query, page, filters }) {
    const text = (query || '').trim();
    if (text) {
      let found = await searchFor(text, page);
      // Some of these sites match one word at a time and answer a phrase with
      // nothing at all, so the longest word in it is tried on its own.
      if (!found.entries.length && /\s/.test(text)) {
        let longest = '';
        for (const word of text.split(/\s+/)) {
          if (word.length > longest.length) longest = word;
        }
        if (longest.length > 2) found = await searchFor(longest, page);
      }
      return found;
    }

    const chosen = filters || {};

    // A whole catalogue of the site's own, served by the ordinary listing.
    const category = (chosen.category || [])[0];
    if (category) return listPage(listUrl(page, [category]), null);

    // With nothing typed, a chosen genre is a route of its own. Which of the
    // two shapes it takes differs between these sites, so the one this site
    // was ported with is tried first and the other after it.
    const genre = (chosen.genre || [])[0];
    if (!genre) return listPage(listUrl(page, []), null);
    const shapes = site.genreUnpaged
      ? [genreUrlUnpaged(genre, page), listUrl(page, [genrePath, genre])]
      : [listUrl(page, [genrePath, genre]), genreUrlUnpaged(genre, page)];
    const first = await listPage(shapes[0], null);
    if (first.entries.length) return first;
    return listPage(shapes[1], null);
  },

  details: async function ({ id }) {
    const doc = (await http.get(base + id)).document();

    const titleEl =
      doc.selectOne('h1.main-info-title') ||
      doc.selectOne('.post-title h1') ||
      doc.selectOne('.manga-detail .info h1') ||
      doc.selectOne('h1');
    const coverEl =
      doc.selectOne('img.img-cover') ||
      doc.selectOne('.summary_image img') ||
      doc.selectOne('.manga-detail .poster img');

    const people = infoNames(doc, ['Author(s)', 'Author', 'Autores'])
      .concat(infoNames(doc, ['Artist(s)', 'Artist', 'Artistas']));
    const authors = [];
    for (const person of people) {
      if (person && person.toLowerCase() !== 'updating' && authors.indexOf(person) < 0) {
        authors.push(person);
      }
    }
    const genres = infoNames(doc, ['Genres', 'Genre(s)', 'Géneros']);

    let statusText = infoText(doc, ['Status', 'Estado']);
    if (!statusText) {
      const el = doc.selectOne('.manga-detail .info p.type');
      if (el) statusText = el.text;
    }

    // The description is a block of paragraphs, or the block itself.
    let description;
    const descBlock =
      doc.selectOne('.short-desc-content') ||
      doc.selectOne('.dsct') ||
      doc.selectOne('.description-summary');
    if (descBlock) {
      const parts = [];
      for (const part of descBlock.select('p, li')) {
        if (part.text) parts.push(part.text);
      }
      description = parts.length ? parts.join('\n\n') : descBlock.text;
    }

    // The page lists chapters newest first.
    const units = [];
    const seen = {};
    for (const row of doc.select('ul.chapter-list li, ul.row-content-chapter li, .list-items li.item')) {
      const link = row.selectOne('a[href]');
      if (!link) continue;
      const path = pathOf(link.attr('href'));
      if (!path || seen[path]) continue;
      seen[path] = true;

      const nameEl = row.selectOne('.chapter-name') || row.selectOne('a > span:first-child');
      const label = ((nameEl && nameEl.text) || link.text || '').trim();
      const dateEl =
        row.selectOne('.ct-update') ||
        row.selectOne('.chapter-time') ||
        row.selectOne('a > span:nth-child(2)');

      const unit = { id: path, title: label || 'Chapter' };
      const number = chapterNumber(label);
      if (number !== undefined) unit.number = number;
      if (dateEl) {
        const when = publishedAt(dateEl.text);
        if (when) unit.publishedAt = when;
      }
      units.push(unit);
    }
    units.reverse();
    const numbered = units.filter(function (u) { return typeof u.number === 'number'; });
    const rest = units.filter(function (u) { return typeof u.number !== 'number'; });
    numbered.sort(function (a, b) { return a.number - b.number; });

    return {
      id: id,
      type: 'manga',
      title: titleEl ? titleEl.text : id,
      cover: coverEl ? { url: coverEl.absUrl('src'), headers: fileHeaders } : undefined,
      description: description || undefined,
      author: authors.length ? authors.join(', ') : undefined,
      genres: genres.length ? genres : undefined,
      status: statusOf(statusText),
      webUrl: base + id,
      units: numbered.concat(rest),
    };
  },

  pages: async function ({ id }) {
    const doc = (await http.get(base + id)).document();
    const pageHeaders = { Referer: base + id };
    const files = [];
    for (const img of doc.select('.reading-content img, .read-content img')) {
      const url = img.absUrl('src') || img.attr('data-src');
      if (url) files.push({ url: url, headers: pageHeaders });
    }
    if (!files.length) throw new Error('Could not find the pages of this chapter.');
    return files;
  },

  // Kotlin: the host must match and the first segment must be the one this
  // site keeps its titles under.
  locate: function ({ url }) {
    const match = new RegExp(
      '^https?://[^/]*' + site.hostPattern + '/' + mangaPath + '/([^/?#]+)',
    ).exec(url || '');
    return match ? { id: '/' + mangaPath + '/' + match[1] + '/', type: 'manga' } : null;
  },
});
