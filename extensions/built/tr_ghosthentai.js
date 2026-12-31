/// <reference path="../../hoshi.d.ts" />

// GhosToon — a "Madara" (WP Manga) WordPress site.
//
// Ported from Keiyoushi's lib-multisrc/madara theme (Madara.kt, MadaraBase.kt,
// Filters.kt) together with src/tr/ghosthentai, which supplies the base address
// and whatever it overrides.
//
// Madara does NOT page through /manga/page/2/. It posts to WordPress's
// admin-ajax.php with `action=madara_load_more`, and that is what makes paging,
// sorting and filtering work at all — scraping the archive pages hands back
// page 1 over and over.
//
// How the Kotlin source maps onto Hoshi:
//
//   getPopularMangaList()  -> browse({ listing: 'popular' })  sort _wp_manga_views
//   getLatestMangaList()   -> browse({ listing: 'latest' })   sort _latest_update
//   getSearchMangaList()   -> search()   vars[s], plus a second pass over
//                             alternative names, merged and de-duplicated
//   getFilterList()        -> filters()
//   getMangaUpdate()       -> details()
//   fetchChapters()        -> the chapters of details(), see chapterMode below
//   getPageList()          -> pages()
//   getMangaByUrl()        -> locate()

// --- what this particular site needs -------------------------------------
const site = {
  "base": "https://ghostoon.com",
  "origin": "https://ghostoon.com",
  "mangaSubString": "manga",
  "chapterMode": "MangaAjax",
  "genreDirectory": "manga-genre",
  "dateLanguage": "tr",
  "hostPattern": "ghostoon\\.com",
  "titleSelectors": [
    "div.post-title h3",
    "div.post-title h1",
    "#manga-title > h1"
  ],
  "descriptionSelectors": [
    "div.description-summary div.summary__content",
    "div.summary_content div.post-content_item > h5 + div",
    "div.summary_content div.manga-excerpt"
  ],
  "thumbnailSelectors": [
    "div.summary_image img"
  ],
  "genreSelector": "div.genres-content a",
  "statusSelectors": [],
  "pageSelector": "div.page-break img.wp-manga-chapter-img"
};

const base = site.base;
// An id is a path from the root of the host, and WordPress keeps admin-ajax.php
// at the root too. A site served under a path of its own (fastestmanga.com/en)
// would otherwise be asked for /en/wp-admin/admin-ajax.php, which is not there.
const origin = site.origin || base;
const pageSize = 25; // Madara.kt: pageSize
const ajaxTemplate = site.ajaxTemplate || 'madara-core/content/content-archive';
// WordPress serves the covers itself and wants to see the page they are on.
const fileHeaders = { Referer: origin + '/' };
const xhrHeaders = { 'X-Requested-With': 'XMLHttpRequest', Referer: origin + '/' };

// ---------------------------------------------------------------------------
// The admin-ajax archive
// ---------------------------------------------------------------------------

/** The form fields every madara_load_more call sends. `page` is 0-based. */
function archiveForm(page) {
  const form = {
    action: 'madara_load_more',
    page: String(page - 1),
    template: ajaxTemplate,
    'vars[paged]': '1',
    'vars[template]': 'archive',
    'vars[posts_per_page]': String(pageSize),
    'vars[post_type]': 'wp-manga',
    'vars[post_status]': 'publish',
    'vars[manga_archives_item_layout]': 'big_thumbnail',
  };
  // Some sites also hold novels; this keeps the list to comics.
  if (site.filterNonMangaItems !== false) {
    form['vars[meta_query][0][key]'] = '_wp_manga_chapter_type';
    form['vars[meta_query][0][value]'] = 'manga';
  }
  return form;
}

/** Kotlin's FormBody.Builder.sort(): order by a numeric post meta field. */
function sortBy(form, key) {
  form['vars[orderby]'] = 'meta_value_num';
  form['vars[meta_key]'] = key;
  form['vars[order]'] = 'DESC';
}

