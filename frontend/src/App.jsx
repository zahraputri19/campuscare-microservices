import { useEffect, useState } from 'react';
import { apiRequest, clearAuth, getUser, saveAuth } from './api';
import './App.css';

export default function App() {
  const [user, setUser] = useState(getUser());
  const [loginForm, setLoginForm] = useState({ email: '', password: '' });
  const [authError, setAuthError] = useState('');

  const [complaints, setComplaints] = useState([]);
  const [summary, setSummary] = useState({ total: 0, diajukan: 0, diproses: 0, selesai: 0 });
  const [loading, setLoading] = useState(false);
  const [globalError, setGlobalError] = useState('');

  // Modal / Form Pengaduan Baru (Mahasiswa)
  const [showNewForm, setShowNewForm] = useState(false);
  const [newComplaint, setNewComplaint] = useState({
    title: '',
    category: 'Fasilitas',
    description: '',
  });

  // Detail & Riwayat Pengaduan
  const [selectedId, setSelectedId] = useState(null);
  const [detail, setDetail] = useState(null);
  const [history, setHistory] = useState([]);
  const [resWarning, setResWarning] = useState('');
  const [resForm, setResForm] = useState({ note: '', status: 'diproses' });
  const [resMessage, setResMessage] = useState({ type: '', text: '' });

  async function loadComplaints() {
    setLoading(true);
    setGlobalError('');
    try {
      const res = await apiRequest('/api/complaints');
      setComplaints(res.data || []);
      setSummary(res.summary || { total: 0, diajukan: 0, diproses: 0, selesai: 0 });
    } catch (err) {
      setGlobalError(err.message);
    } finally {
      setLoading(false);
    }
  }

  async function loadDetail(id) {
    setSelectedId(id);
    setResMessage({ type: '', text: '' });
    setResWarning('');
    try {
      const res = await apiRequest(`/api/complaints/${id}`);
      setDetail(res.data);
      setHistory(res.history || []);
      if (res.warning) setResWarning(res.warning);
      setResForm({ note: '', status: res.data.status === 'diajukan' ? 'diproses' : 'selesai' });
    } catch (err) {
      setGlobalError(err.message);
    }
  }

  useEffect(() => {
    if (user) {
      loadComplaints();
    }
  }, [user]);

  async function handleLogin(e) {
    e.preventDefault();
    setAuthError('');
    try {
      const res = await apiRequest('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify(loginForm),
      });
      saveAuth(res.token, res.user);
      setUser(res.user);
    } catch (err) {
      setAuthError(err.message);
    }
  }

  function handleLogout() {
    clearAuth();
    setUser(null);
    setComplaints([]);
    setSelectedId(null);
    setDetail(null);
    setHistory([]);
  }

  async function handleCreateComplaint(e) {
    e.preventDefault();
    setGlobalError('');
    try {
      await apiRequest('/api/complaints', {
        method: 'POST',
        body: JSON.stringify(newComplaint),
      });
      setNewComplaint({ title: '', category: 'Fasilitas', description: '' });
      setShowNewForm(false);
      await loadComplaints();
    } catch (err) {
      setGlobalError(err.message);
    }
  }

  async function handleAddResolution(e) {
    e.preventDefault();
    setResMessage({ type: '', text: '' });
    try {
      await apiRequest(`/api/complaints/${selectedId}/resolutions`, {
        method: 'POST',
        body: JSON.stringify(resForm),
      });
      setResMessage({ type: 'success', text: 'Tanggapan tersimpan dan event status terkirim.' });
      // Tunggu sebentar agar event async Redis sempat diproses complaint-service
      setTimeout(async () => {
        await loadDetail(selectedId);
        await loadComplaints();
      }, 400);
    } catch (err) {
      setResMessage({ type: 'error', text: err.message });
    }
  }

  if (!user) {
    return (
      <div className="login-page">
        <div className="login-card">
          <h1>CampusCare</h1>
          <p className="subtitle">Sistem Pengaduan Mahasiswa</p>
          <form onSubmit={handleLogin}>
            <label>Email</label>
            <input
              type="email"
              value={loginForm.email}
              onChange={(e) => setLoginForm({ ...loginForm, email: e.target.value })}
              placeholder="mahasiswa@campus.ac.id"
              required
            />
            <label>Password</label>
            <input
              type="password"
              value={loginForm.password}
              onChange={(e) => setLoginForm({ ...loginForm, password: e.target.value })}
              placeholder="••••••••"
              required
            />
            {authError && <div className="alert error">{authError}</div>}
            <button type="submit" className="btn-primary full">Masuk</button>
          </form>
          <div className="demo-info">
            <strong>Akun Demo:</strong><br />
            Mahasiswa: <code>mahasiswa@campus.ac.id</code> / <code>mahasiswa123</code><br />
            Petugas: <code>petugas@campus.ac.id</code> / <code>petugas123</code>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="app">
      <header className="navbar">
        <div className="brand">CampusCare</div>
        <div className="user-bar">
          <span>{user.name} ({user.role})</span>
          <button onClick={handleLogout} className="btn-outline">Keluar</button>
        </div>
      </header>

      <main className="container">
        <div className="page-header">
          <h2>{user.role === 'mahasiswa' ? 'Pengaduan Saya' : 'Daftar Pengaduan Mahasiswa'}</h2>
          {user.role === 'mahasiswa' && (
            <button onClick={() => setShowNewForm(!showNewForm)} className="btn-primary">
              {showNewForm ? 'Tutup Form' : '+ Pengaduan Baru'}
            </button>
          )}
        </div>

        {globalError && <div className="alert error">{globalError}</div>}

        <div className="summary-grid">
          <div className="stat-card">
            <span className="stat-label">Total</span>
            <strong className="stat-value">{summary.total}</strong>
          </div>
          <div className="stat-card">
            <span className="stat-label">Diajukan</span>
            <strong className="stat-value">{summary.diajukan}</strong>
          </div>
          <div className="stat-card">
            <span className="stat-label">Diproses</span>
            <strong className="stat-value">{summary.diproses}</strong>
          </div>
          <div className="stat-card">
            <span className="stat-label">Selesai</span>
            <strong className="stat-value">{summary.selesai}</strong>
          </div>
        </div>

        {showNewForm && (
          <form className="card form-card" onSubmit={handleCreateComplaint}>
            <h3>Buat Pengaduan Baru</h3>
            <label>Judul Pengaduan</label>
            <input
              value={newComplaint.title}
              onChange={(e) => setNewComplaint({ ...newComplaint, title: e.target.value })}
              placeholder="Contoh: AC ruang kelas rusak"
              required
            />
            <label>Kategori</label>
            <select
              value={newComplaint.category}
              onChange={(e) => setNewComplaint({ ...newComplaint, category: e.target.value })}
            >
              <option value="Akademik">Akademik</option>
              <option value="Administrasi">Administrasi</option>
              <option value="Fasilitas">Fasilitas</option>
              <option value="Infrastruktur">Infrastruktur</option>
            </select>
            <label>Deskripsi</label>
            <textarea
              rows="3"
              value={newComplaint.description}
              onChange={(e) => setNewComplaint({ ...newComplaint, description: e.target.value })}
              placeholder="Jelaskan detail masalah..."
              required
            />
            <button type="submit" className="btn-primary">Kirim Pengaduan</button>
          </form>
        )}

        <div className="card">
          {loading ? (
            <p className="muted">Memuat data...</p>
          ) : complaints.length === 0 ? (
            <p className="muted">Belum ada pengaduan.</p>
          ) : (
            <table className="table">
              <thead>
                <tr>
                  <th>Pengaduan</th>
                  <th>Kategori</th>
                  <th>Status</th>
                  <th>Aksi</th>
                </tr>
              </thead>
              <tbody>
                {complaints.map((c) => (
                  <tr key={c.id}>
                    <td>
                      <strong>{c.title}</strong>
                      {user.role === 'petugas' && (
                        <div className="muted small">Oleh: {c.student_name}</div>
                      )}
                    </td>
                    <td>{c.category}</td>
                    <td>
                      <span className={`badge ${c.status}`}>{c.status}</span>
                    </td>
                    <td>
                      <button className="btn-outline small" onClick={() => loadDetail(c.id)}>
                        Detail
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        {detail && (
          <div className="card detail-card">
            <div className="detail-header">
              <div>
                <h3>{detail.title}</h3>
                <p className="muted">
                  Kategori: <strong>{detail.category}</strong> • Pengadu: <strong>{detail.student_name}</strong>
                </p>
              </div>
              <span className={`badge ${detail.status}`}>{detail.status}</span>
            </div>
            <p className="description">{detail.description}</p>

            {resWarning && <div className="alert warn">{resWarning}</div>}

            <h4>Riwayat Tanggapan & Perubahan Status</h4>
            {history.length === 0 ? (
              <p className="muted">Belum ada tanggapan dari petugas.</p>
            ) : (
              <ul className="timeline">
                {history.map((h, idx) => (
                  <li key={idx}>
                    <div className="timeline-meta">
                      <strong>{h.officer_name}</strong> •{' '}
                      <span className={`badge ${h.status}`}>{h.status}</span> •{' '}
                      <span className="muted small">
                        {new Date(h.created_at).toLocaleString('id-ID')}
                      </span>
                    </div>
                    <p>{h.note}</p>
                  </li>
                ))}
              </ul>
            )}

            {user.role === 'petugas' && (
              <form className="resolution-form" onSubmit={handleAddResolution}>
                <h4>Beri Tanggapan / Perbarui Status</h4>
                <label>Status Berikutnya</label>
                <select
                  value={resForm.status}
                  onChange={(e) => setResForm({ ...resForm, status: e.target.value })}
                >
                  <option value="diajukan">diajukan</option>
                  <option value="diproses">diproses</option>
                  <option value="selesai">selesai</option>
                </select>
                <label>Catatan / Tindak Lanjut</label>
                <textarea
                  rows="2"
                  value={resForm.note}
                  onChange={(e) => setResForm({ ...resForm, note: e.target.value })}
                  placeholder="Tulis tanggapan petugas..."
                  required
                />
                {resMessage.text && (
                  <div className={`alert ${resMessage.type}`}>{resMessage.text}</div>
                )}
                <button type="submit" className="btn-primary">Simpan Tanggapan</button>
              </form>
            )}
          </div>
        )}
      </main>
    </div>
  );
}