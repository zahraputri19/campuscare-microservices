require('dotenv').config();
const express = require('express');
const cors = require('cors');
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const { log } = require('./logger');
const { callWithResilience, getBreakerStats } = require('./resilience');

const app = express();
app.use(cors());
app.use(express.json());

const PORT = Number(process.env.GATEWAY_PORT || 8080);
const JWT_SECRET = process.env.JWT_SECRET || 'rahasia_campuscare_ganti_saat_production';
const COMPLAINT_URL = process.env.COMPLAINT_SERVICE_URL || 'http://complaint-service:3001';
const RESOLUTION_URL = process.env.RESOLUTION_SERVICE_URL || 'http://resolution-service:5001';

const USERS = [
  {
    id: '2401162007',
    name: 'Zahra Putri Armelia',
    email: 'mahasiswa@campus.ac.id',
    role: 'mahasiswa',
    passwordHash: bcrypt.hashSync('mahasiswa123', 10),
  },
  {
    id: 'petugas-01',
    name: 'Budi Santoso (Petugas)',
    email: 'petugas@campus.ac.id',
    role: 'petugas',
    passwordHash: bcrypt.hashSync('petugas123', 10),
  },
];

app.use((req, res, next) => {
  req.requestId = req.headers['x-request-id'] || crypto.randomUUID();
  res.setHeader('X-Request-Id', req.requestId);
  log('info', `Gateway ${req.method} ${req.originalUrl}`, { requestId: req.requestId });
  next();
});

function authenticate(req, res, next) {
  const authHeader = req.headers.authorization || '';
  if (!authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ message: 'Token JWT tidak ditemukan.' });
  }
  const token = authHeader.slice(7);
  try {
    req.user = jwt.verify(token, JWT_SECRET);
    next();
  } catch (err) {
    log('warn', 'Invalid JWT token', { requestId: req.requestId, error: err.message });
    return res.status(401).json({ message: 'Token JWT tidak valid atau kedaluwarsa.' });
  }
}

function authorize(...allowedRoles) {
  return (req, res, next) => {
    if (!req.user || !allowedRoles.includes(req.user.role)) {
      return res.status(403).json({ message: 'Akses ditolak. Role Anda tidak memiliki izin.' });
    }
    next();
  };
}

function forwardError(res, err, fallbackMsg) {
  if (err.response) {
    return res.status(err.response.status).json(err.response.data);
  }
  const status = err.status || 502;
  return res.status(status).json({
    message: err.isCircuitOpen ? err.message : fallbackMsg,
    error: err.message,
  });
}

app.get('/health', (req, res) => {
  res.json({ status: 'ok', service: 'api-gateway', breakers: getBreakerStats() });
});

app.post('/api/auth/login', (req, res) => {
  const { email, password } = req.body || {};
  const user = USERS.find((u) => u.email === email);
  if (!user || !bcrypt.compareSync(password || '', user.passwordHash)) {
    return res.status(401).json({ message: 'Email atau password salah.' });
  }
  const token = jwt.sign(
    { id: user.id, name: user.name, email: user.email, role: user.role },
    JWT_SECRET,
    { expiresIn: '12h' }
  );
  log('info', 'User logged in', { requestId: req.requestId, userId: user.id, role: user.role });
  res.json({
    token,
    user: { id: user.id, name: user.name, email: user.email, role: user.role },
  });
});

app.get('/api/complaints', authenticate, async (req, res) => {
  try {
    const resp = await callWithResilience(
      'complaint',
      {
        method: 'GET',
        url: `${COMPLAINT_URL}/complaints`,
        headers: { 'x-user-id': req.user.id, 'x-user-role': req.user.role },
      },
      req.requestId
    );
    res.status(resp.status).json(resp.data);
  } catch (err) {
    forwardError(res, err, 'Complaint Service sedang mengalami gangguan.');
  }
});

app.post('/api/complaints', authenticate, authorize('mahasiswa'), async (req, res) => {
  try {
    const resp = await callWithResilience(
      'complaint',
      {
        method: 'POST',
        url: `${COMPLAINT_URL}/complaints`,
        data: req.body,
        headers: {
          'x-user-id': req.user.id,
          'x-user-name': req.user.name,
          'x-user-role': req.user.role,
        },
      },
      req.requestId
    );
    res.status(resp.status).json(resp.data);
  } catch (err) {
    forwardError(res, err, 'Complaint Service sedang mengalami gangguan.');
  }
});

app.get('/api/complaints/:id', authenticate, async (req, res) => {
  try {
    const complaintResp = await callWithResilience(
      'complaint',
      {
        method: 'GET',
        url: `${COMPLAINT_URL}/complaints/${req.params.id}`,
      },
      req.requestId
    );

    let history = [];
    let resolutionWarning = null;
    try {
      const resResp = await callWithResilience(
        'resolution',
        {
          method: 'GET',
          url: `${RESOLUTION_URL}/resolutions/${req.params.id}`,
        },
        req.requestId,
        1
      );
      history = resResp.data.history || [];
    } catch (resErr) {
      resolutionWarning = 'Riwayat tanggapan sementara tidak tersedia.';
      log('warn', 'Fallback triggered for resolution history', {
        requestId: req.requestId,
        complaintId: req.params.id,
        error: resErr.message,
      });
    }

    res.json({
      data: complaintResp.data.data,
      history,
      ...(resolutionWarning ? { warning: resolutionWarning } : {}),
    });
  } catch (err) {
    forwardError(res, err, 'Gagal mengambil detail pengaduan.');
  }
});

app.post('/api/complaints/:id/resolutions', authenticate, authorize('petugas'), async (req, res) => {
  try {
    const resp = await callWithResilience(
      'resolution',
      {
        method: 'POST',
        url: `${RESOLUTION_URL}/resolutions/${req.params.id}`,
        data: req.body,
        headers: {
          'x-user-id': req.user.id,
          'x-user-name': req.user.name,
          'x-user-role': req.user.role,
        },
      },
      req.requestId
    );
    res.status(resp.status).json(resp.data);
  } catch (err) {
    forwardError(res, err, 'Resolution Service sedang mengalami gangguan.');
  }
});

app.listen(PORT, () => {
  log('info', `api-gateway running on port ${PORT}`);
});