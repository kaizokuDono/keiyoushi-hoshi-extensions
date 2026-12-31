/// <reference path="../../hoshi.d.ts" />

// Juin Jutsu Team Reader — a "FoolSlide" reader.
//
// Ported from Keiyoushi's lib-multisrc/foolslide together with
// src/it/juinjutsuteamreader.
//
// FoolSlide is an old self-hosted reader that scanlation groups put up beside
// their blog, so some of these live under a path of their own (/slide, /lector)
// rather than at the root:
//
//   <root>/directory/<page>/   every series it carries
//   <root>/latest/<page>/      what it published last
//   <root>/search/             a POST with the words in a form
//   <root>/series/<slug>/      one series, with all of its chapters
//   <root>/read/<slug>/<language>/<volume>/<chapter>/
//
// A reader that carries adult work shows a notice instead of the page until it
// is answered, which the Kotlin does by turning those two requests into a POST
// carrying "adult=true" — and so does this.
//
// How the Kotlin source maps onto Hoshi:
//
//   getPopularMangaList()  -> browse({ listing: 'popular' })  the directory
//   getLatestMangaList()   -> browse({ listing: 'latest' })
//   getSearchMangaList()   -> search()
//   getMangaUpdate()       -> details()
//   getPageList()          -> pages()
//   getMangaByUrl()        -> locate()
//
// There are no filters to port: a FoolSlide reader offers none, and these
// carry few enough series that its own directory is the whole of it.

const site = {
  "entrySelector": "div.series_element",
  "searchSelector": "div.series_element",
  "searchHasCovers": true,
  "detailsStyle": "juinjutsu",
  "skipNumericChapters": true,
  "chapterSelector": "div.group_comic div.element",
  "base": "https://www.juinjutsureader.ovh",
  "hostPattern": "www\\.juinjutsureader\\.ovh"
};

const base = site.base;
const root = base + (site.urlModifier || '');
const fileHeaders = { Referer: base + '/' };

// FoolSlide.kt's defaults, and what this site puts in their place. The
// directory, the latest page and the search results are each their own card,
// and a reader that redesigned one of them did not redesign the others.
const ENTRY_SELECTOR = site.entrySelector || 'div.group';
const LATEST_SELECTOR = site.latestSelector || 'div.group';
const SEARCH_SELECTOR = site.searchSelector || 'div.group';
const NEXT_SELECTOR = 'div.next';
const CHAPTER_SELECTOR = site.chapterSelector || 'div.group div.element, div.list div.element';
const INFO_SELECTOR = 'div.info';

// ---------------------------------------------------------------------------
// Entries
// ---------------------------------------------------------------------------

/** Kotlin's coverUrl(): the directory shows a thumbnail of the real cover. */
function coverUrl(img) {
  const url = img ? img.absUrl('src') : null;
  return url ? url.replace('/thumb_', '/') : null;
}

/** Kotlin's mangaFromElement(): the id is the series' own path. */
function entryOf(card, withCover) {
  const link = card.selectOne('a[title]');
  if (!link) return null;
  const href = link.absUrl('href');
  if (!href) return null;
  let path;
  try {
    path = new URL(href).pathname;
  } catch (e) {
    return null;
  }
  const cover = withCover ? coverUrl(card.selectOne('img')) : null;
  return {
    id: path,
    type: 'manga',
    title: link.text,
    cover: cover ? { url: cover, headers: fileHeaders } : undefined,
  };
}

function entriesOf(doc, selector, withCover) {
  const entries = [];
  const seen = {};
  for (const card of doc.select(selector)) {
    const entry = entryOf(card, withCover);
    if (!entry || seen[entry.id]) continue;
    seen[entry.id] = true;
    entries.push(entry);
  }
  return entries;
}

// ---------------------------------------------------------------------------
// Reading the page
// ---------------------------------------------------------------------------

const ENTITIES = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#039': "'", '#39': "'",
};

function unescapeHtml(text) {
  return String(text || '').replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, function (whole, name) {
    if (ENTITIES[name] !== undefined) return ENTITIES[name];
    if (name.charAt(0) === '#') {
      const code = name.charAt(1) === 'x' || name.charAt(1) === 'X'
        ? parseInt(name.slice(2), 16)
        : parseInt(name.slice(1), 10);
      if (!isNaN(code)) return String.fromCharCode(code);
    }
    return whole;
  });
}

/**
 * Kotlin reads the facts off the info block by taking the text node that
 * follows each <b> label. Hoshi's elements cannot step to a sibling, so the
 * block's own markup is read instead: "<b>Author</b>: Itou Junji<br>".
 */
