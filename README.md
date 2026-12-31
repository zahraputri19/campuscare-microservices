# CampusCare — Sistem Pengaduan Mahasiswa (Microservices)

Proyek Ujian Akhir Semester (UAS) implementasi arsitektur **Microservices** menggunakan **Node.js (Express)**, **Python**, **React (Vite)**, **Docker Compose**, **MySQL**, **MongoDB**, dan **Redis Streams**.

## Arsitektur Sistem

```mermaid
flowchart LR
    UI[Frontend<br/>React + Vite<br/>:5173] --> GW[API Gateway<br/>Express + Circuit Breaker<br/>:8080]
    GW --> CS[Complaint Service<br/>Node.js + Express<br/>:3001]
    GW --> RS[Resolution Service<br/>Python<br/>:5001]
    CS --> MYSQL[(MySQL 8.0<br/>:3307)]
    RS --> MONGO[(MongoDB 7<br/>:27017)]
    RS -- Publish Event --> REDIS[(Redis Streams<br/>:6379)]
    REDIS -- Consume Event --> CS
```

## Fitur Utama

* **API Gateway (`:8080`):** Single entry point, penerusan `X-Request-Id`, *Retry*, **Circuit Breaker** (`CLOSED` / `OPEN`), dan *Fallback* otomatis saat layanan `resolution-service` tidak tersedia.
* **RBAC (Role-Based Access Control):**
  * **Mahasiswa:** Membuat pengaduan baru dan melihat pengaduan miliknya sendiri.
  * **Petugas:** Melihat seluruh pengaduan mahasiswa, memberi catatan tindak lanjut, dan memperbarui status.
* **State Machine Ketat:** Status pengaduan wajib berurutan **`diajukan` → `diproses` → `selesai`**. Transisi melompat atau mundur otomatis ditolak.
* **Komunikasi Asinkron (Redis Streams):** Perubahan status dari `resolution-service` dikirim ke stream `complaint-events` dan dikonsumsi oleh `complaint-service` secara asinkron.
* **Observability:** Structured JSON logging yang mencatat `timestamp`, `service`, `level`, `message`, dan `requestId`.

## Akun Demo

| Role | Email | Password |
| :--- | :--- | :--- |
| **Mahasiswa** | `mahasiswa@campus.ac.id` | `mahasiswa123` |
| **Petugas** | `petugas@campus.ac.id` | `petugas123` |

## Cara Menjalankan

```powershell
docker compose up --build -d
```

* **Frontend:** `http://localhost:5173`
* **API Gateway Health & Circuit Breaker:** `http://localhost:8080/health`

## Dokumentasi & Hasil Pengujian

### 1. Seluruh Container Aktif (`docker compose ps`)
![Docker Compose PS](docs/screenshots/01-docker-ps.png)

### 2. Halaman Login
![Halaman Login](docs/screenshots/02-login.png)

### 3. Dashboard Mahasiswa & Pengaduan Baru
![Dashboard Mahasiswa](docs/screenshots/03-dashboard-mahasiswa.png)

### 4. Validasi Negatif (State Machine Ditolak)
![Validasi Ditolak](docs/screenshots/04-validasi-ditolak.png)

### 5. Alur Normal & Riwayat Tanggapan Selesai (Redis Streams)
![Riwayat Selesai](docs/screenshots/05-riwayat-selesai.png)

### 6. Simulasi Kegagalan (Fallback UI & Circuit Breaker OPEN)
![Fallback UI](docs/screenshots/06-fallback-ui.png)
![Circuit Breaker OPEN](docs/screenshots/06b-circuit-breaker-open.png)

### 7. Structured JSON Logging (`api-gateway`)
![Structured JSON Log](docs/screenshots/07-log-json.png)