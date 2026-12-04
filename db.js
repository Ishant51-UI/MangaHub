require("dotenv").config();

const mysql = require("mysql2");
const fs = require("fs");
console.log("MYSQLHOST:", process.env.MYSQLHOST);
console.log("MYSQLDATABASE:", process.env.MYSQLDATABASE);
console.log("MYSQLPORT:", process.env.MYSQLPORT);
const db = mysql.createConnection({
  host: process.env.MYSQLHOST,
  user: process.env.MYSQLUSER,
  password: process.env.MYSQLPASSWORD,
  database: process.env.MYSQLDATABASE,
  port: Number(process.env.MYSQLPORT),

  ssl: {
    ca: fs.readFileSync("./certs/isrgrootx1.pem"),
  },
});
console.log("MYSQLHOST:", process.env.MYSQLHOST);
console.log("MYSQLDATABASE:", process.env.MYSQLDATABASE);
console.log("MYSQLPORT:", process.env.MYSQLPORT);
db.connect((err) => {
  if (err) {
    console.error("Database connection failed:", err.message);
  } else {
    console.log("Connected to TiDB Cloud!");
  }
});

module.exports = db;