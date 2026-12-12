require("dotenv").config();

const mysql = require("mysql2");
const fs = require("fs");
const path = require("path");

const db = mysql.createConnection({
  host: process.env.MYSQLHOST,
  user: process.env.MYSQLUSER,
  password: process.env.MYSQLPASSWORD,
  database: process.env.MYSQLDATABASE,
  port: Number(process.env.MYSQLPORT || 4000),
  ssl: {
    ca: fs.readFileSync(path.join(__dirname, "certs", "isrgrootx1.pem"))
  }
});

db.connect(err => {
  if (err) {
    console.error("Database connection failed:", err.message);
  } else {
    console.log("Connected to TiDB Cloud!");
  }
});

db.on("error", err => {
  console.error("Database connection error:", err.code || err.message);
});

module.exports = db;