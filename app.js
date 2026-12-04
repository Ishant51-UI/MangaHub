// ======================================
// 1. IMPORTS & APP SETUP
// ======================================

require("dotenv").config();

const express = require("express");
const path = require("path");
const db = require("./db");
const { clerkMiddleware, getAuth } = require("@clerk/express");

const app = express();
const port = process.env.PORT || 8000;

const watchlists = {};
const mangaViews = {
  "cong-moshi-jueqi": 1,
  "wu-lian-dianfeng": 1,
  "jujutsu-kaisen": 1,
  "the-swordman": 1
};


// ======================================
// 2. MIDDLEWARE (Static files BEFORE Clerk)
// ======================================

app.use(express.static(path.join(__dirname, "public")));
app.use(express.urlencoded({ extended: true }));
app.use(express.json());
app.use(clerkMiddleware());


// ======================================
// 3. VIEW COUNTER ROUTES
// ======================================

app.post('/increment-view', (req, res) => {
  const { mangaId } = req.body;

  const query = `
    UPDATE manga
    SET views = views + 1
    WHERE slug = ?
  `;

  db.query(query, [mangaId], (err) => {
    if (err) return res.status(500).json(err);

    db.query(
      'SELECT views FROM manga WHERE slug = ?',
      [mangaId],
      (err, results) => {
        if (err) return res.status(500).json(err);

        res.json({
          success: true,
          views: results[0].views
        });
      }
    );
  });
});

app.get('/views/:id', (req, res) => {
  const mangaId = req.params.id;

  db.query(
    'SELECT views FROM manga WHERE slug = ?',
    [mangaId],
    (err, results) => {
      if (err) return res.status(500).json(err);

      res.json({
        views: results.length ? results[0].views : 0
      });
    }
  );
});


// ======================================
// 4. MANGA & CHAPTER API ROUTES
// ======================================

app.get('/api/manga/:slug', (req, res) => {
  const slug = req.params.slug;

  db.query(
    'SELECT * FROM manga WHERE slug = ?',
    [slug],
    (err, mangaResults) => {
      if (err) return res.status(500).json(err);

      if (mangaResults.length === 0) {
        return res.status(404).json({ message: 'Manga not found' });
      }

      const manga = mangaResults[0];

      db.query(
        'SELECT * FROM chapters WHERE manga_id = ? ORDER BY chapter_number ASC',
        [manga.id],
        (err, chapterResults) => {
          if (err) return res.status(500).json(err);

          res.json({
            manga,
            chapters: chapterResults
          });
        }
      );
    }
  );
});

app.get('/api/manga/:slug/chapter/:chapterNumber', (req, res) => {
  const { slug, chapterNumber } = req.params;

  const query = `
    SELECT chapters.id AS chapterId, manga.title
    FROM manga
    JOIN chapters ON manga.id = chapters.manga_id
    WHERE manga.slug = ? AND chapters.chapter_number = ?
  `;

  db.query(query, [slug, chapterNumber], (err, results) => {
    if (err) return res.status(500).json(err);

    if (results.length === 0) {
      return res.status(404).json({ message: 'Chapter not found' });
    }

    const chapterId = results[0].chapterId;
    const title = results[0].title;

    db.query(
      'SELECT * FROM pages WHERE chapter_id = ? ORDER BY page_number ASC',
      [chapterId],
      (err, pages) => {
        if (err) return res.status(500).json(err);

        res.json({
          title,
          chapter: chapterNumber,
          pages
        });
      }
    );
  });
});


// ======================================
// 5. WATCHLIST ROUTES (PROTECTED)
// ======================================

app.post('/save-manga', (req, res) => {
  const { isAuthenticated, userId } = getAuth(req);

  if (!isAuthenticated) {
    return res.status(401).json({ message: 'Please login first' });
  }

  if (!watchlists[userId]) {
    watchlists[userId] = [];
  }

  const alreadyExists = watchlists[userId].some(
    manga => manga.title === req.body.title
  );

  if (alreadyExists) {
    return res.json({ message: 'Manga already in your list' });
  }

  watchlists[userId].push(req.body);

  res.json({ message: 'Manga added to your list' });
});

app.get('/watchlist-data', (req, res) => {
  const { isAuthenticated, userId } = getAuth(req);

  if (!isAuthenticated) {
    return res.json([]);
  }

  res.json(watchlists[userId] || []);
});


// ======================================
// 6. PAGE & AUTH HELPER ROUTES
// ======================================

// app.get("/logout", (req, res, next) => {
//   req.logout(function (err) {
//     if (err) return next(err);
//     res.redirect("/");
//   });
// });

app.get("/", (req, res) => {
  res.sendFile(path.join(__dirname, "public", "home.html"));
});

// app.get("/interior", ensureAuthenticated, (req, res) => {
//   res.redirect("/");
// });

function ensureAuthenticated(req, res, next) {
  const { isAuthenticated } = getAuth(req);

  if (isAuthenticated) {
    return next();
  }

  return res.redirect("/");
}

app.get("/error", (req, res) => {
  res.send("Login Failed. Please try again.");
});


// ======================================
// 7. START SERVER
// ======================================

app.listen(port, () => {
  console.log(`App running at http://localhost:${port}`);
});