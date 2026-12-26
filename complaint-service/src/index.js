require('dotenv').config();
const express = require('express');
const cors = require('cors');
const Redis = require('ioredis');
const { pool, initDb } = require('./db');
const { log } = require('./logger');

const app = express();
app.use(cors());
app.use(express.json());

const PORT = Number(process.env.COMPLAINT_PORT || 3001);
const STREAM_KEY = 'complaint-events';
const GROUP_NAME = 'complaint-service-group';
const CONSUMER_NAME = 'complaint-consumer-1';

// Aturan ketat urutan status: diajukan -> diproses -> selesai
const VALID_TRANSITIONS = {
  diajukan: ['diproses'],
  diproses: ['selesai'],
  selesai: [],
};

function validateTransition(currentStatus, nextStatus) {
  if (!['diajukan', 'diproses', 'selesai'].includes(nextStatus)) {
    return { ok: false, message: `Status '${nextStatus}' tidak valid.` };
  }
  if (currentStatus === nextStatus) {
    return { ok: true };
  }
  const allowed = VALID_TRANSITIONS[currentStatus] || [];
  if (!allowed.includes(nextStatus)) {
    return {
      ok: false,
      message: `Perubahan status dari '${currentStatus}' ke '${nextStatus}' ditolak. Urutan wajib: diajukan -> diproses -> selesai.`,
    };
  }
  return { ok: true };
}

// Middleware untuk menangkap X-Request-Id dari API Gateway
app.use((req, res, next) => {
  req.requestId = req.headers['x-request-id'] || 'no-request-id';
  log('info', `Incoming ${req.method} ${req.originalUrl}`, { requestId: req.requestId });
  next();
});

// Health check
app.get('/health', async (req, res) => {
  try {
    await pool.query('SELECT 1');
    res.json({ status: 'ok', service: 'complaint-service' });
  } catch (err) {
    res.status(503).json({ status: 'error', service: 'complaint-service', error: err.message });
  }
});

// POST /complaints - Mahasiswa membuat pengaduan baru
app.post('/complaints', async (req, res) => {
  try {
    const studentId = req.headers['x-user-id'] || req.body.student_id;
    const studentName = req.headers['x-user-name'] || req.body.student_name || 'Mahasiswa';
    const { title, category, description } = req.body;

    if (!studentId || !title || !category || !description) {
      return res.status(400).json({ message: 'Field title, category, dan description wajib diisi.' });
    }

    const [result] = await pool.query(
      `INSERT INTO complaints (student_id, student_name, title, category, description, status)
       VALUES (?, ?, ?, ?, ?, 'diajukan')`,
      [studentId, studentName, title, category, description]
    );

    const [rows] = await pool.query('SELECT * FROM complaints WHERE id = ?', [result.insertId]);
    log('info', 'Complaint created', { requestId: req.requestId, complaintId: result.insertId });
    res.status(201).json({ message: 'Pengaduan berhasil diajukan.', data: rows[0] });
  } catch (err) {
    log('error', 'Failed to create complaint', { requestId: req.requestId, error: err.message });
    res.status(500).json({ message: 'Gagal menyimpan pengaduan.', error: err.message });
  }
});

// GET /complaints - Daftar pengaduan (mahasiswa hanya lihat miliknya, petugas lihat semua)
app.get('/complaints', async (req, res) => {
  try {
    const role = req.headers['x-user-role'];
    const userId = req.headers['x-user-id'];

    let rows;
    if (role === 'mahasiswa' && userId) {
      [rows] = await pool.query(
        'SELECT * FROM complaints WHERE student_id = ? ORDER BY created_at DESC',
        [userId]
      );
    } else {
      [rows] = await pool.query('SELECT * FROM complaints ORDER BY created_at DESC');
    }

    const summary = {
      total: rows.length,
      diajukan: rows.filter((r) => r.status === 'diajukan').length,
      diproses: rows.filter((r) => r.status === 'diproses').length,
      selesai: rows.filter((r) => r.status === 'selesai').length,
    };

    res.json({ summary, data: rows });
  } catch (err) {
    log('error', 'Failed to fetch complaints', { requestId: req.requestId, error: err.message });
    res.status(500).json({ message: 'Gagal mengambil daftar pengaduan.', error: err.message });
  }
});

