const express = require('express');
const cors = require('cors');
const axios = require('axios');

const app = express();

app.use(cors());

app.use((req, res, next) => {
  console.log(`[${new Date().toISOString()}] ${req.method} ${req.url}`);
  next();
});

const PORT = process.env.PORT || 7000;
const HOST = process.env.RENDER_EXTERNAL_URL || process.env.ADDON_HOST || `http://localhost:${PORT}`;

const TMDB_KEY = '7b3df6ca1409f8b05ce8f12f6568becc';

// Curated from Filmibeat Malayalam OTT coverage (update as new OTT titles drop)
const OTT_TITLES = [
  'Orijinal',
  'Law and Order',
  'Melcow Pondicherry',
  'Valathu Vashathe Kallan',
  'Lokah Chapter One: Chandra'
];

const manifest = {
  id: 'org.malayalam.multisource.v1',
  version: '1.5.0',
  name: 'Malayalam Direct MultiStream',
  description: 'Malayalam movies, curated OTT releases, ratings, cast, and fast streams.',
  resources: ['catalog', 'meta', 'stream'],
  types: ['movie'],
  catalogs: [
    {
      type: 'movie',
      id: 'malayalam_recently_added',
      name: 'Latest Malayalam',
      extra: [{ name: 'skip' }]
    },
    {
      type: 'movie',
      id: 'malayalam_ott',
      name: 'Malayalam OTT Releases',
      extra: [{ name: 'skip' }]
    },
    {
      type: 'movie',
      id: 'malayalam_popular',
      name: 'Popular Malayalam (2020+ Rated)',
      extra: [{ name: 'skip' }]
    },
    {
      type: 'movie',
      id: 'malayalam_classics',
      name: 'Classic Malayalam',
      extra: [{ name: 'skip' }]
    }
  ]
};

app.get('/manifest.json', (req, res) => {
  res.json(manifest);
});

async function buildCuratedOttMetas(skip) {
  const pageTitles = OTT_TITLES.slice(skip, skip + 20);
  const metas = [];

  for (const title of pageTitles) {
    try {
      const searchRes = await axios.get(
        `https://api.themoviedb.org/3/search/movie?api_key=${TMDB_KEY}&query=${encodeURIComponent(title)}`,
        { timeout: 3000 }
      );
      const candidates = searchRes.data.results || [];
      const match =
        candidates.find(m => m.original_language === 'ml' && m.poster_path) ||
        candidates.find(m => m.original_language === 'ml') ||
        candidates[0];

      if (match) {
        const year = match.release_date ? match.release_date.split('-')[0] : '2026';
        metas.push({
          id: `tmdb:${match.id}`,
          type: 'movie',
          name: match.title || title,
          releaseInfo: year,
          poster: match.poster_path ? `https://image.tmdb.org/t/p/w500${match.poster_path}` : ''
        });
      }
    } catch (e) {
      console.log(`OTT lookup skipped for "${title}": ${e.message}`);
    }
  }

  return metas;
}

app.use('/catalog/movie/:id', async (req, res) => {
  const fullPath = req.params.id || '';

  let skip = 0;
  const skipMatch = req.url.match(/skip=(\d+)/);
  if (skipMatch) {
    skip = parseInt(skipMatch[1], 10);
  }

  if (fullPath.includes('malayalam_ott')) {
    const metas = await buildCuratedOttMetas(skip);
    return res.json({ metas });
  }

  const page = Math.floor(skip / 20) + 1;
  const today = new Date().toISOString().split('T')[0];

  try {
    let url = '';

    if (fullPath.includes('classics')) {
      url = `https://api.themoviedb.org/3/discover/movie?api_key=${TMDB_KEY}&with_original_language=ml&primary_release_date.lte=2012-12-31&with_runtime.gte=45&sort_by=popularity.desc&page=${page}`;
    } else if (fullPath.includes('popular')) {
      url = `https://api.themoviedb.org/3/discover/movie?api_key=${TMDB_KEY}&with_original_language=ml&primary_release_date.gte=2020-01-01&primary_release_date.lte=${today}&with_runtime.gte=45&sort_by=vote_average.desc&vote_count.gte=10&page=${page}`;
    } else {
      url = `https://api.themoviedb.org/3/discover/movie?api_key=${TMDB_KEY}&with_original_language=ml&primary_release_date.gte=2020-01-01&primary_release_date.lte=${today}&with_runtime.gte=45&sort_by=primary_release_date.desc&page=${page}`;
    }

    const response = await axios.get(url, { timeout: 5000 });
    const results = response.data.results || [];

    const formattedMetas = results.map(item => {
      const releaseDate = item.release_date ? new Date(item.release_date) : null;
      const releaseYear = releaseDate ? releaseDate.getFullYear().toString() : '2026';

      return {
        id: `tmdb:${item.id}`,
        type: 'movie',
        name: item.title,
        releaseInfo: releaseYear,
        poster: item.poster_path ? `https://image.tmdb.org/t/p/w500${item.poster_path}` : ''
      };
    });

    return res.json({ metas: formattedMetas });
  } catch (err) {
    console.error('TMDB Fetch Error:', err.message);
    return res.json({ metas: [] });
  }
});

