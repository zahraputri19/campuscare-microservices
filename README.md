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