// GET /complaints/:id - Detail satu pengaduan
app.get('/complaints/:id', async (req, res) => {
  try {
    const [rows] = await pool.query('SELECT * FROM complaints WHERE id = ?', [req.params.id]);
    if (rows.length === 0) {
      return res.status(404).json({ message: 'Pengaduan tidak ditemukan.' });
    }
    res.json({ data: rows[0] });
  } catch (err) {
    log('error', 'Failed to fetch complaint detail', { requestId: req.requestId, error: err.message });
    res.status(500).json({ message: 'Gagal mengambil detail pengaduan.', error: err.message });
  }
});

// PATCH /complaints/:id/status - Update status langsung (dipakai untuk validasi synchronous)
app.patch('/complaints/:id/status', async (req, res) => {
  try {
    const { status: nextStatus } = req.body;
    const [rows] = await pool.query('SELECT * FROM complaints WHERE id = ?', [req.params.id]);
    if (rows.length === 0) {
      return res.status(404).json({ message: 'Pengaduan tidak ditemukan.' });
    }

    const check = validateTransition(rows[0].status, nextStatus);
    if (!check.ok) {
      log('warn', 'Invalid status transition rejected', {
        requestId: req.requestId,
        complaintId: req.params.id,
        from: rows[0].status,
        to: nextStatus,
      });
      return res.status(400).json({ message: check.message });
    }

    await pool.query('UPDATE complaints SET status = ? WHERE id = ?', [nextStatus, req.params.id]);
    const [updated] = await pool.query('SELECT * FROM complaints WHERE id = ?', [req.params.id]);
    log('info', 'Complaint status updated', {
      requestId: req.requestId,
      complaintId: req.params.id,
      from: rows[0].status,
      to: nextStatus,
    });
    res.json({ message: 'Status pengaduan berhasil diperbarui.', data: updated[0] });
  } catch (err) {
    log('error', 'Failed to update complaint status', { requestId: req.requestId, error: err.message });
    res.status(500).json({ message: 'Gagal memperbarui status.', error: err.message });
  }
});

// Redis Streams Consumer untuk event resolution.updated / complaint.resolved
async function startRedisConsumer() {
  const redis = new Redis({
    host: process.env.REDIS_HOST || 'redis',
    port: Number(process.env.REDIS_PORT || 6379),
    retryStrategy: (times) => Math.min(times * 1000, 5000),
  });

  try {
    await redis.xgroup('CREATE', STREAM_KEY, GROUP_NAME, '0', 'MKSTREAM');
    log('info', `Redis consumer group '${GROUP_NAME}' created`);
  } catch (err) {
    if (!err.message.includes('BUSYGROUP')) {
      log('warn', 'Error creating Redis consumer group', { error: err.message });
    }
  }

  log('info', `Listening to Redis stream '${STREAM_KEY}'`);

  while (true) {
    try {
      const results = await redis.xreadgroup(
        'GROUP',
        GROUP_NAME,
        CONSUMER_NAME,
        'COUNT',
        10,
        'BLOCK',
        5000,
        'STREAMS',
        STREAM_KEY,
        '>'
      );

      if (!results) continue;

      for (const [, messages] of results) {
        for (const [messageId, fields] of messages) {
          const payload = {};
          for (let i = 0; i < fields.length; i += 2) {
            payload[fields[i]] = fields[i + 1];
          }

          if (
            (payload.event === 'resolution.updated' || payload.event === 'complaint.resolved') &&
            payload.complaint_id &&
            payload.status
          ) {
            const [rows] = await pool.query('SELECT status FROM complaints WHERE id = ?', [
              payload.complaint_id,
            ]);
            if (rows.length > 0) {
              const check = validateTransition(rows[0].status, payload.status);
              if (check.ok) {
                await pool.query('UPDATE complaints SET status = ? WHERE id = ?', [
                  payload.status,
                  payload.complaint_id,
                ]);
                log('info', 'Status updated via async event', {
                  event: payload.event,
                  complaintId: payload.complaint_id,
                  status: payload.status,
                  requestId: payload.request_id,
                });
              } else {
                log('warn', 'Async event status transition ignored', {
                  event: payload.event,
                  complaintId: payload.complaint_id,
                  reason: check.message,
                });
              }
            }
          }

          // Ack pesan setelah diproses
          await redis.xack(STREAM_KEY, GROUP_NAME, messageId);
        }
      }
    } catch (err) {
      log('error', 'Redis consumer loop error', { error: err.message });
      await new Promise((r) => setTimeout(r, 2000));
    }
  }
}

async function start() {
  await initDb();
  app.listen(PORT, () => {
    log('info', `complaint-service running on port ${PORT}`);
  });
  startRedisConsumer();
}

start().catch((err) => {
  log('error', 'Fatal startup error', { error: err.message });
  process.exit(1);
});