async function archive(form) {
  const response = await http.post(origin + '/wp-admin/admin-ajax.php', {
    form: form,
    headers: xhrHeaders,
  });
  return entriesOf(response.document());
}

// ---------------------------------------------------------------------------
// Entries
// ---------------------------------------------------------------------------

/**
 * A card of the archive. Madara wraps each in div.page-item-detail and puts the
 * title in the link's `title`; the cover is lazy-loaded, so it is in data-src.
 */
function entry(card) {
  // MadaraBase's archiveUrlSelector is ".post-title a", which is the series
  // itself; the other link on a card is its newest chapter.
  let link = card.selectOne('.post-title a');
  if (!link) link = card.selectOne('a[href*="/' + site.mangaSubString + '/"]');
  if (!link) return null;

  // The id is the site's own path, taken from the address rather than built
  // from mangaSubString: a site can be moved to /comic/ or /seri/ without the
  // Kotlin saying so, and then a guessed path matches nothing.
  const href = link.attr('href') || '';
  const match = /^(?:https?:\/\/[^/]+)?\/([^?#]*)/.exec(href);
  if (!match) return null;
  const id = match[1].replace(/\/+$/, '');
  // <something>/<slug>, so a chapter link cannot be mistaken for a series.
  if (!id || id.split('/').length !== 2) return null;

  let title = (link.attr('title') || '').trim();
  if (!title) title = link.text;
  if (!title) {
    const titleEl = card.selectOne('.post-title');
    title = titleEl ? titleEl.text : '';
  }
  if (!title) return null;

  const img = card.selectOne('img');
  const cover = img ? img.attr('data-src') || img.attr('data-lazy-src') || img.absUrl('src') : null;

  const result = { id: id, type: 'manga', title: title };
  if (cover) result.cover = { url: cover, headers: fileHeaders };
  return result;
}

function entriesOf(doc) {
  const entries = [];
  const seen = {};
  for (const card of doc.select('div.page-item-detail')) {
    const e = entry(card);
    if (e && !seen[e.id]) {
      seen[e.id] = true;
      entries.push(e);
    }
  }
  return entries;
}

// ---------------------------------------------------------------------------
// Dates
// ---------------------------------------------------------------------------

// Hoshi reads a date "as the site writes it", which works for English. A site
// writing its months in another language has to be translated first, which is
// what chapterDateFormat's Locale does on the Kotlin side.
const months = {
  es: ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto',
    'septiembre', 'octubre', 'noviembre', 'diciembre'],
  pt: ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto',
    'setembro', 'outubro', 'novembro', 'dezembro'],
  tr: ['ocak', 'şubat', 'mart', 'nisan', 'mayıs', 'haziran', 'temmuz', 'ağustos',
    'eylül', 'ekim', 'kasım', 'aralık'],
  fr: ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août',
    'septembre', 'octobre', 'novembre', 'décembre'],
  it: ['gennaio', 'febbraio', 'marzo', 'aprile', 'maggio', 'giugno', 'luglio', 'agosto',
    'settembre', 'ottobre', 'novembre', 'dicembre'],
  id: ['januari', 'februari', 'maret', 'april', 'mei', 'juni', 'juli', 'agustus',
    'september', 'oktober', 'november', 'desember'],
};

const isoMonths = ['01', '02', '03', '04', '05', '06', '07', '08', '09', '10', '11', '12'];

/**
 * A date Hoshi can read. "3 days ago" and the like are handed over untouched,
 * because Hoshi works those out itself.
 */
