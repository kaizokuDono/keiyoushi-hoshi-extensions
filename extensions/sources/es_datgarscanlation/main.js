/// <reference path="../../hoshi.d.ts" />

// Dat-Gar Scan — a "ZeistManga" site, which is a Blogger blog with a reading
// theme on top.
//
// Ported from Keiyoushi's lib-multisrc/zeistmanga together with
// src/es/datgarscanlation.
//
// Everything in the catalogue comes from Blogger's own JSON feed:
//   /feeds/posts/default/?alt=json&q={label:"Manga" …}
// A title is a post labelled Manga/Manhwa/…, and each of its chapters is a post
// labelled "Chapter" in a feed of its own. Finding that feed is the awkward
// part: the theme hides its name in a script, and falls back to the title.
//
// How the Kotlin source maps onto Hoshi:
//
//   getPopularMangaList()  -> browse({ listing: 'popular' })  home page
//   getLatestMangaList()   -> browse({ listing: 'latest' })   the feed, newest first
//   getSearchMangaList()   -> search()   the feed with q=
//   getMangaUpdate()       -> details()  the post, plus its chapter feed
//   getPageList()          -> pages()
//   getMangaByUrl()        -> locate()

const site = {
  "base": "https://datgarscanlation.blogspot.com",
  "hostPattern": "blogspot\\.com",
  "chapterCategory": "Chapter",
  "includedCategories": [
    "Series",
    "Manga",
    "Manhwa",
    "Manhua",
    "Doujinshi",
    "Web Novel (JP)",
    "Web Novel (KR)",
    "Web Novel (CN)"
  ],
  "excludedCategories": [
    "Anime",
    "Novel",
    "Novela",
    "Chapter"
  ],
  "titleSelectors": [
    "h1.entry-title",
    ".entry-title",
    "header h1",
    "h1"
  ],
  "descriptionSelectors": [
    "#synopsis",
    ".synopsis",
    "div[data-synopsis]",
    ".entry-content p"
  ],
  "thumbnailSelectors": [
    ".grid.gtc-235fr img",
    "figure img",
    ".thumb img",
    "img"
  ],
  "statusSelectors": [
    "span[data-status]",
    ".y6x11p:contains(Status) span.dt",
    "#status"
  ],
  "authorSelectors": [
    "span#author",
    "#author",
    ".y6x11p:contains(Author) span.dt"
  ],
  "genreSelector": "div.mt-15 > a[rel=tag], a[rel=tag]",
  "pageSelector": "div.check-box div.separator",
  "popularSelector": "div.PopularPosts div.grid > figure",
  "scriptSelector": "#clwd > script"
};

const base = site.base;
const perPage = 20; // ZeistManga.kt: MAX_MANGA_RESULTS
const chapterCategory = site.chapterCategory || 'Chapter';

// Blogger serves the pictures; they do not care who asks.
const included = site.includedCategories;
const excluded = site.excludedCategories;

// ---------------------------------------------------------------------------
// The Blogger feed
// ---------------------------------------------------------------------------

/** Kotlin's apiUrl(): /feeds/posts/default/ , optionally /-/<label>. */
function feedUrl(label) {
  return base + '/feeds/posts/default/' + (label ? '-/' + encodeURIComponent(label) : '');
}

/**
 * The `q` that keeps the feed to posts that are actually titles.
 *
 * Blogger reads "{a b}" as "a or b" and a bare "label:x" as "and also x", so
 * the kinds of post wanted go in the braces and a chosen genre is added after
 * them. Words the reader typed go in front, as plain search terms.
 */
function categoryQuery(extra, genres, types) {
  let query = '{';
  for (const label of types || included) query += 'label:"' + label + '" ';
  query += '}';
  for (const label of genres || []) query += ' label:"' + label + '"';
  for (const label of excluded) query += ' -label:"' + label + '"';
  if (extra) query = extra + ' ' + query;
  return query;
}

/**
 * The labels this blog uses. Blogger lists every one of them in the feed, so
 * the genres are what is left after the labels the theme uses for its own
 * bookkeeping and the ones that are plainly the name of a series.
 */
