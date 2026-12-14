// T01 steps 3–4: rank the workload from performance_schema, EXPLAIN ANALYZE
// the top 10, and save everything as evidence.
//
//   node t01/03_collect.js            (label "before")
//   node t01/03_collect.js after      (re-run after the T02 indexes)
//
// Output: evidence/t01/<label>_<stamp>/
//   environment.txt            server, settings, table sizes at measurement time
//   top10.csv / top10.md       ranked by SUM_TIMER_WAIT (total time), course T01 slide 48
//   all_app_statements.csv     every Souqly statement shape, not only the top 10
//   sys_statement_analysis.csv the same ranking through the sys schema (T01 slide 50)
//   explain/qNN_<name>.txt     EXPLAIN ANALYZE of each top-10 sample statement
//   root_causes.md             table to fill in: the six questions + root cause

const fs = require('fs');
const path = require('path');
const { connect, writeCsv, ensureDir, stamp, EVIDENCE_DIR } = require('../lib');
const QUERIES = require('./queries');

const label = process.argv[2] || 'before';
const OUT = ensureDir(path.join(EVIDENCE_DIR, 't01', `${label}_${stamp()}`));
const SCHEMA = process.env.DB_NAME || 'shopdb_full';

// Only the statements sent by the Souqly workload/app carry the MAX_EXECUTION_TIME
// hint, which keeps DBeaver and other tools out of the ranking.
const RANK_SQL = `
SELECT DIGEST,
       REPLACE(LEFT(DIGEST_TEXT, 120), 'SELECT /*+ MAX_EXECUTION_TIME (?) */ ', 'SELECT ') AS query,
       COUNT_STAR                                   AS calls,
       ROUND(SUM_TIMER_WAIT / 1e12, 2)              AS total_s,
       ROUND(AVG_TIMER_WAIT / 1e9, 1)               AS avg_ms,
       ROUND(QUANTILE_95 / 1e9, 1)                  AS p95_ms,
       ROUND(MAX_TIMER_WAIT / 1e9, 1)               AS max_ms,
       SUM_ROWS_EXAMINED                            AS rows_examined,
       SUM_ROWS_SENT                                AS rows_sent,
       ROUND(SUM_ROWS_EXAMINED / GREATEST(SUM_ROWS_SENT, 1)) AS examined_per_sent,
       SUM_NO_INDEX_USED                            AS no_index,
       SUM_NO_GOOD_INDEX_USED                       AS no_good_index,
       SUM_SORT_ROWS                                AS sort_rows,
       SUM_CREATED_TMP_TABLES                       AS tmp_tables,
       SUM_CREATED_TMP_DISK_TABLES                  AS tmp_disk_tables,
       SUM_ERRORS                                   AS errors,
       QUERY_SAMPLE_TEXT                            AS sample
FROM   performance_schema.events_statements_summary_by_digest
WHERE  SCHEMA_NAME = ? AND DIGEST_TEXT LIKE '%MAX_EXECUTION_TIME%'
ORDER  BY SUM_TIMER_WAIT DESC`;

function nameOf(sample) {
  const q = QUERIES.find(q => sample && sample.startsWith(q.sql.split('?')[0]));
  return q ? q.name : 'unknown';
}

function md(rows, cols) {
  const head = `| ${cols.join(' | ')} |\n|${cols.map(() => '---').join('|')}|\n`;
  return head + rows.map(r => `| ${cols.map(c => String(r[c] ?? '').replace(/\|/g, '\\|')).join(' | ')} |`).join('\n') + '\n';
}

