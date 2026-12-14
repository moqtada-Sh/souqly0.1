// Shared helpers for the Souqly DB scripts.
const path = require('path');
const fs = require('fs');
require('dotenv').config({ path: path.join(__dirname, '.env') });
const mysql = require('mysql2/promise');

const EVIDENCE_DIR = path.join(__dirname, '..', 'evidence');

function dbaConfig(extra = {}) {
  if (!process.env.DBA_PASSWORD) {
    throw new Error('DBA_PASSWORD is empty: copy db/.env.example to db/.env and fill it in.');
  }
  return {
    host: process.env.DB_HOST || '127.0.0.1',
    port: Number(process.env.DB_PORT || 13306),
    user: process.env.DBA_USER || 'souqly_dba',
    password: process.env.DBA_PASSWORD,
    database: process.env.DB_NAME || 'shopdb_full',
    dateStrings: true,
    supportBigNumbers: true,
    bigNumberStrings: true,
    multipleStatements: false,
    // caching_sha2_password (default in MySQL 8.4) needs the server's RSA key on a
    // non-TLS first login. The connection runs inside the SSH tunnel to 127.0.0.1,
    // so fetching the key over it is acceptable here.
    allowPublicKeyRetrieval: process.env.DB_ALLOW_PUBLIC_KEY_RETRIEVAL !== 'false',
    ...extra,
  };
}

const connect = (extra) => mysql.createConnection(dbaConfig(extra));
const pool = (size) => mysql.createPool({ ...dbaConfig(), connectionLimit: size });

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function csvCell(v) {
  if (v === null || v === undefined) return '';
  const s = String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function writeCsv(file, rows) {
  ensureDir(path.dirname(file));
  if (!rows.length) { fs.writeFileSync(file, ''); return; }
  const cols = Object.keys(rows[0]);
  const lines = [cols.join(',')].concat(rows.map(r => cols.map(c => csvCell(r[c])).join(',')));
  fs.writeFileSync(file, lines.join('\n') + '\n');
}

function stamp() {
  return new Date().toISOString().replace(/[:]/g, '-').replace(/\..+/, '');
}

module.exports = { connect, pool, writeCsv, ensureDir, stamp, EVIDENCE_DIR };
