/// <reference path="../../hoshi.d.ts" />

// TimelessToons — a "Keyoapp" version 2 site.
//
// Ported from Keiyoushi's lib-multisrc/keyoapp (KeyoappV2.kt, KeyoappBase.kt)
// together with src/en/timelesstoons.
//
// The site answers small AJAX requests on its own root rather than on an /api
// path, and hands back HTML wrapped in JSON:
//
//   ?_ajax=search&sort=popular&offset=0   -> { html, has_more }
//   ?_ajax=recent-chapters&page=1         -> a page of cards
//   ?_chapters_html=1&series_slug=<slug>  -> { rows_html }
//
// How the Kotlin source maps onto Hoshi:
//
//   getPopularMangaList()  -> browse({ listing: 'popular' })  _ajax=search
//   getLatestMangaList()   -> browse({ listing: 'latest' })   _ajax=recent-chapters
//   getSearchMangaList()   -> search()                        _ajax=search&q=
//   fetchFilterData()      -> filters()                       the ?browse=1 page
//   getMangaUpdate()       -> details() plus _chapters_html
//   getPageList()          -> pages()
//   getMangaByUrl()        -> locate()

const site = {
  "base": "https://timelesstoons.net",
  "hostPattern": "timelesstoons\\.net"
};

const base = site.base;
const perPage = 20; // KeyoappV2.kt: offset steps of 20
const fileHeaders = { Referer: base + '/' };
const xhrHeaders = {
  'X-Requested-With': 'XMLHttpRequest',
  Accept: 'application/json, text/javascript, */*; q=0.01',
  Referer: base + '/',
};

// ---------------------------------------------------------------------------
// Entries
// ---------------------------------------------------------------------------