async function main() {
  const conn = await connect();

  // ---- environment snapshot ----
  const [[env]] = await conn.query(`SELECT NOW() AS measured_at, @@hostname AS host, VERSION() AS version,
      ROUND(@@innodb_buffer_pool_size/1024/1024/1024, 2) AS buffer_pool_gb,
      @@slow_query_log AS slow_log, @@long_query_time AS long_query_time`);
  const [sizes] = await conn.query(`SELECT table_name AS tbl, table_rows AS approx_rows,
      ROUND(data_length/1024/1024) AS data_mb, ROUND(index_length/1024/1024) AS index_mb
      FROM information_schema.tables WHERE table_schema = ? AND table_type = 'BASE TABLE'
      ORDER BY data_length DESC`, [SCHEMA]);
  const [idx] = await conn.query(`SELECT table_name AS tbl, index_name AS idx,
      GROUP_CONCAT(column_name ORDER BY seq_in_index) AS cols
      FROM information_schema.statistics WHERE table_schema = ?
      GROUP BY table_name, index_name ORDER BY table_name, index_name`, [SCHEMA]);
  fs.writeFileSync(path.join(OUT, 'environment.txt'),
    `label: ${label}\n` + Object.entries(env).map(([k, v]) => `${k}: ${v}`).join('\n') +
    '\n\nTables\n' + md(sizes, ['tbl', 'approx_rows', 'data_mb', 'index_mb']) +
    '\nIndexes at measurement time\n' + md(idx, ['tbl', 'idx', 'cols']));

  // ---- ranking ----
  const [all] = await conn.query(RANK_SQL, [SCHEMA]);
  if (!all.length) throw new Error('No Souqly statements in the digest table: run t01/02_workload.js first.');
  all.forEach((r, i) => { r.rank = i + 1; r.name = nameOf(r.sample); });
  const cols = ['rank', 'name', 'calls', 'total_s', 'avg_ms', 'p95_ms', 'max_ms', 'rows_examined',
                'rows_sent', 'examined_per_sent', 'no_index', 'sort_rows', 'tmp_tables', 'tmp_disk_tables', 'errors'];
  writeCsv(path.join(OUT, 'all_app_statements.csv'), all.map(r => ({ ...pickCols(r, cols), query: r.query, digest: r.DIGEST })));
  const top = all.slice(0, 10);
  writeCsv(path.join(OUT, 'top10.csv'), top.map(r => ({ ...pickCols(r, cols), query: r.query, digest: r.DIGEST })));
  fs.writeFileSync(path.join(OUT, 'top10.md'),
    `# T01 — ten slowest Souqly statements (${label})\n\nRanked by total time (SUM_TIMER_WAIT) from ` +
    `performance_schema.events_statements_summary_by_digest, schema ${SCHEMA}, measured ${env.measured_at}.\n\n` +
    md(top, cols));

  // ---- sys schema view of the same window ----
  try {
    const [sys] = await conn.query(`SELECT query, exec_count, total_latency, avg_latency, rows_examined_avg,
        rows_sent_avg, full_scan, rows_sorted FROM sys.statement_analysis WHERE db = ? LIMIT 15`, [SCHEMA]);
    writeCsv(path.join(OUT, 'sys_statement_analysis.csv'), sys);
  } catch (e) { console.warn('sys.statement_analysis skipped:', e.code || e.message); }

  // ---- EXPLAIN ANALYZE for each of the top 10 ----
  const exDir = ensureDir(path.join(OUT, 'explain'));
  for (const r of top) {
    const n = String(r.rank).padStart(2, '0');
    process.stdout.write(`EXPLAIN ANALYZE q${n} ${r.name} … `);
    let plan;
    try {
      const [rows] = await conn.query({ sql: `EXPLAIN ANALYZE ${r.sample}`, timeout: 300000 });
      plan = rows.map(x => Object.values(x)[0]).join('\n');
    } catch (e) { plan = `ERROR: ${e.code || e.message}`; }
    fs.writeFileSync(path.join(exDir, `q${n}_${r.name}.txt`),
      `rank ${r.rank} — ${r.name}\n` +
      `calls=${r.calls} total_s=${r.total_s} avg_ms=${r.avg_ms} p95_ms=${r.p95_ms} ` +
      `rows_examined=${r.rows_examined} rows_sent=${r.rows_sent} examined_per_sent=${r.examined_per_sent} ` +
      `no_index=${r.no_index} sort_rows=${r.sort_rows} tmp_tables=${r.tmp_tables}\n\n` +
      `statement:\n${r.sample}\n\nEXPLAIN ANALYZE:\n${plan}\n`);
    console.log('saved');
  }

  // ---- root-cause sheet (filled in by hand from the plans) ----
  if (label === 'before') {
    fs.writeFileSync(path.join(OUT, 'root_causes.md'),
      `# T01 root causes (${label})\n\nFor each plan answer the six questions (T01 slide 33): 1 table read in full? ` +
      `2 which index, how much of it? 3 rows examined per row returned? 4 sort / temp table and its input? ` +
      `5 join order sensible? 6 estimate vs actual?\n\n` +
      md(top.map(r => ({ rank: r.rank, name: r.name, total_s: r.total_s, examined_per_sent: r.examined_per_sent,
        plan_reading: '', root_cause: '', planned_fix: '' })),
        ['rank', 'name', 'total_s', 'examined_per_sent', 'plan_reading', 'root_cause', 'planned_fix']));
  }

  await conn.end();
  console.log(`\nEvidence saved in ${OUT}`);
  console.table(top.map(r => pickCols(r, ['rank', 'name', 'calls', 'total_s', 'avg_ms', 'examined_per_sent', 'no_index'])));
}

function pickCols(r, cols) { const o = {}; for (const c of cols) o[c] = r[c]; return o; }

main().catch(e => { console.error(e); process.exit(1); });