app.use('/meta/movie/:id', async (req, res) => {
  const rawId = req.params.id || '';
  const tmdbId = rawId.replace('.json', '').replace('tmdb:', '');

  try {
    const tmdbRes = await axios.get(
      `https://api.themoviedb.org/3/movie/${tmdbId}?api_key=${TMDB_KEY}&append_to_response=credits`,
      { timeout: 4000 }
    );
    const movie = tmdbRes.data;

    const castMembers = movie.credits && movie.credits.cast
      ? movie.credits.cast.slice(0, 5).map(actor => actor.name)
      : [];

    res.json({
      meta: {
        id: `tmdb:${tmdbId}`,
        type: 'movie',
        name: movie.title,
        poster: movie.poster_path ? `https://image.tmdb.org/t/p/w500${movie.poster_path}` : '',
        background: movie.backdrop_path ? `https://image.tmdb.org/t/p/w1280${movie.backdrop_path}` : '',
        description: movie.overview,
        releaseInfo: movie.release_date ? movie.release_date.split('-')[0] : '',
        imdbRating: movie.vote_average ? movie.vote_average.toFixed(1) : 'N/A',
        cast: castMembers
      }
    });
  } catch (err) {
    res.json({
      meta: {
        id: `tmdb:${tmdbId}`,
        type: 'movie',
        name: 'Malayalam Movie',
        description: 'Malayalam feature film.'
      }
    });
  }
});

app.use('/stream/movie/:id', async (req, res) => {
  const rawId = req.params.id || '';
  const movieId = rawId.replace('.json', '');
  const streams = [];
  let movieTitle = movieId;

  try {
    let imdbId = movieId;

    if (movieId.startsWith('tmdb:')) {
      const tmdbId = movieId.replace('tmdb:', '');
      const tmdbRes = await axios.get(
        `https://api.themoviedb.org/3/movie/${tmdbId}?api_key=${TMDB_KEY}`,
        { timeout: 3000 }
      );
      if (tmdbRes.data) {
        if (tmdbRes.data.imdb_id) {
          imdbId = tmdbRes.data.imdb_id;
        }
        if (tmdbRes.data.title) {
          movieTitle = tmdbRes.data.title;
        }
      }
    }

    try {
      const hdhubUrl = `https://hdhub.thevolecitor.qzz.io/eyJ0b3Jib3giOiJ1bnNldCIsInF1YWxpdGllcyI6IjIxNjBwLDEwODBwLDcyMHAiLCJzb3J0IjoiZGVzYyJ9/stream/movie/${imdbId}.json`;
      const hdhubRes = await axios.get(hdhubUrl, { timeout: 2000 });
      if (hdhubRes.data && hdhubRes.data.streams && hdhubRes.data.streams.length > 0) {
        streams.push(...hdhubRes.data.streams);
      }
    } catch (e) {
      console.log('HDHub scraper query skipped/timed out.');
    }
  } catch (err) {
    console.error('Stream Handler Error:', err.message);
  }

  if (streams.length === 0) {
    streams.push({
      name: 'HDHub Search',
      title: 'Search Title on HDHub4u',
      externalUrl: `https://hdhub4u.ms/?s=${encodeURIComponent(movieTitle)}`
    });
  }

  streams.push({
    name: '11Tamil / TamilMV',
    title: 'Check Availability on 11Tamil (1TamilMV)',
    externalUrl: `https://www.1tamilmv.com.in/?s=${encodeURIComponent(movieTitle)}`
  });

  res.json({ streams });
});

app.listen(PORT, () => {
  console.log(`Malayalam Addon running on ${HOST}`);
  console.log(`Manifest URL: ${HOST}/manifest.json`);
});
