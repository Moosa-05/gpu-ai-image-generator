const axios = require('axios');
const db = require('./db');
const FormData = require('form-data');
const fs = require('fs');

class AsyncQueue {
  constructor(concurrency = 1) {
    this.concurrency = concurrency;
    this.running = 0;
    this.queue = [];
  }

  add(task) {
    return new Promise((resolve, reject) => {
      this.queue.push(async () => {
        try {
          const result = await task();
          resolve(result);
        } catch (err) {
          reject(err);
        }
      });
      this.process();
    });
  }

  async process() {
    if (this.running >= this.concurrency || this.queue.length === 0) return;
    this.running++;
    const task = this.queue.shift();
    try {
      await task();
    } finally {
      this.running--;
      this.process();
    }
  }
}

const generationQueue = new AsyncQueue(1);
const AI_SERVICE_URL = process.env.AI_SERVICE_URL || 'http://localhost:8000';

async function processGeneration(jobData) {
  const { type, payload } = jobData;
  const startTime = Date.now();

  try {
    let response;
    let usedSeed, usedModel, imageUrl, prompt;
    
    if (type === 'txt2img') {
      response = await axios.post(`${AI_SERVICE_URL}/generate`, payload);
      ({ imageUrl, seed: usedSeed, model: usedModel, prompt } = response.data);
    } else if (type === 'img2img') {
      const form = new FormData();
      Object.keys(payload).forEach(key => {
        if (key === 'image' && payload.image) {
          form.append('image', fs.createReadStream(payload.image.path));
        } else if (payload[key] !== undefined && payload[key] !== null) {
          form.append(key, payload[key]);
        }
      });
      response = await axios.post(`${AI_SERVICE_URL}/generate-img2img`, form, {
        headers: form.getHeaders()
      });
      ({ imageUrl, seed: usedSeed, model: usedModel, prompt } = response.data);
      if (payload.image && payload.image.path) fs.unlinkSync(payload.image.path);
    } else if (type === 'upscale') {
      const form = new FormData();
      form.append('imagePath', payload.imagePath);
      form.append('scale', payload.scale);
      response = await axios.post(`${AI_SERVICE_URL}/upscale`, form, {
        headers: form.getHeaders()
      });
      return { success: true, imageUrl: response.data.imageUrl, originalPath: payload.imagePath };
    }

    const generationTime = (Date.now() - startTime) / 1000;
    
    if (response.data.success) {
      return new Promise((resolve, reject) => {
        const stmt = db.prepare(`INSERT INTO generations (prompt, negative_prompt, image_path, model_used, seed, steps, generation_time, cfg_scale, width, height, user_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
        stmt.run([
          prompt, 
          payload.negative_prompt || "", 
          imageUrl, 
          usedModel, 
          usedSeed, 
          payload.steps || 20, 
          generationTime,
          payload.cfg_scale || 7.5,
          payload.width || 512,
          payload.height || 512,
          payload.user_id || null
        ], function(err) {
          if (err) return reject(err);
          resolve({
            id: this.lastID,
            prompt,
            imageUrl,
            seed: usedSeed,
            model: usedModel,
            generationTime
          });
        });
        stmt.finalize();
      });
    } else {
      throw new Error('AI Service failed to generate image');
    }
  } catch (error) {
    console.error('Generation Error:', error.response?.data || error.message || error.code || error);
    if (payload && payload.image && payload.image.path && fs.existsSync(payload.image.path)) {
      fs.unlinkSync(payload.image.path);
    }
    throw error;
  }
}

module.exports = {
  generationQueue,
  processGeneration
};
