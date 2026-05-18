const sqlite3 = require('sqlite3').verbose();
const path = require('path');

const dbPath = path.resolve(__dirname, 'data.db');
const db = new sqlite3.Database(dbPath, (err) => {
  if (err) {
    console.error('Error opening database', err.message);
  } else {
    console.log('Connected to the SQLite database.');
    
    db.run(`CREATE TABLE IF NOT EXISTS generations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      prompt TEXT,
      negative_prompt TEXT,
      image_path TEXT,
      model_used TEXT,
      seed INTEGER,
      steps INTEGER,
      sampler TEXT,
      cfg_scale REAL,
      width INTEGER,
      height INTEGER,
      generation_time REAL,
      favorite BOOLEAN DEFAULT 0,
      user_id INTEGER,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`, (err) => {
      db.run("ALTER TABLE generations ADD COLUMN favorite BOOLEAN DEFAULT 0", () => {});
      db.run("ALTER TABLE generations ADD COLUMN sampler TEXT", () => {});
      db.run("ALTER TABLE generations ADD COLUMN cfg_scale REAL", () => {});
      db.run("ALTER TABLE generations ADD COLUMN width INTEGER", () => {});
      db.run("ALTER TABLE generations ADD COLUMN height INTEGER", () => {});
      db.run("ALTER TABLE generations ADD COLUMN user_id INTEGER", () => {});
    });

    db.run(`CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT UNIQUE,
      password_hash TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`);
  }
});

module.exports = db;
