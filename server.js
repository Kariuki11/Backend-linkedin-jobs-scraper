// server.js
require('dotenv').config();
const express = require('express');
const { ApifyClient } = require('apify-client');

const app = express();
app.use(express.json());

const APIFY_TOKEN = process.env.APIFY_TOKEN;
if (!APIFY_TOKEN) {
  console.error('Missing APIFY_TOKEN in .env file');
  process.exit(1);
}

const client = new ApifyClient({ token: APIFY_TOKEN });

app.get('/api/jobs', async (req, res) => {
  const title = req.query.title || 'software engineer';
  const location = req.query.location || 'Nairobi, Kenya';
  const rows = Math.min(parseInt(req.query.rows || '50', 10), 1000);

  const input = {
    title,
    location,
    rows,
    proxy: { useApifyProxy: true }, // required for LinkedIn scraping
  };

  try {
    const run = await client
      .actor('bebity~linkedin-jobs-scraper') // Correct format with "~"
      .call(input, { waitSecs: 180 });

    if (!run || !run.defaultDatasetId) {
      return res.status(500).json({ error: 'Actor did not produce a dataset' });
    }

    const dataset = client.dataset(run.defaultDatasetId);
    const { items } = await dataset.listItems({ limit: rows });

    return res.json(items);
  } catch (err) {
    console.error('Error running actor:', err);
    return res.status(500).json({ error: err.message || 'Actor run failed' });
  }
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () =>
  console.log(`Server running on http://localhost:${PORT}`)
);
