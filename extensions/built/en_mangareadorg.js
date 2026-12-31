/// <reference path="../../hoshi.d.ts" />

// MangaRead.org — ported from Keiyoushi's "madara" theme
// (lib-multisrc/madara: Madara.kt, MadaraBase.kt, Filters.kt) with the settings
// from src/en/mangareadorg: baseUrl and `theme = "madara"`, no overrides.
//
// Madara is a WordPress plugin, and the theme does NOT page through
// /manga/page/2/. It posts to WordPress's admin-ajax.php with
// `action=madara_load_more`, which is what makes paging, sorting and filtering
// work at all — scraping the archive pages gives page 1 over and over.
//
// How the Kotlin source maps onto Hoshi:
//
//   getPopularMangaList()  -> browse({ listing: 'popular' })  sort _wp_manga_views
//   getLatestMangaList()   -> browse({ listing: 'latest' })   sort _latest_update
//   getSearchMangaList()   -> search()   vars[s], plus a second pass over
//                             alternative names, merged and de-duplicated
//   getFilterList()        -> filters()
//   getMangaUpdate()       -> details()
//   getPageList()          -> pages()
//   getMangaByUrl()        -> locate()

const base = 'https://www.mangaread.org';
const pageSize = 25; // Madara.kt: pageSize
const ajaxTemplate = 'madara-core/content/content-archive';
// WordPress serves the covers itself and wants to see the page they are on.
const fileHeaders = { Referer: base + '/' };

// ---------------------------------------------------------------------------
// The admin-ajax archive
// ---------------------------------------------------------------------------