/** The site path of a link: /the-lazy-aristocrat */
function pathOf(href) {
  if (!href) return null;
  const match = /^(?:https?:\/\/[^/]+)?(\/[^?#]*)/.exec(href);
  return match ? match[1].replace(/\/+$/, '') : null;
}

/** Kotlin's isNovel(): these sites carry novels beside the comics. */
function isNovel(card) {
  if ((card.attr('data-type') || '').toLowerCase() === 'novel') return true;
  if ((card.attr('aria-label') || '').toLowerCase() === 'novel') return true;
  for (const span of card.select('span')) {
    if (span.text.trim().toLowerCase() === 'novel') return true;
  }
  return false;
}

/** A card of the search answer: an <a class="group"> holding an h2 and a cover. */
function searchEntries(doc) {
  const entries = [];
  const seen = {};
  for (const card of doc.select('a.group[href]')) {
    if (isNovel(card)) continue;
    const id = pathOf(card.attr('href'));
    const titleEl = card.selectOne('h2');
    if (!id || !titleEl || !titleEl.text || seen[id]) continue;
    seen[id] = true;
    const img = card.selectOne('img');
    const cover = img ? img.attr('data-src') || img.absUrl('src') : null;
    entries.push({
      id: id,
      type: 'manga',
      title: titleEl.text,
      cover: cover ? { url: cover, headers: fileHeaders } : undefined,
    });
  }
  return entries;
}

/** The "recently updated" page uses a different card. */
function latestEntries(doc) {
  const entries = [];
  const seen = {};
  for (const card of doc.select('article.ru-card')) {
    if (isNovel(card)) continue;
    const link = card.selectOne('h2.ru-title > a');
    if (!link) continue;
    const id = pathOf(link.attr('href'));
    if (!id || !link.text || seen[id]) continue;
    seen[id] = true;
    const img = card.selectOne('img.ru-cover-img');
    const cover = img ? img.attr('data-src') || img.absUrl('src') : null;
    entries.push({
      id: id,
      type: 'manga',
      title: link.text,
      cover: cover ? { url: cover, headers: fileHeaders } : undefined,
    });
  }
  return entries;
}

/** Kotlin's fetchMangaListPage(): the search answer is HTML inside JSON. */
async function searchPage(page, query, chosen) {
  const params = {
    _ajax: 'search',
    offset: String((page - 1) * perPage),
  };
  if (query) params.q = query;
  if (chosen && chosen.sort && chosen.sort.length) params.sort = chosen.sort[0];

  // The filter groups the site offers are passed through as it named them.
  let url = base + '/';
  const extras = [];
  for (const key in chosen || {}) {
    if (key === 'sort') continue;
    for (const value of chosen[key] || []) {
      extras.push(encodeURIComponent(key) + '=' + encodeURIComponent(value));
    }
  }
  if (extras.length) url += '?' + extras.join('&');

  const response = await http.get(url, { query: params, headers: xhrHeaders });
  const body = response.json();
  const doc = parseHtml(body.html || '', base);
  return { entries: searchEntries(doc), hasNextPage: !!body.has_more };
}

// ---------------------------------------------------------------------------
// Details
// ---------------------------------------------------------------------------

/**
 * KeyoappBase's parseStatus(). The Kotlin finds the word with a jsoup-only
 * selector, so here the page's own text is searched for it instead.
 */
function statusOf(doc) {
  for (const el of doc.select('span, div, p, li')) {
    const text = el.text.trim().toLowerCase().split(/\s+/)[0];
    if (text === 'ongoing') return 'ongoing';
    if (text === 'completed') return 'completed';
    if (text === 'paused' || text === 'hiatus') return 'hiatus';
    if (text === 'dropped') return 'unknown';
  }
  return 'unknown';
}

/** The series slug, which the chapter list is asked for by. */
function slugOf(doc, id) {
  const marked = doc.selectOne('[data-series-uid][data-series-slug]');
  if (marked) {
    const slug = marked.attr('data-series-slug');
    if (slug) return slug;
  }
  // A chapter page names the series it belongs to.
  const sidebar = doc.selectOne('#sidebar-ch-list[data-series-slug]');
  if (sidebar) {
    const slug = sidebar.attr('data-series-slug');
    if (slug) return slug;
  }
  return String(id).replace(/^\/+|\/+$/g, '').split('/').pop();
}

/** Kotlin's fetchChapterList(): rows of HTML inside JSON, newest first. */
async function fetchChapters(slug) {
  const response = await http.get(base + '/', {
    query: { _chapters_html: '1', series_slug: slug },
    headers: xhrHeaders,
    allowErrors: true,
  });
  if (!response.ok) return [];

  let body;
  try {
    body = response.json();
  } catch (e) {
    return [];
  }
  const doc = parseHtml(body.rows_html || '', base);

  const units = [];
  for (const row of doc.select('a.chapter-row[href]')) {
    const id = pathOf(row.attr('href'));
    if (!id) continue;
    const locked = row.attr('data-ch-locked') === '1';
    // A chapter that has to be bought cannot be read here, so it is left out.
    if (locked) continue;

    const label = row.attr('data-ch-label') || row.text;
    const unit = { id: id, title: label || 'Chapter' };
    const number = /([0-9]+(?:\.[0-9]+)?)/.exec(label || '');
    if (number) unit.number = parseFloat(number[1]);
    // data-ch-date is in seconds.
    const when = parseInt(row.attr('data-ch-date') || '', 10);
    if (!isNaN(when) && when > 0) unit.publishedAt = when * 1000;
    units.push(unit);
  }

  units.reverse();
  const numbered = units.filter(function (u) { return typeof u.number === 'number'; });
  const rest = units.filter(function (u) { return typeof u.number !== 'number'; });
  numbered.sort(function (a, b) { return a.number - b.number; });
  return numbered.concat(rest);
}

// ---------------------------------------------------------------------------
// The source
// ---------------------------------------------------------------------------

registerSource({
  browse: async function ({ listing, page }) {
    if (listing === 'popular') {
      return searchPage(page, '', { sort: ['popular'] });
    }
    const doc = (await http.get(base + '/', {
      query: { _ajax: 'recent-chapters', page: String(page) },
    })).document();
    return {
      entries: latestEntries(doc),
      // Kotlin: a "Next…" button that is not disabled.
      hasNextPage: doc.selectOne('button[aria-label^=Next]:not([disabled])') !== null,
    };
  },

  /**
   * Kotlin reads the filter groups off the browse page: each one is a block
   * whose options are links carrying the query name the site expects.
   */
  filters: async function () {
    const filters = [{
      key: 'sort',
      title: 'Sort by',
      kind: 'one',
      options: [
        { value: 'popular', label: 'Popular' },
        { value: 'latest', label: 'Latest' },
        { value: 'rating', label: 'Rating' },
        { value: 'title', label: 'Title' },
      ],
    }];

    try {
      const doc = (await http.get(base + '/', { query: { browse: '1' } })).document();
      for (const group of doc.select('[id^=fsel-]')) {
        const options = [];
        let param = null;
        const seen = {};
        for (const option of group.select('a[role=option][href]')) {
          const href = option.absUrl('href') || '';
          const query = href.indexOf('?') >= 0 ? href.slice(href.indexOf('?') + 1) : '';
          for (const pair of query.split('&')) {
            const eq = pair.indexOf('=');
            if (eq < 0) continue;
            const name = decodeURIComponent(pair.slice(0, eq));
            const value = decodeURIComponent(pair.slice(eq + 1));
            if (name === 'browse' || !value) continue;
            param = param || name;
            if (name !== param || seen[value] || value === 'novel') continue;
            seen[value] = true;
            options.push({ value: value, label: option.text || value });
          }
        }
        if (!param || options.length < 2) continue;
        const labelEl = doc.selectOne('#' + group.attr('id') + '-label');
        filters.push({
          key: param,
          title: labelEl ? labelEl.text : param.replace(/\[\]$/, ''),
          // A name ending in [] takes several values at once.
          kind: /\[\]$/.test(param) ? 'many' : 'one',
          options: options,
        });
      }
    } catch (e) {
      log('The browse page could not be read: ' + e.message);
    }
    return filters;
  },

  search: function ({ query, page, filters }) {
    return searchPage(page, (query || '').trim(), filters || {});
  },

  details: async function ({ id }) {
    const doc = (await http.get(base + id)).document();

    const titleEl = doc.selectOne('h1');
    const coverEl = doc.selectOne('meta[property="og:image"]');
    const descEl = doc.selectOne('#series-desc');

    const genres = [];
    for (const link of doc.select('a[href*="?browse&tag"], a[href*="tag="]')) {
      const name = link.text;
      if (name && genres.indexOf(name) < 0) genres.push(name);
    }

    // The l2 layout writes "By Author, Artist" in one line.
    let author;
    const byline = doc.selectOne('p.l2-by');
    if (byline && byline.text) author = byline.text.replace(/^By\s+/i, '');

    return {
      id: id,
      type: 'manga',
      title: titleEl ? titleEl.text : id,
      cover: coverEl ? coverEl.attr('content') : undefined,
      description: descEl && descEl.text ? descEl.text : undefined,
      author: author || undefined,
      genres: genres.length ? genres : undefined,
      status: statusOf(doc),
      webUrl: base + id,
      units: await fetchChapters(slugOf(doc, id)),
    };
  },

  pages: async function ({ id }) {
    const doc = (await http.get(base + id)).document();
    const files = [];
    for (const img of doc.select('#strip-reader img.reader-page')) {
      const url = img.absUrl('src') || img.attr('data-src');
      if (url) files.push({ url: url, headers: { Referer: base + id } });
    }
    if (!files.length) throw new Error('Could not find the pages of this chapter.');
    return files;
  },

  locate: function ({ url }) {
    const match = new RegExp('^https?://[^/]*' + site.hostPattern + '(/[^/?#]+)').exec(url || '');
    return match ? { id: match[1], type: 'manga' } : null;
  },
});