function factsOf(info) {
  const facts = {};
  if (!info) return facts;
  const pattern = /<b[^>]*>([^<]*)<\/b>\s*((?:[^<]|<br\s*\/?>)*)/gi;
  let match;
  while ((match = pattern.exec(info.html)) !== null) {
    const label = unescapeHtml(match[1]).trim().toLowerCase();
    const value = unescapeHtml(match[2].replace(/<br\s*\/?>/gi, '\n'))
      .replace(/^\s*:?\s*/, '')
      .trim();
    if (label && value && facts[label] === undefined) facts[label] = value;
  }
  return facts;
}

/** Kotlin's fact(): the first label that contains one of these words. */
function fact(facts, names) {
  for (const label in facts) {
    for (const name of names) {
      if (label.indexOf(name) >= 0) return facts[label];
    }
  }
  return undefined;
}

// "/read/<series>/<language>/<volume>/<chapter>/", then a split chapter's part.
const CHAPTER_PATH = /\/read\/[^/]+\/[^/]+\/(\d+)\/(\d+)\/(?:(\d+)\/)?/;

const UNITS = {
  year: 31536000000, yr: 31536000000, month: 2592000000, week: 604800000,
  wk: 604800000, day: 86400000, hour: 3600000, hr: 3600000,
  minute: 60000, min: 60000, second: 1000, sec: 1000,
};

const MONTHS = {
  january: 1, february: 2, march: 3, april: 4, may: 5, june: 6, july: 7,
  august: 8, september: 9, october: 10, november: 11, december: 12,
};

function isoDay(ms) {
  const date = new Date(ms);
  const pad = function (n) { return (n < 10 ? '0' : '') + n; };
  return date.getUTCFullYear() + '-' + pad(date.getUTCMonth() + 1) + '-' + pad(date.getUTCDate());
}

/**
 * Kotlin's parseChapterDate(): "11 days ago", "yesterday", "2020.01.11" and
 * "11 January, 2020" — the last of which may leave the year out.
 */
function publishedAt(text) {
  const clean = String(text || '').trim();
  if (!clean) return undefined;
  const lower = clean.toLowerCase();

  const relative = /^(\d+)\s+(year|yr|month|week|wk|day|hour|hr|minute|min|second|sec)s?\s+ago$/.exec(lower);
  if (relative) {
    const span = UNITS[relative[2]];
    if (span) return isoDay(Date.now() - parseInt(relative[1], 10) * span);
  }
  if (lower.indexOf('yesterday') === 0) return isoDay(Date.now() - 86400000);
  if (lower.indexOf('today') === 0) return isoDay(Date.now());
  if (lower.indexOf('tomorrow') === 0) return isoDay(Date.now() + 86400000);

  const dotted = /^(\d{4})\.(\d{1,2})\.(\d{1,2})$/.exec(clean);
  const pad = function (n) { return (n.length < 2 ? '0' : '') + n; };
  if (dotted) return dotted[1] + '-' + pad(dotted[2]) + '-' + pad(dotted[3]);

  // "11th January, 2020" — the ordinal comes off first.
  const named = /^(\d{1,2})(?:st|nd|rd|th)?\s+([A-Za-z]+),?\s*(\d{4})?$/.exec(clean);
  if (named) {
    const month = MONTHS[named[2].toLowerCase()];
    if (month) {
      const year = named[3] || String(new Date().getUTCFullYear());
      return year + '-' + pad(String(month)) + '-' + pad(named[1]);
    }
  }
  return undefined;
}

/** Kotlin's chapterFromElement(). */
function unitOf(row) {
  const link = row.selectOne('a[title]');
  if (!link) return null;
  const href = link.absUrl('href');
  if (!href) return null;
  let path;
  try {
    path = new URL(href).pathname;
  } catch (e) {
    return null;
  }

  const unit = { id: path, title: link.text || 'Chapter' };
  const numbers = CHAPTER_PATH.exec(path);
  if (numbers) {
    const volume = parseInt(numbers[1], 10);
    if (volume > 0) unit.volume = volume;
    // One-shots and prologues are chapter 0, and only their name tells them
    // apart. Kotlin leaves that number out as unknown, which would put the
    // prologue last; here it is kept, so the reader starts where the site does.
    unit.number = parseFloat(numbers[2] + '.' + (numbers[3] || '0'));
  }

  const meta = row.selectOne('div.meta_r');
  if (meta) {
    // "by <a>Death Toll Scans</a>, 2020.01.11" — the date comes last.
    const text = meta.text;
    const comma = text.lastIndexOf(', ');
    const when = publishedAt(comma >= 0 ? text.slice(comma + 2) : text);
    if (when) unit.publishedAt = when;
  }
  return unit;
}

