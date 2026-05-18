require('dotenv').config();
const express = require('express');
const cors = require('cors');
const path = require('path');
const multer = require('multer');
const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const db = require('./db');
const { generationQueue, processGeneration } = require('./queue');

const app = express();
const PORT = process.env.PORT || 3001;
const JWT_SECRET = process.env.JWT_SECRET || 'super-secret-ai-key';

app.use(cors());
app.use(express.json());

const upload = multer({ dest: 'uploads/' });

// Serve static images
const generatedPath = path.join(__dirname, '..', 'ai-service', 'generated');
app.use('/generated', express.static(generatedPath));

// Auth Middleware (Optional)
const authenticate = (req, res, next) => {
  const token = req.headers.authorization?.split(' ')[1];
  if (!token) return next(); // Guest mode allowed
  
  jwt.verify(token, JWT_SECRET, (err, decoded) => {
    if (!err) req.user = decoded;
    next();
  });
};

// ================= AUTH ROUTES =================
app.post('/api/auth/register', async (req, res) => {
  const { username, password } = req.body;
  if (!username || !password) return res.status(400).json({ error: 'Missing fields' });
  
  try {
    const hash = await bcrypt.hash(password, 10);
    db.run(`INSERT INTO users (username, password_hash) VALUES (?, ?)`, [username, hash], function(err) {
      if (err) return res.status(400).json({ error: 'Username taken' });
      res.json({ success: true, userId: this.lastID });
    });
  } catch (e) {
    res.status(500).json({ error: 'Server error' });
  }
});

app.post('/api/auth/login', (req, res) => {
  const { username, password } = req.body;
  db.get(`SELECT * FROM users WHERE username = ?`, [username], async (err, user) => {
    if (err || !user) return res.status(401).json({ error: 'Invalid credentials' });
    const match = await bcrypt.compare(password, user.password_hash);
    if (!match) return res.status(401).json({ error: 'Invalid credentials' });
    
    const token = jwt.sign({ id: user.id, username: user.username }, JWT_SECRET, { expiresIn: '7d' });
    res.json({ success: true, token, user: { id: user.id, username: user.username } });
  });
});

// ================= GENERATION ROUTES =================
app.post('/api/generate', authenticate, async (req, res) => {
  const { count = 1, ...payload } = req.body;
  
  if (!payload.prompt) return res.status(400).json({ error: 'Prompt is required' });
  if (req.user) payload.user_id = req.user.id;

  try {
    const jobs = [];
    for(let i=0; i<count; i++) {
      const jobPayload = { ...payload };
      if (count > 1 && payload.seed) {
        jobPayload.seed = parseInt(payload.seed) + i;
      }
      jobs.push(generationQueue.add(() => processGeneration({ type: 'txt2img', payload: jobPayload })));
    }
    
    const results = await Promise.all(jobs);
    res.json({ success: true, results });
  } catch (error) {
    res.status(500).json({ error: 'Generation failed', details: error.message });
  }
});

app.post('/api/generate-img2img', authenticate, upload.single('image'), async (req, res) => {
  if (!req.file || !req.body.prompt) return res.status(400).json({ error: 'Image and Prompt required' });
  
  const payload = { ...req.body, image: req.file };
  if (req.user) payload.user_id = req.user.id;
  
  try {
    const result = await generationQueue.add(() => processGeneration({ type: 'img2img', payload }));
    res.json({ success: true, results: [result] });
  } catch (error) {
    res.status(500).json({ error: 'Img2Img failed', details: error.message });
  }
});

app.post('/api/upscale', authenticate, async (req, res) => {
  const { imagePath, scale = 2 } = req.body;
  if (!imagePath) return res.status(400).json({ error: 'imagePath required' });
  
  try {
    const result = await generationQueue.add(() => processGeneration({ type: 'upscale', payload: { imagePath, scale } }));
    res.json(result);
  } catch (error) {
    res.status(500).json({ error: 'Upscale failed', details: error.message });
  }
});

// ================= HISTORY ROUTES =================
app.get('/api/history', authenticate, (req, res) => {
  const { search = '', favorite, limit = 50, offset = 0 } = req.query;
  
  let query = `SELECT * FROM generations WHERE 1=1`;
  const params = [];
  
  if (req.user) {
    query += ` AND (user_id = ? OR user_id IS NULL)`;
    params.push(req.user.id);
  }
  
  if (search) {
    query += ` AND prompt LIKE ?`;
    params.push(`%${search}%`);
  }
  
  if (favorite === 'true') {
    query += ` AND favorite = 1`;
  }
  
  query += ` ORDER BY created_at DESC LIMIT ? OFFSET ?`;
  params.push(parseInt(limit), parseInt(offset));

  db.all(query, params, (err, rows) => {
    if (err) return res.status(500).json({ error: 'Database error' });
    res.json(rows);
  });
});

app.put('/api/history/:id/favorite', authenticate, (req, res) => {
  const { id } = req.params;
  const { favorite } = req.body;
  db.run(`UPDATE generations SET favorite = ? WHERE id = ?`, [favorite ? 1 : 0, id], function(err) {
    if (err) return res.status(500).json({ error: 'DB Error' });
    res.json({ success: true });
  });
});

app.delete('/api/history/:id', authenticate, (req, res) => {
  const { id } = req.params;
  db.run(`DELETE FROM generations WHERE id = ?`, [id], function(err) {
    if (err) return res.status(500).json({ error: 'DB Error' });
    res.json({ success: true });
  });
});

app.listen(PORT, () => {
  console.log(`Node backend running on http://localhost:${PORT}`);
});