function publishedAt(text) {
  const clean = String(text || '').trim();
  if (!clean) return undefined;
  // Some of these sites put a word where the date belongs — manhwatop writes
  // "Complete" in every chapter's date cell. Anything without a digit in it is
  // not a date, and handing it to Hoshi would only produce a wrong one.
  if (!/\d/.test(clean)) return undefined;
  // "3 days ago", "2 hours ago" and the like. The words are matched whole:
  // "ago" also sits inside "agosto", the Portuguese and Spanish August.
  if (/\b(ago|yesterday|today|hours?|days?|weeks?|months?|years?|mins?|minutes?)\b/i.test(clean) &&
      /\d/.test(clean)) {
    return clean;
  }

  // "29.05.2020" and "29/05/2020": day first, which is ambiguous to a reader
  // expecting a month first, so it is spelled out in full.
  const dotted = /^(\d{1,2})[.\/](\d{1,2})[.\/](\d{4})$/.exec(clean);
  if (dotted) {
    const day = dotted[1].length === 1 ? '0' + dotted[1] : dotted[1];
    const month = dotted[2].length === 1 ? '0' + dotted[2] : dotted[2];
    return dotted[3] + '-' + month + '-' + day;
  }

  // "15 de marzo de 2024", "marzo 15, 2024", "15 Mart 2024" — a month written
  // out in the site's own language.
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

/**
 * The value of a labelled row of the details page. Madara writes each as
 *   <div class="post-content_item"><div class="summary-heading">Status</div>
 *   <div class="summary-content">Completed</div></div>
 */
function fact(doc, labels) {
  for (const item of doc.select('.post-content_item, .post-status .post-content_item')) {
    const heading = item.selectOne('.summary-heading');
    if (!heading) continue;
    const text = heading.text.toLowerCase();
    for (const label of labels) {
      if (text.indexOf(label.toLowerCase()) === 0) {
        const value = item.selectOne('.summary-content');
        if (value && value.text) return value.text;
      }
    }
  }
  return '';
}

/** MadaraBase's status parsing, narrowed to Hoshi's four states. */
function statusOf(text) {
  const value = text.toLowerCase();
  if (/ongoing|publishing|en cours|em lançamento|devam|berjalan|en curso|releasing/.test(value)) {
    return 'ongoing';
  }
  if (/complete|completed|finished|concluído|tamamland|finalizado|terminé|selesai/.test(value)) {
    return 'completed';
  }
  if (/hiatus|hold|pausa|durduruldu/.test(value)) return 'hiatus';
  return 'unknown';
}

/** "Chapter 12", "Capítulo 12", "Bölüm 12" or ".../chapter-12/" -> 12. */
function chapterNumber(label, href) {
  const words = 'chapter|chap|ch|cap[ií]tulo|cap|b[öo]l[üu]m|episode|ep';
  let match = new RegExp('(?:' + words + ')[-_. ]*([0-9]+(?:[.,][0-9]+)?)', 'i').exec(label || '');
  if (!match) {
    match = new RegExp('(?:' + words + ')[-_. ]*([0-9]+(?:[.,][0-9]+)?)', 'i').exec(href || '');
  }
  if (!match) {
    // Nothing but a bare number, which many of these sites use.
    match = /^\s*([0-9]+(?:[.,][0-9]+)?)\s*$/.exec(label || '');
  }
  return match ? parseFloat(String(match[1]).replace(',', '.')) : undefined;
}

/** One <li class="wp-manga-chapter"> turned into a Hoshi unit. */
function unitOf(item) {
  const link = item.selectOne('a');
  if (!link) return null;
  const href = link.attr('href');
  // Chapters that have to be bought link to "#" until they are.
  if (!href || href.trim().indexOf('#') === 0 || href.trim().indexOf('javascript:') === 0) {
    return null;
  }
  const url = link.absUrl('href');
  if (!url) return null;

  const label = link.text;
  const unit = { id: url, title: label || 'Chapter' };
  const number = chapterNumber(label, href);
  if (number !== undefined && !isNaN(number)) unit.number = number;

  // Madara puts the date in a sibling cell, or in the alt text of a "new" flag.
  const dateEl =
    item.selectOne('.chapter-release-date i') ||
    item.selectOne('.chapter-release-date a') ||
    item.selectOne('.chapter-release-date');
  if (dateEl) {
    const when = publishedAt(dateEl.text);
    if (when) unit.publishedAt = when;
  }
  return unit;
}

/**
 * The WordPress post id of a title, which the admin-ajax chapter calls need.
 * MadaraBase reads it from [data-post-id]; sites that do not write that still
 * carry it in the body class WordPress puts there, as "postid-1646".
 */
function postIdOf(doc, html) {
  const marked = doc.selectOne('[data-post-id]');
  if (marked) {
    const id = marked.attr('data-post-id');
    if (id) return id;
  }
  const fromBody = /postid-(\d+)/.exec(html || '');
  return fromBody ? fromBody[1] : null;
}

/**
 * The chapters of a title. Kotlin picks between these with `chapterMode`:
 *   MangaPage             they are already in the details page
 *   MangaAjax             an empty POST to <manga>/ajax/chapters/ returns them
 *   AdminAjax             admin-ajax.php, action=manga_get_chapters
 *   AdminAjaxGetChapters  admin-ajax.php, action=wp-manga-get-chapters, which
 *                         answers JSON with the list inside
 */
async function fetchChapters(path, detailsDoc, detailsHtml) {
  let doc = detailsDoc;
  const referer = origin + '/' + path + '/';

  if (site.chapterMode === 'MangaAjax' || site.chapterMode === 'MangaAjaxPaginated') {
    const response = await http.post(origin + '/' + path + '/ajax/chapters/', {
      body: '',
      headers: { 'X-Requested-With': 'XMLHttpRequest', Referer: referer },
      allowErrors: true,
    });
    if (response.ok) doc = response.document();
  } else if (site.chapterMode === 'AdminAjax' || site.chapterMode === 'AdminAjaxGetChapters') {
    const postId = postIdOf(detailsDoc, detailsHtml);
    if (postId) {
      const getChapters = site.chapterMode === 'AdminAjaxGetChapters';
      const response = await http.post(origin + '/wp-admin/admin-ajax.php', {
        form: getChapters
          ? { action: 'wp-manga-get-chapters', manga_id: postId, offset: '0' }
          : { action: 'manga_get_chapters', manga: postId },
        headers: { 'X-Requested-With': 'XMLHttpRequest', Referer: referer },
        allowErrors: true,
      });
      if (response.ok) {
        if (getChapters) {
          // This one wraps the list in JSON: { data: { html: "<li>…" } }
          try {
            const body = response.json();
            const html = (body.data || {}).html;
            if (html) doc = parseHtml(html, origin);
          } catch (e) {
            log('Could not read the chapter list: ' + e.message);
          }
        } else {
          doc = response.document();
        }
      }
    }
  }

  const units = [];
  const seen = {};
  for (const item of doc.select('li.wp-manga-chapter')) {
    const unit = unitOf(item);
    if (unit && !seen[unit.id]) {
      seen[unit.id] = true;
      units.push(unit);
    }
  }
  // The site usually lists them newest first, so reversing is the base order.
  units.reverse();
  // Some of these sites put specials or the newest few out of order, so the
  // numbered ones are sorted and anything unnumbered keeps its place at the end.
  const numbered = units.filter(function (u) { return typeof u.number === 'number'; });
  const rest = units.filter(function (u) { return typeof u.number !== 'number'; });
  numbered.sort(function (a, b) { return a.number - b.number; });
  return numbered.concat(rest);
}

// ---------------------------------------------------------------------------
// Filters — Madara.kt's getFilterList() and addFilters()
// ---------------------------------------------------------------------------

const statusOptions = [
  { value: 'end', label: 'Completed' },
  { value: 'on-going', label: 'Ongoing' },
  { value: 'canceled', label: 'Canceled' },
  { value: 'on-hold', label: 'On Hold' },
  { value: 'upcoming', label: 'Upcoming' },
];

const orderOptions = [
  { value: '', label: 'Relevance' },
  { value: 'latest', label: 'Latest' },
  { value: 'alphabet', label: 'A-Z' },
  { value: 'rating', label: 'Rating' },
  { value: 'trending', label: 'Trending' },
  { value: 'views', label: 'Most Views' },
  { value: 'new-manga', label: 'New' },
];

const adultOptions = [
  { value: '', label: 'All' },
  { value: '0', label: 'None' },
  { value: '1', label: 'Only' },
];

/** Puts the chosen filters into the form, exactly as addFilters() does. */
function applyFilters(form, chosen) {
  // Index 0 is taken when the non-manga guard is on.
  let taxIndex = 0;

  const texts = [
    ['author', 'wp-manga-author'],
    ['artist', 'wp-manga-artist'],
    ['year', 'wp-manga-release'],
  ];
  for (const pair of texts) {
    const value = (chosen[pair[0]] || [])[0];
    if (value) {
      form['vars[tax_query][' + taxIndex + '][taxonomy]'] = pair[1];
      form['vars[tax_query][' + taxIndex + '][field]'] = 'name';
      form['vars[tax_query][' + taxIndex + '][terms]'] = value;
      taxIndex++;
    }
  }

  const statuses = chosen.status || [];
  if (statuses.length) {
    form['vars[meta_query][status][key]'] = '_wp_manga_status';
    form['vars[meta_query][status][compare]'] = 'IN';
    statuses.forEach(function (value, i) {
      form['vars[meta_query][status][value][' + i + ']'] = value;
    });
  }

  switch ((chosen.order || [])[0]) {
    case 'latest':
      sortBy(form, '_latest_update');
      break;
    case 'alphabet':
      form['vars[orderby]'] = 'post_title';
      form['vars[order]'] = 'ASC';
      break;
    case 'rating':
      form['vars[meta_query][query_average_reviews][key]'] = '_manga_avarage_reviews';
      form['vars[meta_query][query_average_reviews][compare]'] = 'EXISTS';
      form['vars[meta_query][query_total_reviews][key]'] = '_manga_total_votes';
      form['vars[meta_query][query_total_reviews][compare]'] = 'EXISTS';
      form['vars[orderby][query_average_reviews]'] = 'DESC';
      form['vars[orderby][query_total_reviews]'] = 'DESC';
      break;
    case 'trending':
      sortBy(form, '_wp_manga_week_views_value');
      break;
    case 'views':
      sortBy(form, '_wp_manga_views');
      break;
    case 'new-manga':
      form['vars[orderby]'] = 'date';
      form['vars[order]'] = 'DESC';
      break;
    default:
      break;
  }

  // manga_adult_content holds "yes" on adult titles and is missing on the rest.
  switch ((chosen.adult || [])[0]) {
    case '0':
      form['vars[meta_query][adult][relation]'] = 'OR';
      form['vars[meta_query][adult][0][key]'] = 'manga_adult_content';
      form['vars[meta_query][adult][0][compare]'] = 'NOT EXISTS';
      form['vars[meta_query][adult][1][key]'] = 'manga_adult_content';
      form['vars[meta_query][adult][1][value]'] = 'yes';
      form['vars[meta_query][adult][1][compare]'] = 'NOT LIKE';
      break;
    case '1':
      form['vars[meta_query][adult][key]'] = 'manga_adult_content';
      form['vars[meta_query][adult][value]'] = 'yes';
      form['vars[meta_query][adult][compare]'] = 'LIKE';
      break;
    default:
      break;
  }

  const genres = chosen.genre || [];
  if (genres.length) {
    if ((chosen.genreCondition || [])[0] === '1') {
      form['vars[tax_query][' + taxIndex + '][operator]'] = 'AND';
    }
    form['vars[tax_query][' + taxIndex + '][taxonomy]'] = 'wp-manga-genre';
    form['vars[tax_query][' + taxIndex + '][field]'] = 'slug';
    genres.forEach(function (slug, i) {
      form['vars[tax_query][' + taxIndex + '][terms][' + i + ']'] = slug;
    });
  }
}

/**
 * The genres the site knows. Kotlin reads them from `div.genres` of the archive
 * page; sites that do not render that block list them in their navigation menu
 * instead, so both places are tried.
 */
async function fetchGenres() {
  try {
    const doc = (await http.get(base + '/' + site.mangaSubString + '/')).document();
    const options = [];
    const seen = {};
    const selectors = [
      (site.filterGenresSelector || 'div.genres') + " a[href*='/" + site.genreDirectory + "/']",
      "a[href*='/" + site.genreDirectory + "/']",
      'li.menu-item-object-wp-manga-genre a',
    ];
    for (const selector of selectors) {
      for (const link of doc.select(selector)) {
        const href = link.attr('href') || '';
        const match = /\/([^/?#]+)\/?$/.exec(href.replace(/\/$/, ''));
        const name = link.text;
        if (!match || !name || seen[match[1]]) continue;
        seen[match[1]] = true;
        options.push({ value: match[1], label: name });
      }
      if (options.length) break;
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
    const form = archiveForm(page);
    sortBy(form, listing === 'popular' ? '_wp_manga_views' : '_latest_update');
    const entries = await archive(form);
    // Kotlin: MangasPage(mangas, mangas.size == pageSize)
    return { entries: entries, hasNextPage: entries.length === pageSize };
  },

  filters: async function () {
    const genres = await fetchGenres();
    const filters = [
      { key: 'author', title: 'Author', kind: 'text' },
      { key: 'artist', title: 'Artist', kind: 'text' },
      { key: 'year', title: 'Year of release', kind: 'text' },
      { key: 'status', title: 'Status', kind: 'many', options: statusOptions },
      { key: 'order', title: 'Order by', kind: 'one', options: orderOptions },
      { key: 'adult', title: 'Adult content', kind: 'one', options: adultOptions },
    ];
    if (genres.length) {
      filters.push({
        key: 'genreCondition',
        title: 'Genre condition',
        kind: 'one',
        options: [
          { value: '', label: 'Any of them' },
          { value: '1', label: 'All of them' },
        ],
      });
      filters.push({ key: 'genre', title: 'Genres', kind: 'many', options: genres });
    }
    return filters;
  },

  search: async function ({ query, page, filters }) {
    const chosen = filters || {};
    const text = (query || '').trim();

    const form = archiveForm(page);
    applyFilters(form, chosen);
    if (text) form['vars[s]'] = text;

    if (!text) {
      const entries = await archive(form);
      return { entries: entries, hasNextPage: entries.length === pageSize };
    }

    // WordPress's own search ignores alternative names, which WP Manga keeps in
    // post meta, so Kotlin asks twice and merges the two answers.
    const byAltName = archiveForm(page);
    applyFilters(byAltName, chosen);
    byAltName['vars[meta_query][alternative][key]'] = '_wp_manga_alternative';
    byAltName['vars[meta_query][alternative][value]'] = text;
    byAltName['vars[meta_query][alternative][compare]'] = 'LIKE';

    const both = await Promise.all([archive(form), archive(byAltName)]);
    const byTitle = both[0];
    const byAlt = both[1];

    const entries = [];
    const seen = {};
    for (const e of byTitle.concat(byAlt)) {
      if (!seen[e.id]) {
        seen[e.id] = true;
        entries.push(e);
      }
    }
    return {
      entries: entries,
      hasNextPage: byTitle.length === pageSize || byAlt.length === pageSize,
    };
  },

  details: async function ({ id }) {
    const response = await http.get(origin + '/' + id + '/');
    const doc = response.document();

    // MadaraBase: mangaDetailsSelectorTitle, …Thumbnail, …Genre, …Description.
    let titleEl = null;
    for (const selector of (site.titleSelectors || [])) {
      titleEl = doc.selectOne(selector);
      if (titleEl && titleEl.text) break;
    }

    let cover = null;
    for (const selector of (site.thumbnailSelectors || [])) {
      const img = doc.selectOne(selector);
      if (img) {
        cover = img.attr('data-src') || img.attr('data-lazy-src') || img.absUrl('src');
        if (cover) break;
      }
    }

    const genres = [];
    for (const link of doc.select(site.genreSelector)) {
      const name = link.text;
      if (name && genres.indexOf(name) < 0) genres.push(name);
    }

    let descEl = null;
    for (const selector of (site.descriptionSelectors || [])) {
      descEl = doc.selectOne(selector);
      if (descEl && descEl.text) break;
    }
    let description = descEl ? descEl.text : undefined;
    if (description) {
      description = description.replace(/^A brief description[^:]*:\s*/i, '');
    }

    let author = fact(doc, ['Author', 'Autor', 'Yazar', 'Auteur', 'Penulis']);
    if (!author) {
      const names = [];
      for (const link of doc.select('.author-content a, .manga-authors a')) {
        const name = link.text;
        if (name && names.indexOf(name) < 0) names.push(name);
      }
      author = names.join(', ');
    }

    let statusText = '';
    for (const selector of (site.statusSelectors || [])) {
      const el = doc.selectOne(selector);
      if (el && el.text) {
        statusText = el.text;
        break;
      }
    }
    if (!statusText) statusText = fact(doc, ['Status', 'Estado', 'Durum', 'Statut']);

    return {
      id: id,
      type: 'manga',
      title: titleEl ? titleEl.text : id,
      cover: cover ? { url: cover, headers: fileHeaders } : undefined,
      description: description || undefined,
      author: author || undefined,
      genres: genres.length ? genres : undefined,
      status: statusOf(statusText),
      webUrl: origin + '/' + id + '/',
      units: await fetchChapters(id, doc, response.text),
    };
  },

  pages: async function ({ id }) {
    const doc = (await http.get(id)).document();
    // The CDN checks where the request came from, and the chapter's own page is
    // a better answer than the home page.
    const pageHeaders = { Referer: id };
    const files = [];
    // pageListParseSelector wraps each page; the image inside is lazy-loaded,
    // and its src often has stray whitespace around it.
    // A selector the parser does not understand throws, so one bad override
    // must not take the whole chapter down with it.
    let images = [];
    try {
      images = doc.select(site.pageSelector);
    } catch (e) {
      log('The page selector was refused: ' + e.message);
    }
    if (!images.length) images = doc.select('div.page-break img, .reading-content img');
    for (const image of images) {
      // Madara writes its page images as src=" https://…" with a leading space,
      // and a lazy-loading plugin may leave data-src empty rather than absent.
      const candidates = [
        image.attr('data-src'),
        image.attr('data-lazy-src'),
        image.attr('src'),
        image.attr('srcset'),
      ];
      let clean = '';
      for (const candidate of candidates) {
        // Trim before splitting: a srcset is "url 1x, url 2x", but a src with a
        // leading space would otherwise split into an empty first piece.
        const value = String(candidate || '').trim().split(/[\s,]+/)[0];
        if (value) {
          clean = value;
          break;
        }
      }
      if (clean) files.push({ url: clean, headers: pageHeaders });
    }
    if (!files.length) throw new Error('Could not find the pages of this chapter.');
    return files;
  },

  locate: function ({ url }) {
    const match = new RegExp(
      '^https?://[^/]*' + site.hostPattern + '/([^/?#]+)/([^/?#]+)',
    ).exec(url || '');
    return match ? { id: match[1] + '/' + match[2], type: 'manga' } : null;
  },
});