async function fetchGenres() {
  const structural = included.concat(excluded, [
    'Project', 'Update', 'Updates', 'Hiatus', 'Completed', 'Ongoing', 'Dropped',
    'Colored', 'Oneshot', 'One-shot',
  ]);
  const response = await http.get(base + '/feeds/posts/default', {
    query: { alt: 'json', 'max-results': '0' },
    allowErrors: true,
  });
  if (!response.ok) return [];

  let categories;
  try {
    categories = ((response.json().feed || {}).category) || [];
  } catch (e) {
    return [];
  }

  const options = [];
  const seen = {};
  for (const category of categories) {
    const term = category.term;
    if (!term || seen[term]) continue;
    if (structural.indexOf(term) >= 0) continue;
    // A label that is long or wordy is the name of a series, not a genre.
    if (term.length > 22 || term.split(/\s+/).length > 3) continue;
    seen[term] = true;
    options.push(term);
  }
  options.sort();
  return options;
}

/**
 * Blogger puts the address a post is read at in its "alternate" link, and the
 * id Hoshi keeps is the path of that address.
 */
function pathOf(entry) {
  const links = entry.link || [];
  for (const link of links) {
    if (link.rel === 'alternate' && link.href) {
      const match = /^https?:\/\/[^/]+(\/[^?#]*)/.exec(link.href);
      if (match) return match[1];
    }
  }
  return null;
}

/**
 * Blogger hands out a cropped thumbnail; swapping the size segment gives the
 * picture at a useful width, as ZeistMangaDto does.
 */
function coverOf(entry) {
  const thumb = entry['media$thumbnail'];
  if (thumb && thumb.url) {
    return thumb.url.replace(/\/s.+?-c\//, '/w600/').replace(/=s(?!.*=s).+?-c$/, '=w600');
  }
  // Some posts have no thumbnail, and the first picture of the post stands in.
  const content = entry.content && entry.content.$t;
  if (content) {
    const img = parseHtml(content).selectOne('img');
    if (img) return img.attr('src') || undefined;
  }
  return undefined;
}

function entryOf(entry) {
  const id = pathOf(entry);
  const title = entry.title && entry.title.$t;
  if (!id || !title) return null;
  return { id: id, type: 'manga', title: title, cover: coverOf(entry) };
}

/** Whether a post carries one of the labels given. */
function hasLabel(entry, labels) {
  for (const category of entry.category || []) {
    if (labels.indexOf(category.term) >= 0) return true;
  }
  return false;
}

/** One page of the feed. Kotlin asks for one more than it needs, to see if
 *  there is a page after this one. */
async function feedPage(url, page, extraQuery, genres, types) {
  const start = perPage * (page - 1) + 1;
  const response = await http.get(url, {
    query: {
      alt: 'json',
      orderby: 'published',
      'max-results': String(perPage + 1),
      'start-index': String(start),
      q: categoryQuery(extraQuery, genres, types),
    },
  });
  const feed = response.json().feed || {};
  const entries = feed.entry || [];

  const list = [];
  for (const entry of entries) {
    // A chapter post can match the search too; only titles belong here.
    if (hasLabel(entry, excluded)) continue;
    const e = entryOf(entry);
    if (e) list.push(e);
  }
  const hasNextPage = entries.length === perPage + 1;
  if (hasNextPage) list.pop();
  return { entries: list, hasNextPage: hasNextPage };
}

// ---------------------------------------------------------------------------
// Chapters
// ---------------------------------------------------------------------------

/**
 * The feed holding a title's chapters. The theme writes its name into a script
 * as clwd.run("<name>"); when that is missing, Kotlin falls back to the title
 * of the manga itself.
 */
function chapterFeedUrl(doc, title) {
  const script = doc.selectOne(site.scriptSelector || '#clwd > script');
  if (script) {
    const match = /clwd\.run\(["']([^"']*)["']\)/.exec(script.html || script.rawText || '');
    if (match && match[1]) {
      return feedUrl(chapterCategory) + '/' + encodeURIComponent(match[1]);
    }
  }
  // The older themes put the feed straight into a script's src.
  const old = doc.selectOne('#myUL > script');
  if (old) {
    const src = old.attr('src') || '';
    const match = /([^']+)\?/.exec(src);
    if (match) return base + match[1];
  }
  return feedUrl(chapterCategory) + '/' + encodeURIComponent(title);
}

/** "Chapter 12", "Bölüm 12", "Capítulo 12" or a bare number. */
function chapterNumber(label) {
  const words = 'chapter|chap|ch|cap[ií]tulo|cap|b[öo]l[üu]m|bölüm|episode|ep';
  let match = new RegExp('(?:' + words + ')[-_. ]*([0-9]+(?:[.,][0-9]+)?)', 'i').exec(label || '');
  if (!match) match = /([0-9]+(?:[.,][0-9]+)?)\s*$/.exec(label || '');
  return match ? parseFloat(String(match[1]).replace(',', '.')) : undefined;
}

/** Every chapter of a title, following Blogger's paging to the end. */
async function fetchChapters(feed, title) {
  const units = [];
  const seen = {};

  for (let round = 0; round < 20; round++) {
    const response = await http.get(feed, {
      query: {
        alt: 'json',
        'start-index': String(units.length + 1),
        'max-results': '150', // ZeistManga.kt: MAX_CHAPTER_RESULTS
      },
      allowErrors: true,
    });
    if (!response.ok) break;

    let body;
    try {
      body = response.json();
    } catch (e) {
      break;
    }
    const entries = ((body.feed || {}).entry) || [];
    if (!entries.length) break;

    for (const entry of entries) {
      // Only the posts labelled as chapters, not the title's own post.
      if (!hasLabel(entry, [chapterCategory])) continue;
      const id = pathOf(entry);
      const name = entry.title && entry.title.$t;
      if (!id || !name || seen[id]) continue;
      seen[id] = true;

      const unit = { id: id, title: name };
      const number = chapterNumber(name);
      if (number !== undefined && !isNaN(number)) unit.number = number;
      // Blogger gives both; Kotlin prefers the published date.
      const when = (entry.published && entry.published.$t) || (entry.updated && entry.updated.$t);
      if (when) unit.publishedAt = String(when).slice(0, 10);
      units.push(unit);
    }

    const total = parseInt(
      (((body.feed || {})['openSearch$totalResults']) || {}).$t || '0',
      10,
    );
    if (!total || units.length >= total) break;
  }

  // Hoshi wants the first chapter first; the feed is newest first.
  units.reverse();
  const numbered = units.filter(function (u) { return typeof u.number === 'number'; });
  const rest = units.filter(function (u) { return typeof u.number !== 'number'; });
  numbered.sort(function (a, b) { return a.number - b.number; });
  return numbered.concat(rest);
}

// ---------------------------------------------------------------------------
// Details
// ---------------------------------------------------------------------------

function statusOf(text) {
  const value = String(text || '').toLowerCase();
  if (/ongoing|devam|en cours|publicando|em lançamento|berjalan|مستمرة|กำลัง/.test(value)) {
    return 'ongoing';
  }
  if (/completed|complete|tamamland|finalizado|concluído|selesai|مكتملة|จบ/.test(value)) {
    return 'completed';
  }
  if (/hiatus|pausa|durduruldu/.test(value)) return 'hiatus';
  return 'unknown';
}

/** The first of several selectors that matches something with text in it. */
function firstOf(doc, selectors) {
  for (const selector of selectors) {
    try {
      const found = doc.selectOne(selector);
      if (found && found.text) return found;
    } catch (e) {
      // A selector this parser does not know is simply not a match.
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// The source
// ---------------------------------------------------------------------------

registerSource({
  browse: async function ({ listing, page }) {
    if (listing === 'popular') {
      // The home page carries a "popular posts" block. Kotlin falls back to the
      // latest list for sites that have none.
      try {
        const doc = (await http.get(base + '/')).document();
        const cards = doc.select(site.popularSelector || 'div.PopularPosts div.grid > figure');
        const entries = [];
        for (const card of cards) {
          const link = card.selectOne('figcaption > a') || card.selectOne('a');
          if (!link) continue;
          const href = link.absUrl('href');
          const match = href && /^https?:\/\/[^/]+(\/[^?#]*)/.exec(href);
          if (!match) continue;
          const img = card.selectOne('img');
          // The caption is sometimes empty, and the picture's alt text carries
          // the name instead. An entry with no name is no use to the app.
          const title = link.text || link.attr('title') || (img ? img.attr('alt') : '') || '';
          if (!title) continue;
          entries.push({
            id: match[1],
            type: 'manga',
            title: title,
            cover: img ? img.absUrl('src') || undefined : undefined,
          });
        }
        if (entries.length) return { entries: entries, hasNextPage: false };
      } catch (e) {
        log('No popular block on the home page: ' + e.message);
      }
    }
    return feedPage(feedUrl(''), page, '');
  },

  filters: async function () {
    // The kinds of post this blog files its titles under. These always work,
    // because the catalogue itself is built from them.
    const filters = [{
      key: 'type',
      title: 'Type',
      kind: 'many',
      options: included.slice(),
    }];
    // The rest of the blog's labels are its genres, as far as they can be told
    // apart from the names of series.
    const genres = await fetchGenres();
    if (genres.length) {
      filters.push({ key: 'genre', title: 'Genres', kind: 'many', options: genres });
    }
    return filters;
  },

  search: function ({ query, page, filters }) {
    // Blogger's own search: the words go into the same q as the labels.
    const chosen = filters || {};
    const text = (query || '').trim();
    // A chosen type narrows the or-group; a genre is added as a further and.
    const types = chosen.type && chosen.type.length ? chosen.type : null;
    return feedPage(feedUrl(''), page, text, chosen.genre, types);
  },

  details: async function ({ id }) {
    const doc = (await http.get(base + id)).document();

    const titleEl = firstOf(doc, site.titleSelectors);
    const title = titleEl ? titleEl.text : id;

    let cover;
    for (const selector of site.thumbnailSelectors) {
      const img = doc.selectOne(selector);
      if (img) {
        cover = img.absUrl('src') || img.attr('src');
        if (cover) break;
      }
    }

    const descEl = firstOf(doc, site.descriptionSelectors);
    const statusEl = firstOf(doc, site.statusSelectors);
    const authorEl = firstOf(doc, site.authorSelectors);

    const genres = [];
    for (const link of doc.select(site.genreSelector)) {
      const name = link.text;
      if (name && genres.indexOf(name) < 0) genres.push(name);
    }

    return {
      id: id,
      type: 'manga',
      title: title,
      cover: cover,
      description: descEl && descEl.text ? descEl.text : undefined,
      author: authorEl && authorEl.text ? authorEl.text : undefined,
      genres: genres.length ? genres : undefined,
      status: statusOf(statusEl ? statusEl.text : ''),
      webUrl: base + id,
      units: await fetchChapters(chapterFeedUrl(doc, title), title),
    };
  },

  pages: async function ({ id }) {
    const doc = (await http.get(base + id)).document();
    const pageHeaders = { Referer: base + id };

    // These blogs lay their readers out in several ways. The theme's own
    // selector is tried first, then the shapes the rest of them use.
    const candidates = [
      site.pageSelector || 'div.check-box div.separator',
      'div.check-box div.separator',
      'div.separator',
      '#reader',
      '.entry-content',
      '#post-body',
    ];
    let holders = [];
    for (const selector of candidates) {
      try {
        const found = doc.select(selector);
        if (found.length && found.some(function (h) { return h.select('img[src]').length; })) {
          holders = found;
          break;
        }
      } catch (e) {
        // A selector this parser does not know is simply not a match.
      }
    }

    const files = [];
    const seen = {};
    for (const holder of holders) {
      for (const img of holder.select('img[src]')) {
        // Blogger's size suffix is dropped so the full picture comes back.
        const url = (img.absUrl('src') || '').replace(/\/s\d+(-c)?\//, '/s0/').replace(/=s\d+(-c)?$/, '=s0');
        if (url && !seen[url]) {
          seen[url] = true;
          files.push({ url: url, headers: pageHeaders });
        }
      }
    }

    if (!files.length) throw new Error('Could not find the pages of this chapter.');
    return files;
  },

  locate: function ({ url }) {
    // Blogger reads a post at /<year>/<month>/<slug>.html
    const match = new RegExp(
      '^https?://[^/]*' + site.hostPattern + '(/\\d{4}/\\d{2}/[^?#]+\\.html)',
    ).exec(url || '');
    return match ? { id: match[1], type: 'manga' } : null;
  },
});
