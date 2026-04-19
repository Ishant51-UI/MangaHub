// const express = require("express");
// const session = require("express-session");
// const passport = require("passport");
// const WebAppStrategy = require("ibmcloud-appid").WebAppStrategy;

// const app = express();
// const port = 8000;

// // Middleware
// app.use(express.urlencoded({ extended: true }));
// app.use(express.static("public")); // Serve static files like dashboard.html
// app.use(
//   session({
//     secret: "a-very-secret-string-for-your-session",
//     resave: false,
//     saveUninitialized: true,
//   })
// );
// app.use(passport.initialize());
// app.use(passport.session());

// // IBM App ID setup
// passport.use(
//   new WebAppStrategy({
//     tenantId: "6101d379-2e7c-491c-bfcb-6b7e34bf7ae7",
//     clientId: "d7457810-6bc8-401e-94b2-3655f41531c2",
//     secret: "NGM4NjY3OGMtYjhiNy00Zjc2LWJhYmUtZGFlYjEwYzVmYmVk",
//     oauthServerUrl:
//       "https://au-syd.appid.cloud.ibm.com/oauth/v4/6101d379-2e7c-491c-bfcb-6b7e34bf7ae7",
//     redirectUri: "http://localhost:8000/appid/callback",
//   })
// );

// passport.serializeUser((user, cb) => cb(null, user));
// passport.deserializeUser((user, cb) => cb(null, user));

// // Auth middleware
// function ensureAuthenticated(req, res, next) {
//   if (req.isAuthenticated()) return next();
//   res.redirect("/login");
// }

// // Routes
// app.get("/login", passport.authenticate(WebAppStrategy.STRATEGY_NAME));

// app.get(
//   "/appid/callback",
//   passport.authenticate(WebAppStrategy.STRATEGY_NAME, {
//     failureRedirect: "/error",
//   }),
//   (req, res) => {
//     console.log("✅ Authenticated user:", req.user);
//     res.redirect("/"); // You can change this to /dashboard.html if needed
//   }
// );

// app.get("/logout", (req, res, next) => {
//   req.logout(function (err) {
//     if (err) return next(err);
//     res.redirect("/");
//   });
// });

// app.get("/", (req, res) => {
//   const styles = `
//     <style>
//       body {
//         font-family: 'Segoe UI', sans-serif;
//         background: #f0f0f0;
//         margin: 0;
//         padding: 0;
//         text-align: center;
//       }
//       .container {
//         max-width: 800px;
//         margin: 40px auto;
//         padding: 20px;
//         background: white;
//         border-radius: 10px;
//         box-shadow: 0 0 10px rgba(0,0,0,0.1);
//       }
//       .logo {
//         width: 100px;
//         margin-bottom: 10px;
//       }
//       h1 {
//         margin-top: 0;
//       }
//       a {
//         color: #0077cc;
//         text-decoration: none;
//       }
//     </style>
//   `;

//   let bodyContent = `<div class="container">`;
//   bodyContent += `<img src="https://encrypted-tbn0.gstatic.com/images?q=tbn:ANd9GcStArM8JwPbeYQOrKYBmTw5gvRdC6kU2nlmMw&s" alt="Interior Design Logo" class="logo">`;
//   bodyContent += `<h1>Interior Design</h1>`;

//   if (req.isAuthenticated()) {
//     bodyContent += `<p>Welcome, ${req.user.name}! <a href="/interior">Interior Page</a> | <a href="/logout">Logout</a></p>`;
//   } else {
//     bodyContent += `<p><a href="/login">Login</a></p>`;
//   }

//   bodyContent += `</div>`;
//   res.send(
//     `<!DOCTYPE html><html><head><title>Interior Design</title>${styles}</head><body>${bodyContent}</body></html>`
//   );
// });

// app.get("/interior", ensureAuthenticated, (req, res) => {
//   res.send(`
//     <!DOCTYPE html>
//     <html lang="en">
//     <head>
//       <meta charset="UTF-8" />
//       <meta name="viewport" content="width=device-width, initial-scale=1.0"/>
//       <title>Interior Harmony</title>
//       <style>
//         body {
//           margin: 0;
//           font-family: 'Segoe UI', sans-serif;
//           background-color: #f5f5f5;
//           color: #333;
//         }
//         header {
//           background-image: url('https://i.ibb.co/3WvZkqP/interior-hero.jpg');
//           background-size: cover;
//           background-position: center;
//           height: 60vh;
//           display: flex;
//           align-items: center;
//           justify-content: center;
//           color: white;
//           text-shadow: 0 0 10px rgba(0,0,0,0.6);
//         }
//         header h1 {
//           font-size: 3em;
//           margin: 0;
//         }
//         .section {
//           padding: 40px 20px;
//           max-width: 1000px;
//           margin: auto;
//         }
//         .section h2 {
//           text-align: center;
//           margin-bottom: 20px;
//           font-size: 2em;
//           color: #444;
//         }
//         .services {
//           display: flex;
//           flex-wrap: wrap;
//           gap: 20px;
//           justify-content: center;
//         }
//         .service {
//           background: white;
//           padding: 20px;
//           border-radius: 8px;
//           box-shadow: 0 2px 8px rgba(0,0,0,0.1);
//           width: 280px;
//           text-align: center;
//         }
//         .gallery {
//           display: grid;
//           grid-template-columns: repeat(auto-fit, minmax(250px, 1fr));
//           gap: 20px;
//         }
//         .gallery img {
//           width: 100%;
//           border-radius: 8px;
//           box-shadow: 0 2px 8px rgba(0,0,0,0.1);
//         }
//         footer {
//           text-align: center;
//           padding: 20px;
//           background: #222;
//           color: white;
//         }
//         a {
//           color: #0077cc;
//           text-decoration: none;
//         }
//       </style>
//     </head>
//     <body>

