const mysql = require('mysql2/promise');
const { log } = require('./logger');

const pool = mysql.createPool({
  host: process.env.MYSQL_HOST || 'mysql',
  port: Number(process.env.MYSQL_PORT || 3306),
  user: process.env.MYSQL_USER || 'campus_user',
  password: process.env.MYSQL_PASSWORD || 'campus_pass',
  database: process.env.MYSQL_DATABASE || 'complaint_db',
  allowPublicKeyRetrieval: true,
  waitForConnections: true,
  connectionLimit: 10,
});

async function initDb(retries = 10, delayMs = 3000) {
  for (let i = 1; i <= retries; i++) {
    try {
      await pool.query(`
        CREATE TABLE IF NOT EXISTS complaints (
          id INT AUTO_INCREMENT PRIMARY KEY,
          student_id VARCHAR(50) NOT NULL,
          student_name VARCHAR(100) NOT NULL,
          title VARCHAR(200) NOT NULL,
          category ENUM('Akademik', 'Administrasi', 'Fasilitas', 'Infrastruktur') NOT NULL,
          description TEXT NOT NULL,
          status ENUM('diajukan', 'diproses', 'selesai') NOT NULL DEFAULT 'diajukan',
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
        )
      `);
      log('info', 'MySQL connected and complaints table ready');
      return;
    } catch (err) {
      log('warn', `MySQL connection attempt ${i}/${retries} failed`, { error: err.message });
      if (i === retries) throw err;
      await new Promise((r) => setTimeout(r, delayMs));
    }
  }
}

module.exports = { pool, initDb };  