/** The form fields every madara_load_more call sends. `page` is 0-based. */
function archiveForm(page) {
  return {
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
}

/** Kotlin's FormBody.Builder.sort(): order by a numeric post meta field. */
function sortBy(form, key) {
  form['vars[orderby]'] = 'meta_value_num';
  form['vars[meta_key]'] = key;
  form['vars[order]'] = 'DESC';
}

async function archive(form) {
  const response = await http.post(base + '/wp-admin/admin-ajax.php', {
    form: form,
    headers: { 'X-Requested-With': 'XMLHttpRequest', Referer: base + '/' },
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
  const link = card.selectOne('a[href*="/manga/"]');
  if (!link) return null;
  const href = link.attr('href') || '';
  const match = /\/manga\/([^/?#]+)/.exec(href);
  if (!match) return null;

  let title = (link.attr('title') || '').trim();
  if (!title) {
    const titleEl = card.selectOne('.post-title');
    title = titleEl ? titleEl.text : '';
  }
  if (!title) return null;

  const img = card.selectOne('img');
  const cover = img ? img.attr('data-src') || img.absUrl('src') : null;

  const result = { id: 'manga/' + match[1], type: 'manga', title: title };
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
// Details
// ---------------------------------------------------------------------------

/**
 * The value of a labelled row of the details page. Madara writes each as
 *   <div class="post-content_item"><div class="summary-heading">Status</div>
 *   <div class="summary-content">Completed</div></div>
 */
function fact(doc, label) {
  const wanted = label.toLowerCase();
  for (const item of doc.select('.post-content_item, .post-status .post-content_item')) {
    const heading = item.selectOne('.summary-heading');
    if (heading && heading.text.toLowerCase().indexOf(wanted) === 0) {
      const value = item.selectOne('.summary-content');
      if (value) return value.text;
    }
  }
  return '';
}

/** MadaraBase's status parsing, narrowed to Hoshi's four states. */
function statusOf(text) {
  const value = text.toLowerCase();
  if (value.indexOf('ongoing') >= 0 || value.indexOf('publishing') >= 0) return 'ongoing';
  if (value.indexOf('complete') >= 0) return 'completed';
  if (value.indexOf('hiatus') >= 0 || value.indexOf('hold') >= 0) return 'hiatus';
  return 'unknown';
}

/**
 * This site writes its dates as "29.05.2020", day first. Hoshi reads a date
 * "as the site writes it", but a dotted date is ambiguous, so the day-first
 * ones are turned into ISO. Anything else ("3 days ago", "Apr 30, 2026") is
 * handed over untouched for Hoshi to read.
 */
function publishedAt(text) {
  const clean = String(text || '').trim();
  if (!clean) return undefined;
  const match = /^(\d{1,2})[.\/](\d{1,2})[.\/](\d{4})$/.exec(clean);
  if (!match) return clean;
  const day = match[1].length === 1 ? '0' + match[1] : match[1];
  const month = match[2].length === 1 ? '0' + match[2] : match[2];
  return match[3] + '-' + month + '-' + day;
}

/** "Chapter 12" or ".../chapter-12/" -> 12. */
function chapterNumber(label, href) {
  let match = /chapter[-_ ]?([0-9]+(?:\.[0-9]+)?)/i.exec(label || '');
  if (!match) match = /chapter[-_ ]?([0-9]+(?:\.[0-9]+)?)/i.exec(href || '');
  return match ? parseFloat(match[1]) : undefined;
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
  let taxIndex = 0;

  // Kotlin's three TextFilters, each a WordPress taxonomy lookup by name.
  const texts = [
    ['author', 'wp-manga-author'],
    ['artist', 'wp-manga-artist'],
    ['year', 'wp-manga-release'],
  ];
  for (const [key, taxonomy] of texts) {
    const value = (chosen[key] || [])[0];
    if (value) {
      form['vars[tax_query][' + taxIndex + '][taxonomy]'] = taxonomy;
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
    // "All of them" rather than "any of them", when asked for.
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
 * page, which this site does not render; it lists them in its navigation menu
 * instead, under /genres/<slug>/.
 */
async function fetchGenres() {
  try {
    const doc = (await http.get(base + '/manga/')).document();
    const options = [];
    const seen = {};
    for (const link of doc.select('li.menu-item-object-wp-manga-genre a')) {
      const href = link.attr('href') || '';
      const match = /\/genres\/([^/?#]+)/.exec(href);
      const name = link.text;
      if (!match || !name || seen[match[1]]) continue;
      seen[match[1]] = true;
      options.push({ value: match[1], label: name });
    }
    return options;
  } catch (e) {
    log('MangaRead genres could not be read: ' + e.message);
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

    const [byTitle, byAlt] = await Promise.all([archive(form), archive(byAltName)]);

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
    const doc = (await http.get(base + '/' + id + '/')).document();

    // MadaraBase: mangaDetailsSelectorTitle, …Thumbnail, …Genre, …Description.
    const titleEl =
      doc.selectOne('div.post-title h1') ||
      doc.selectOne('div.post-title h3') ||
      doc.selectOne('#manga-title > h1');
    const coverEl = doc.selectOne('div.summary_image img');
    const cover = coverEl ? coverEl.attr('data-src') || coverEl.absUrl('src') : null;

    const genres = [];
    for (const link of doc.select('div.genres-content a')) {
      const name = link.text;
      if (name && genres.indexOf(name) < 0) genres.push(name);
    }

    const descEl =
      doc.selectOne('div.description-summary div.summary__content') ||
      doc.selectOne('div.summary_content div.manga-excerpt');
    let description = descEl ? descEl.text : undefined;
    if (description) {
      // The site prefixes some of them with its own heading.
      description = description.replace(/^A brief description[^:]*:\s*/i, '');
    }

    let author = fact(doc, 'Author');
    if (!author) {
      const names = [];
      for (const link of doc.select('.author-content a, .manga-authors a')) {
        const name = link.text;
        if (name && names.indexOf(name) < 0) names.push(name);
      }
      author = names.join(', ');
    }

    // chapterListSelector(): li.wp-manga-chapter, newest first on the page.
    const units = [];
    const seen = {};
    for (const item of doc.select('li.wp-manga-chapter')) {
      const link = item.selectOne('a');
      if (!link) continue;
      const href = link.absUrl('href') || link.attr('href');
      if (!href || seen[href]) continue;
      seen[href] = true;

      const label = link.text;
      const unit = { id: href, title: label || href };
      const number = chapterNumber(label, href);
      if (number !== undefined && !isNaN(number)) unit.number = number;
      // Madara puts the date in a sibling cell of the row.
      const date = item.selectOne('.chapter-release-date i, .chapter-release-date a');
      if (date) unit.publishedAt = publishedAt(date.text);
      units.push(unit);
    }
    // Hoshi wants the first chapter first.
    units.reverse();

    return {
      id: id,
      type: 'manga',
      title: titleEl ? titleEl.text : id,
      cover: cover ? { url: cover, headers: fileHeaders } : undefined,
      description: description || undefined,
      author: author || undefined,
      genres: genres.length ? genres : undefined,
      status: statusOf(fact(doc, 'Status')),
      webUrl: base + '/' + id + '/',
      units: units,
    };
  },

  pages: async function ({ id }) {
    const doc = (await http.get(id)).document();
    const files = [];
    // pageListParseSelector wraps each page; the image inside is lazy-loaded,
    // and its src often has stray whitespace around it.
    let images = doc.select('div.page-break img, li.blocks-gallery-item img');
    if (!images.length) images = doc.select('.reading-content img');
    for (const image of images) {
      const url = image.attr('data-src') || image.attr('src');
      if (!url) continue;
      const clean = String(url).trim();
      if (clean) files.push({ url: clean, headers: fileHeaders });
    }
    if (!files.length) throw new Error('Could not find the pages of this chapter.');
    return files;
  },

  locate: function ({ url }) {
    const match = /^https?:\/\/(?:www\.)?mangaread\.org\/manga\/([^/?#]+)/.exec(url || '');
    return match ? { id: 'manga/' + match[1], type: 'manga' } : null;
  },
});