function unitsOf(doc) {
  const units = [];
  const seen = {};
  for (const row of doc.select(CHAPTER_SELECTOR)) {
    // One reader numbers its volume covers as chapters and names them with
    // digits alone; the Kotlin keeps those out with a jsoup-only selector.
    if (site.skipNumericChapters) {
      const link = row.selectOne('a[title]');
      if (link && /^\d+$/.test((link.attr('title') || '').trim())) continue;
    }
    const unit = unitOf(row);
    if (!unit || seen[unit.id]) continue;
    seen[unit.id] = true;
    units.push(unit);
  }

  // The page lists them newest first.
  units.reverse();
  const ordered = units.filter(function (u) { return typeof u.number === 'number'; });
  const rest = units.filter(function (u) { return typeof u.number !== 'number'; });
  ordered.sort(function (a, b) {
    const volume = (a.volume || 0) - (b.volume || 0);
    return volume !== 0 ? volume : a.number - b.number;
  });
  return ordered.concat(rest);
}

/** Kotlin's pageListParse(): the reader writes its pages into a script. */
function pagesOf(doc, pageUrl) {
  // "script:containsData(var pages = )" is jsoup's, so the scripts are read.
  let body = null;
  for (const script of doc.select('script')) {
    const text = script.rawText;
    if (text && text.indexOf('var pages = ') >= 0) {
      body = text;
      break;
    }
  }
  if (body === null) throw new Error('Could not find the pages of this chapter.');

  const start = body.indexOf('var pages = ') + 'var pages = '.length;
  const end = body.indexOf('];', start);
  const json = body.slice(start, end < 0 ? undefined : end) + ']';

  const files = [];
  for (const page of JSON.parse(json)) {
    if (page && page.url) {
      files.push({ url: resolveUrl(pageUrl, page.url), headers: { Referer: pageUrl } });
    }
  }
  if (!files.length) throw new Error('Could not find the pages of this chapter.');
  return files;
}

/**
 * Kotlin's sendAdultForm(): a reader that carries adult work answers its own
 * notice when the page is asked for with this form rather than plainly.
 */
function getPastTheNotice(url) {
  return http.post(url, {
    form: { adult: 'true' },
    headers: { Origin: base, Referer: base + '/' },
  });
}

// ---------------------------------------------------------------------------
// The source
// ---------------------------------------------------------------------------