//     <header>
//       <h1>Interior Harmony</h1>
//     </header>

//     <section class="section">
//       <h2>Our Services</h2>
//       <div class="services">
//         <div class="service">
//           <h3>Residential Design</h3>
//           <p>Transform your home into a sanctuary of style and comfort.</p>
//         </div>
//         <div class="service">
//           <h3>Commercial Spaces</h3>
//           <p>Elegant and functional interiors for offices, cafes, and retail.</p>
//         </div>
//         <div class="service">
//           <h3>Custom Furniture</h3>
//           <p>Handcrafted pieces tailored to your space and personality.</p>
//         </div>
//       </div>
//     </section>

//     <section class="section">
//       <h2>Gallery</h2>
//       <div class="gallery">
//         <img src="https://i.ibb.co/0JmJ3gY/livingroom.jpg" alt="Living Room">
//         <img src="https://i.ibb.co/BzRZf9N/office.jpg" alt="Office Design">
//         <img src="https://i.ibb.co/7Kh3P4K/kitchen.jpg" alt="Kitchen Interior">
//         <img src="https://i.ibb.co/dmWmzQF/bedroom.jpg" alt="Bedroom">
//       </div>
//     </section>

//     <footer>
//       <p>&copy; 2025 Interior Harmony. All Rights Reserved.</p>
//       <p><a href="/">Back to Home</a></p>
//     </footer>

//     </body>
//     </html>
//   `); 
// });

// app.get("/error", (req, res) => {
//   res.send("Login Failed. Please try again.");
// });

// app.listen(port, () => {
//   console.log(`App running at http://localhost:${port}`);
// });
const express = require("express");


const app = express();
const port = 8000;
const watchlists = {};
const session = require("express-session");
const passport = require("passport");
const path = require("path");
const WebAppStrategy = require("ibmcloud-appid").WebAppStrategy;
const db = require('./db');
const config = require('./config');
const mangaViews = {
  "cong-moshi-jueqi": 1,
  "wu-lian-dianfeng": 1,
  "jujutsu-kaisen": 1,
  "the-swordman": 1
};
app.use(express.urlencoded({ extended: true }));
app.use(express.static("public"));
app.use(express.json());
app.use(
  session({
    secret: "a-very-secret-string-for-your-session",
    resave: false,
    saveUninitialized: true,
  })
);

app.use(passport.initialize());
app.use(passport.session());

// passport.use(
//   new WebAppStrategy({
//     tenantId: "6101d379-2e7c-491c-bfcb-6b7e34bf7ae7",
//     clientId: "d7457810-6bc8-401e-94b2-3655f41531c2",
//     secret: "NGM4NjY3OGMtYjhiNy00Zjc2LWJhYmUtZGFlYjEwYzVmYmVk",
//     oauthServerUrl:
//       "https://au-syd.appid.cloud.ibm.com/oauth/v4/6101d379-2e7c-491c-bfcb-6b7e34bf7ae7",
//     redirectUri: "http://localhost:8000/appid/callback",
//   })
// );
passport.use(
  new WebAppStrategy({
    tenantId: config.tenantId,
    clientId: config.clientId,
    secret: config.secret,
    oauthServerUrl: config.oauthServerUrl,
    redirectUri: "http://localhost:8000/appid/callback",
  })
);

passport.serializeUser((user, cb) => cb(null, user));
passport.deserializeUser((user, cb) => cb(null, user));

function ensureAuthenticated(req, res, next) {
  if (req.isAuthenticated()) return next();
  res.redirect("/login");
}

app.get("/login", passport.authenticate(WebAppStrategy.STRATEGY_NAME));

app.get(
  "/appid/callback",
  passport.authenticate(WebAppStrategy.STRATEGY_NAME, {
    failureRedirect: "/error",
  }),
  (req, res) => {
    res.redirect("/");
  }
);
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
app.post('/save-manga', (req, res) => {
  if (!req.isAuthenticated()) {
    return res.status(401).json({ message: 'Please login first' });
  }

  const userId = req.user.id || req.user.sub || req.user.email;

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
  if (!req.isAuthenticated()) {
    return res.json([]);
  }

  const userId = req.user.id || req.user.sub || req.user.email;
  res.json(watchlists[userId] || []);
});
app.get("/logout", (req, res, next) => {
  req.logout(function (err) {
    if (err) return next(err);
    res.redirect("/");
  });
});
app.get("/auth-status", (req, res) => {
  res.json({
    loggedIn: req.isAuthenticated()
  });
});

app.get("/", (req, res) => {
  res.sendFile(path.join(__dirname, "public", "home.html"));
});

app.get("/interior", ensureAuthenticated, (req, res) => {
  res.redirect("/");
});

app.get("/error", (req, res) => {
  res.send("Login Failed. Please try again.");
});

app.listen(port, () => {
  console.log(`App running at http://localhost:${port}`);
});