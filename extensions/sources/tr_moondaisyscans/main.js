/// <reference path="../../hoshi.d.ts" />

// Moon Daisy Scans — a "MangaThemesia" (WordPress + Themesia) manga site.
//
// Ported from Keiyoushi's lib-multisrc/mangathemesia theme together with
// src/tr/moondaisyscans, which supplies the base address and whatever it overrides.
//
// Unlike Madara, this theme pages through ordinary addresses:
//   /manga/?page=2&order=popular
//
// How the Kotlin source maps onto Hoshi:
//
//   getPopularMangaList()  -> browse({ listing: 'popular' })  order=popular
//   getLatestMangaList()   -> browse({ listing: 'latest' })   order=update
//   getSearchMangaList()   -> search()   ?s=<words>&genre[]=…&status=…
//   getFilterList()        -> filters()
//   getMangaUpdate()       -> details()
//   getPageList()          -> pages()
//   getMangaByUrl()        -> locate()

const site = {
  "base": "https://moondaisyscans.xyz",
  "origin": "https://moondaisyscans.xyz",
  "mangaUrlDirectory": "/manga",
  "dateLanguage": "tr",
  "hostPattern": "moondaisyscans\\.xyz",
  "listSelector": ".utao .uta .imgu, .listupd .bs .bsx, .listo .bs .bsx",
  "detailsSelector": "div.bigcontent, div.animefull, div.main-info, div.postbody",
  "titleSelectors": [
    ".entry-title",
    ".ts-breadcrumb li:last-child span"
  ],
  "descriptionSelectors": [
    ".desc",
    ".entry-content[itemprop=description]"
  ],
  "thumbnailSelectors": [
    ".infomanga > div[itemprop=image] img",
    ".thumb img"
  ],
  "genreSelector": "div.gnr a, .mgen a, .seriestugenre a",
  "statusSelectors": [
    ".infotable tr:contains(status) td:last-child",
    ".tsinfo .imptdt:contains(Status) i",
    ".tsinfo .imptdt:contains(Durum) i",
    ".tsinfo .imptdt:contains(Estado) i",
    ".tsinfo .imptdt:contains(สถานะ) i",
    ".fmed b:contains(Status)+span"
  ],
  "chapterSelector": "div.bxcl li, div.cl li, #chapterlist li, ul li:has(div.chbox):has(div.eph-num)",
  "pageSelector": "div#readerarea img"
};

const base = site.base;
// An id is a path from the root of the host, so it is joined to the origin.
// Some of these sites live under a path of their own (legionscans.com/wp), and
// base + id would then repeat that path.
const origin = site.origin || base;
const dir = site.mangaUrlDirectory || '/manga';
const fileHeaders = { Referer: origin + '/' };

// ---------------------------------------------------------------------------
// Entries
// ---------------------------------------------------------------------------

/**
 * Kotlin's imgAttr(): the theme lazy-loads its pictures, so the real address
 * can be in any of these before it reaches src.
 */
function imageOf(img) {
  if (!img) return null;
  const candidates = [
    img.attr('data-lazy-src'),
    img.attr('data-src'),
    img.attr('srcset'),
    img.attr('src'),
  ];
  for (const candidate of candidates) {
    const value = String(candidate || '').trim().split(/[\s,]+/)[0];
    if (value) return value;
  }
  return null;
}