registerSource({
  browse: async function ({ listing, page }) {
    if (listing === 'latest' && !site.latestFromDirectory) {
      const doc = (await http.get(root + '/latest/' + page + '/', { allowErrors: true })).document();
      // Kotlin shows no cover here: the latest page has none.
      return {
        entries: entriesOf(doc, LATEST_SELECTOR, false),
        hasNextPage: doc.selectOne(NEXT_SELECTOR) !== null,
      };
    }

    if (listing === 'latest') {
      // Kotlin: this reader's latest page lists chapters, mostly of the same
      // few series, so the whole directory is read and each series put in the
      // order it last published in.
      if (page > 1) return { entries: [], hasNextPage: false };
      const found = [];
      const seen = {};
      for (let directoryPage = 1; directoryPage <= 20; directoryPage++) {
        const doc = (await http.get(root + '/directory/' + directoryPage + '/', {
          allowErrors: true,
        })).document();
        for (const card of doc.select(ENTRY_SELECTOR)) {
          const entry = entryOf(card, true);
          if (!entry || seen[entry.id]) continue;
          seen[entry.id] = true;
          const meta = card.selectOne('div.element div.meta_r');
          const text = meta ? meta.text : '';
          const comma = text.lastIndexOf(', ');
          found.push({
            entry: entry,
            when: publishedAt(comma >= 0 ? text.slice(comma + 2) : text) || '',
          });
        }
        if (doc.selectOne(NEXT_SELECTOR) === null) break;
      }
      found.sort(function (a, b) { return a.when < b.when ? 1 : a.when > b.when ? -1 : 0; });
      return {
        entries: found.map(function (f) { return f.entry; }),
        hasNextPage: false,
      };
    }

    const doc = (await http.get(root + '/directory/' + page + '/', { allowErrors: true })).document();
    return {
      entries: entriesOf(doc, ENTRY_SELECTOR, true),
      hasNextPage: doc.selectOne(NEXT_SELECTOR) !== null,
    };
  },

  // A FoolSlide reader offers no filters of its own.
  filters: function () {
    return [];
  },

  search: async function ({ query, page }) {
    // Kotlin: every result comes on the one page.
    if (page > 1) return { entries: [], hasNextPage: false };
    const doc = (await http.post(root + '/search/', {
      form: { search: (query || '').trim() },
      headers: { Origin: base, Referer: base + '/' },
      allowErrors: true,
    })).document();
    return { entries: entriesOf(doc, SEARCH_SELECTOR, !!site.searchHasCovers), hasNextPage: false };
  },

  details: async function ({ id }) {
    const url = base + id;
    const response = await getPastTheNotice(url);
    const doc = response.document();

    if (site.detailsStyle === 'juinjutsu') {
      const info = doc.selectOne('div.info_comic');
      // Kotlin reads these with wholeOwnText(), which leaves out the child
      // element the label is written in: "<span>Autore</span>: Yong-Hwan Kim".
      const juinFact = function (name) {
        const el = info && info.selectOne('div.' + name);
        if (!el) return undefined;
        let text = el.text;
        for (const child of el.select('*')) {
          const label = child.text;
          if (label && text.indexOf(label) === 0) text = text.slice(label.length);
        }
        return text.replace(/^\s*:?\s*/, '').trim() || undefined;
      };
      const titleEl = doc.selectOne('div.title_high');
      const coverEl = doc.selectOne('div.thumbnail_comic img');
      const cover = coverUrl(coverEl);
      // The line of keywords the site adds under its summaries.
      const summary = (juinFact('trama') || '').replace(/^Capitoli .+ ITA, .*$/gm, '').trim();
      const people = [juinFact('autore'), juinFact('artista')].filter(Boolean);
      return {
        id: id,
        type: 'manga',
        title: titleEl ? titleEl.text : id,
        cover: cover ? { url: cover, headers: fileHeaders } : undefined,
        description: summary || undefined,
        author: people.length ? people.join(', ') : undefined,
        status: 'unknown',
        webUrl: url,
        units: unitsOf(doc),
      };
    }

    const facts = factsOf(doc.selectOne(INFO_SELECTOR));
    const author = fact(facts, ['author', 'autore']);
    const artist = fact(facts, ['artist']);
    const people = [];
    for (const person of [author, artist]) {
      if (person && people.indexOf(person) < 0) people.push(person);
    }

    // Two of these readers write their own name after the series'.
    const headingEl = doc.selectOne('h1.title');
    let title = headingEl ? headingEl.text : '';
    if (!title) {
      const titleEl = doc.selectOne('title');
      const whole = titleEl ? titleEl.text : '';
      const mark = whole.lastIndexOf(' :: ');
      title = mark >= 0 ? whole.slice(0, mark) : whole;
    }

    let cover = coverUrl(doc.selectOne('div.thumbnail img, table.thumb img'));
    const units = unitsOf(doc);
    if (!cover && units.length) {
      // Kotlin: with no picture on the page, the first page of the oldest
      // chapter stands in for one.
      try {
        const oldest = units[0];
        const chapter = await getPastTheNotice(base + oldest.id);
        const first = pagesOf(chapter.document(), chapter.url)[0];
        if (first) cover = first.url;
      } catch (e) {
        log('No cover, and the first chapter could not stand in: ' + e.message);
      }
    }

    return {
      id: id,
      type: 'manga',
      title: title || id,
      cover: cover ? { url: cover, headers: fileHeaders } : undefined,
      description: fact(facts, ['synopsis', 'description', 'descripción', 'trama']) || undefined,
      author: people.length ? people.join(', ') : undefined,
      // A FoolSlide reader does not say whether a series is still running.
      status: 'unknown',
      webUrl: url,
      units: units,
    };
  },

  pages: async function ({ id }) {
    const response = await getPastTheNotice(base + id);
    return pagesOf(response.document(), response.url);
  },

  // The series and the reader share a slug, so a link to either resolves.
  locate: function ({ url }) {
    const prefix = (site.urlModifier || '').replace(/\//g, '\\/');
    const match = new RegExp(
      '^https?://[^/]*' + site.hostPattern + prefix + '/(?:series|read)/([^/?#]+)',
    ).exec(url || '');
    return match
      ? { id: (site.urlModifier || '') + '/series/' + match[1] + '/', type: 'manga' }
      : null;
  },
});
