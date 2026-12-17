// Souqly migration runner (DBA user from db/.env).
//
//   node schema/migrate.js status         applied / pending / changed files (read-only)
//   node schema/migrate.js plan           print the SQL of pending migrations (read-only)
//   node schema/migrate.js up --yes       apply pending migrations in order
//   node schema/migrate.js down --yes     undo the LAST applied migration (its .down.sql)
//
// Without --yes, `up` and `down` only print what they would run (CLAUDE.md: schema changes are
// shown and approved before they run). Every applied run is logged to evidence/schema/.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { connect, ensureDir, stamp, EVIDENCE_DIR } = require('../lib');

const DIR = path.join(__dirname, 'migrations');

function listMigrations() {
  return fs
    .readdirSync(DIR)
    .filter((f) => /^\d{3}_[a-z0-9_]+\.sql$/.test(f) && !f.endsWith('.down.sql'))
    .sort()
    .map((file) => {
      const sql = fs.readFileSync(path.join(DIR, file), 'utf8').replace(/\r\n/g, '\n');
      const version = file.replace(/\.sql$/, '');
      const downFile = path.join(DIR, `${version}.down.sql`);
      return {
        version,
        file,
        sql,
        checksum: crypto.createHash('sha256').update(sql).digest('hex'),
        downSql: fs.existsSync(downFile) ? fs.readFileSync(downFile, 'utf8').replace(/\r\n/g, '\n') : null,
      };
    });
}

/** Split a file into statements: drop `--` comment lines, cut at `;` ending a line. */
function statements(sql) {
  const body = sql
    .split('\n')
    .filter((l) => !/^\s*--/.test(l))
    .join('\n');
  return body
    .split(/;\s*$/m)
    .map((s) => s.trim())
    .filter(Boolean);
}

async function appliedVersions(conn) {
  const [[t]] = await conn.query(
    "SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = 'schema_migrations'",
  );
  if (!Number(t.n)) return new Map();
  const [rows] = await conn.query('SELECT version, checksum, applied_at FROM schema_migrations ORDER BY version');
  return new Map(rows.map((r) => [r.version, r]));
}

async function main() {
  const [cmd = 'status', ...flags] = process.argv.slice(2);
  const yes = flags.includes('--yes');
  const all = listMigrations();
  const conn = await connect();
  const log = [];
  const out = (line = '') => {
    console.log(line);
    log.push(line);
  };
  try {
    const [[who]] = await conn.query('SELECT CURRENT_USER() AS u, DATABASE() AS db, VERSION() AS v');
    out(`# ${cmd} on ${who.db} as ${who.u} (MySQL ${who.v}) at ${new Date().toISOString()}`);
    const applied = await appliedVersions(conn);
    const pending = all.filter((m) => !applied.has(m.version));

    if (cmd === 'status') {
      for (const m of all) {
        const a = applied.get(m.version);
        const state = !a ? 'PENDING' : a.checksum === m.checksum ? `applied ${a.applied_at}` : 'APPLIED BUT FILE CHANGED';
        out(`  ${m.version.padEnd(32)} ${state}`);
      }
      return;
    }

    if (cmd === 'plan' || (cmd === 'up' && !yes)) {
      if (!pending.length) return out('Nothing pending.');
      for (const m of pending) {
        out(`\n-- ===== ${m.file} =====`);
        statements(m.sql).forEach((s, i) => out(`-- [${i + 1}]\n${s};`));
      }
      if (cmd === 'up') out('\nDry run only. Re-run with --yes to apply.');
      return;
    }

    if (cmd === 'up') {
      const changed = all.filter((m) => applied.has(m.version) && applied.get(m.version).checksum !== m.checksum);
      if (changed.length) throw new Error(`Applied migration files were edited: ${changed.map((m) => m.file).join(', ')}`);
      if (!pending.length) return out('Nothing pending.');
      for (const m of pending) {
        out(`\n== ${m.file}`);
        for (const s of statements(m.sql)) {
          const t0 = Date.now();
          const [res] = await conn.query(s);
          const info = res && res.affectedRows !== undefined ? `${res.affectedRows} rows` : 'ok';
          out(`   ${s.split('\n')[0].slice(0, 70).padEnd(72)} ${info}, ${Date.now() - t0} ms`);
          if (res && res.warningStatus) {
            const [w] = await conn.query('SHOW WARNINGS');
            w.forEach((x) => out(`   warning ${x.Code}: ${x.Message}`));
          }
        }
        await conn.query('INSERT INTO schema_migrations (version, checksum, applied_by) VALUES (?, ?, CURRENT_USER())', [
          m.version,
          m.checksum,
        ]);
        out(`   recorded ${m.version}`);
      }
      return;
    }

    if (cmd === 'down') {
      const last = [...applied.keys()].filter((v) => v !== '000_schema_migrations').pop();
      if (!last) return out('Nothing to undo.');
      const m = all.find((x) => x.version === last);
      if (!m || !m.downSql) throw new Error(`No .down.sql for ${last}`);
      out(`\n-- undo ${last}`);
      for (const s of statements(m.downSql)) {
        out(`${s};`);
        if (yes) await conn.query(s);
      }
      if (yes) {
        await conn.query('DELETE FROM schema_migrations WHERE version = ?', [last]);
        out(`removed ${last} from schema_migrations`);
      } else out('\nDry run only. Re-run with --yes to apply.');
      return;
    }

    throw new Error(`Unknown command "${cmd}" (status | plan | up | down)`);
  } finally {
    await conn.end();
    if (yes && (cmd === 'up' || cmd === 'down') && log.length) {
      const file = path.join(ensureDir(path.join(EVIDENCE_DIR, 'schema')), `migrate_${cmd}_${stamp()}.txt`);
      fs.writeFileSync(file, log.join('\n') + '\n');
      console.log(`\nlog: ${path.relative(path.join(__dirname, '..', '..'), file)}`);
    }
  }
}

main().catch((e) => {
  console.error(`migrate FAILED: ${e.code || ''} ${e.message}`);
  process.exitCode = 1;
});