/** The site path of a link: /manga/some-title */
function pathOf(href) {
  if (!href) return null;
  const match = /^(?:https?:\/\/[^/]+)?(\/[^?#]*)/.exec(href);
  return match ? match[1].replace(/\/+$/, '') : null;
}

/** Kotlin's searchMangaFromElement(). */
function entry(card) {
  const link = card.selectOne('a');
  if (!link) return null;
  const id = pathOf(link.attr('href'));
  if (!id) return null;

  const img = card.selectOne('img');
  // The theme puts the plain name in the link's title attribute.
  let title = (link.attr('title') || '').trim();
  if (!title && img) title = (img.attr('alt') || '').trim();
  if (!title) {
    const titleEl = card.selectOne('.tt, .title, h2');
    title = titleEl ? titleEl.text : '';
  }
  if (!title) return null;

  const cover = imageOf(img);
  const result = { id: id, type: 'manga', title: title };
  if (cover) result.cover = { url: cover, headers: fileHeaders };
  return result;
}

function entriesOf(doc) {
  const entries = [];
  const seen = {};
  for (const card of doc.select(site.listSelector)) {
    const e = entry(card);
    if (e && !seen[e.id]) {
      seen[e.id] = true;
      entries.push(e);
    }
  }
  return entries;
}

/** Kotlin: "div.pagination .next, div.hpage .r" */
function hasNextPage(doc) {
  return doc.selectOne('div.pagination .next, div.hpage .r') !== null;
}

// ---------------------------------------------------------------------------
// Dates
// ---------------------------------------------------------------------------

const months = {
  es: ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto',
    'septiembre', 'octubre', 'noviembre', 'diciembre'],
  pt: ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto',
    'setembro', 'outubro', 'novembro', 'dezembro'],
  tr: ['ocak', 'şubat', 'mart', 'nisan', 'mayıs', 'haziran', 'temmuz', 'ağustos',
    'eylül', 'ekim', 'kasım', 'aralık'],
  id: ['januari', 'februari', 'maret', 'april', 'mei', 'juni', 'juli', 'agustus',
    'september', 'oktober', 'november', 'desember'],
  fr: ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août',
    'septembre', 'octobre', 'novembre', 'décembre'],
  it: ['gennaio', 'febbraio', 'marzo', 'aprile', 'maggio', 'giugno', 'luglio', 'agosto',
    'settembre', 'ottobre', 'novembre', 'dicembre'],
};

const isoMonths = ['01', '02', '03', '04', '05', '06', '07', '08', '09', '10', '11', '12'];

/** A date Hoshi can read, or nothing when the text is not one. */
function publishedAt(text) {
  const clean = String(text || '').trim();
  if (!clean || !/\d/.test(clean)) return undefined;
  // "3 days ago" and the like: Hoshi works those out itself. The words are
  // matched whole, since "ago" also sits inside "agosto".
  if (/\b(ago|yesterday|today|hours?|days?|weeks?|months?|years?|mins?|minutes?)\b/i.test(clean)) {
    return clean;
  }

  const dotted = /^(\d{1,2})[.\/](\d{1,2})[.\/](\d{4})$/.exec(clean);
  if (dotted) {
    const day = dotted[1].length === 1 ? '0' + dotted[1] : dotted[1];
    const month = dotted[2].length === 1 ? '0' + dotted[2] : dotted[2];
    return dotted[3] + '-' + month + '-' + day;
  }

  const table = months[site.dateLanguage];
  if (table) {
    const lowered = clean.toLowerCase();
    for (let i = 0; i < table.length; i++) {
      if (lowered.indexOf(table[i]) < 0) continue;
      const numbers = clean.match(/\d+/g) || [];
      let day = null;
      let year = null;
      for (const value of numbers) {
        if (value.length === 4) year = value;
        else if (day === null) day = value;
      }
      if (!year) return clean;
      if (!day) day = '01';
      if (day.length === 1) day = '0' + day;
      return year + '-' + isoMonths[i] + '-' + day;
    }
  }
  return clean;
}

// ---------------------------------------------------------------------------
// Details
// ---------------------------------------------------------------------------

/** The first of several selectors that actually matches something. */
function firstOf(root, selectors) {
  for (const selector of selectors) {
    const found = root.selectOne(selector);
    if (found && found.text) return found;
  }
  return null;
}

function statusOf(text) {
  const value = String(text || '').toLowerCase();
  if (/ongoing|devam|en cours|publicando|em lançamento|berjalan|连载|mevcut/.test(value)) {
    return 'ongoing';
  }
  if (/completed|tamamland|finalizado|concluído|terminé|completo|selesai|完结/.test(value)) {
    return 'completed';
  }
  if (/hiatus|pausa|durduruldu/.test(value)) return 'hiatus';
  if (/dropped|cancel/.test(value)) return 'unknown';
  return 'unknown';
}

/** "Chapter 12", "Capitulo 12", "Bölüm 12", or a bare "12". */
function chapterNumber(label) {
  const words = 'chapter|chap|ch|cap[ií]tulo|cap|b[öo]l[üu]m|episode|ep';
  let match = new RegExp('(?:' + words + ')[-_. ]*([0-9]+(?:[.,][0-9]+)?)', 'i').exec(label || '');
  if (!match) match = /^\s*([0-9]+(?:[.,][0-9]+)?)\s*$/.exec(label || '');
  return match ? parseFloat(String(match[1]).replace(',', '.')) : undefined;
}

// ---------------------------------------------------------------------------
// Pages
// ---------------------------------------------------------------------------

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/** Plain base64 decoding, because the sandbox has no atob(). */
function fromBase64(text) {
  const clean = String(text).replace(/-/g, '+').replace(/_/g, '/').replace(/[^A-Za-z0-9+/]/g, '');
  let out = '';
  let bits = 0;
  let value = 0;
  for (let i = 0; i < clean.length; i++) {
    value = (value << 6) | B64.indexOf(clean.charAt(i));
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out += String.fromCharCode((value >> bits) & 0xff);
    }
  }
  return out;
}

/** Turns the bytes of a UTF-8 string back into characters. */
function decodeUtf8(bytes) {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    const c = bytes.charCodeAt(i);
    if (c < 0x80) {
      out += bytes[i];
    } else if (c > 0xbf && c < 0xe0) {
      out += String.fromCharCode(((c & 0x1f) << 6) | (bytes.charCodeAt(++i) & 0x3f));
      } else {
      out += String.fromCharCode(
        ((c & 0x0f) << 12) |
          ((bytes.charCodeAt(++i) & 0x3f) << 6) |
          (bytes.charCodeAt(++i) & 0x3f),
      );
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Filters
// ---------------------------------------------------------------------------

const ORDERS = [
  { value: '', label: 'Default' },
  { value: 'title', label: 'A-Z' },
  { value: 'titlereverse', label: 'Z-A' },
  { value: 'update', label: 'Latest Update' },
  { value: 'latest', label: 'Latest Added' },
  { value: 'popular', label: 'Popular' },
];

const STATUSES = [
  { value: '', label: 'All' },
  { value: 'ongoing', label: 'Ongoing' },
  { value: 'completed', label: 'Completed' },
  { value: 'hiatus', label: 'Hiatus' },
  { value: 'dropped', label: 'Dropped' },
];

const TYPES = [
  { value: '', label: 'All' },
  { value: 'manga', label: 'Manga' },
  { value: 'manhwa', label: 'Manhwa' },
  { value: 'manhua', label: 'Manhua' },
  { value: 'comic', label: 'Comic' },
];

/** The genres the site lists on its own genre page. */
async function fetchGenres() {
  try {
    const doc = (await http.get(base + dir + '/')).document();
    const options = [];
    const seen = {};
    for (const link of doc.select('ul.genrez li label, .genrez li label, a[href*="/genres/"]')) {
      const input = link.selectOne('input');
      const value = input ? input.attr('value') : null;
      const name = link.text;
      if (!value || !name || seen[value]) continue;
      seen[value] = true;
      options.push({ value: value, label: name });
    }
    return options;
  } catch (e) {
    log('Genres could not be read: ' + e.message);
    return [];
  }
}

// ---------------------------------------------------------------------------
// The source
// ---------------------------------------------------------------------------

registerSource({
  browse: async function ({ listing, page }) {
    const doc = (await http.get(base + dir + '/', {
      query: { page: String(page), order: listing === 'popular' ? 'popular' : 'update' },
    })).document();
    return { entries: entriesOf(doc), hasNextPage: hasNextPage(doc) };
  },

  filters: async function () {
    const genres = await fetchGenres();
    const filters = [
      { key: 'order', title: 'Order by', kind: 'one', options: ORDERS },
      { key: 'status', title: 'Status', kind: 'one', options: STATUSES },
      { key: 'type', title: 'Type', kind: 'one', options: TYPES },
      { key: 'author', title: 'Author', kind: 'text' },
      { key: 'year', title: 'Year', kind: 'text' },
    ];
    if (genres.length) {
      // The theme rules a genre out by sending it with a "-" in front.
      filters.push({ key: 'genre', title: 'Genres', kind: 'many', options: genres, exclude: true });
    }
    return filters;
  },

  search: async function ({ query, page, filters }) {
    const chosen = filters || {};
    const search = { page: String(page) };
    const text = (query || '').trim();
    if (text) search.s = text;

    const order = (chosen.order || [])[0];
    if (order) search.order = order;
    const status = (chosen.status || [])[0];
    if (status) search.status = status;
    const type = (chosen.type || [])[0];
    if (type) search.type = type;
    const author = (chosen.author || [])[0];
    if (author) search.author = author;
    const year = (chosen.year || [])[0];
    if (year) search.yearx = year;

    // genre[] repeats, which a flat query object cannot hold.
    let url = base + dir + '/';
    const genres = chosen.genre || [];
    if (genres.length) {
      const parts = [];
      for (const value of genres) {
        const raw = String(value);
        const sent = raw.indexOf('not:') === 0 ? '-' + raw.slice(4) : raw;
        parts.push('genre%5B%5D=' + encodeURIComponent(sent));
      }
      url += '?' + parts.join('&');
    }

    const doc = (await http.get(url, { query: search })).document();
    return { entries: entriesOf(doc), hasNextPage: hasNextPage(doc) };
  },

  details: async function ({ id }) {
    const doc = (await http.get(origin + id + '/')).document();
    // Everything about the title lives inside one of these containers.
    const info = doc.selectOne(site.detailsSelector) || doc;

    const titleEl = firstOf(info, site.titleSelectors) || firstOf(doc, site.titleSelectors);
    const descEl = firstOf(info, site.descriptionSelectors) || firstOf(doc, site.descriptionSelectors);

    let cover = null;
    for (const selector of site.thumbnailSelectors) {
      cover = imageOf(info.selectOne(selector)) || imageOf(doc.selectOne(selector));
      if (cover) break;
    }

    const genres = [];
    for (const link of info.select(site.genreSelector)) {
      const name = link.text;
      if (name && genres.indexOf(name) < 0) genres.push(name);
    }

    const statusEl = firstOf(info, site.statusSelectors) || firstOf(doc, site.statusSelectors);

    // Kotlin's chapterListSelector(). The site lists them newest first.
    const units = [];
    const seen = {};
    for (const item of doc.select(site.chapterSelector)) {
      const link = item.selectOne('a');
      if (!link) continue;
      const href = link.absUrl('href');
      if (!href || seen[href]) continue;
      seen[href] = true;

      const nameEl = item.selectOne('.lch a') || item.selectOne('.chapternum');
      const label = (nameEl && nameEl.text) || link.text;
      const dateEl = item.selectOne('.chapterdate');

      const unit = { id: href, title: label || 'Chapter' };
      const number = chapterNumber(label);
      if (number !== undefined && !isNaN(number)) unit.number = number;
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
      cover: cover ? { url: cover, headers: fileHeaders } : undefined,
      description: descEl && descEl.text ? descEl.text : undefined,
      genres: genres.length ? genres : undefined,
      status: statusOf(statusEl ? statusEl.text : ''),
      webUrl: origin + id + '/',
      units: numbered.concat(rest),
    };
  },

  pages: async function ({ id }) {
    const response = await http.get(id);
    const doc = response.document();
    const pageHeaders = { Referer: id };

    // Most of them simply put the pages in the reader.
    const files = [];
    let images = [];
    try {
      images = doc.select(site.pageSelector);
    } catch (e) {
      log('The page selector was refused: ' + e.message);
      images = doc.select('div#readerarea img');
    }
    for (const img of images) {
      const url = imageOf(img);
      if (url) files.push({ url: url, headers: pageHeaders });
    }
    if (files.length) return files;

    // The rest hand them to a script instead. It is either inline, or a
    // base64 data: address holding "ts_reader.run({…})".
    let script = response.text;
    const dataScript = doc.selectOne('script[src^="data:text/javascript;base64,"]');
    if (dataScript) {
      const src = dataScript.attr('src') || '';
      const encoded = src.split('base64,')[1];
      if (encoded) {
        try {
          script = decodeUtf8(fromBase64(encoded));
        } catch (e) {
          script = response.text;
        }
      }
    }

    const match = /["']?(?:images|imageUrls)["']?\s*[:=]\s*(\[[\s\S]*?\])/.exec(script);
    if (match) {
      let list;
      try {
        list = JSON.parse(match[1]);
      } catch (e) {
        list = null;
      }
      for (const url of list || []) {
        if (typeof url === 'string' && url) {
          files.push({ url: resolveUrl(origin, url), headers: pageHeaders });
        }
      }
    }

    if (!files.length) throw new Error('Could not find the pages of this chapter.');
    return files;
  },

  locate: function ({ url }) {
    const match = new RegExp('^https?://[^/]*' + site.hostPattern + '(/[^?#]*)').exec(url || '');
    if (!match) return null;
    const path = match[1].replace(/\/+$/, '');
    const segments = path.split('/').filter(Boolean);
    // The listing itself is not a title, and neither is the bare home page.
    if (!segments.length || segments.length > 3) return null;
    if ('/' + segments.join('/') === dir.replace(/\/+$/, '')) return null;
    return { id: '/' + segments.join('/'), type: 'manga' };
  },
});
