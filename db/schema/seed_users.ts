// Seed the demo logins (run AFTER migrations 001–003). DBA user from db/.env.
//
//   npm run seed:users            dry run: reads only, prints what it would write
//   npm run seed:users -- --yes   writes everything in ONE transaction (all or nothing)
//
// What it writes:
//   1. A clearly marked demo tenant + store (slug "souqly-demo-store") with 12 demo products and
//      5 demo customers. Tests and the T05 scripts write ONLY to this store (never real stores).
//   2. users: 1 admin, 1 merchant per store (all real stores + the demo store),
//      50 customer logins: 5 demo customers + 45 existing customers (5 recent buyers in each of
//      9 stores of different sizes, so order history is not empty).
// Every insert is idempotent (INSERT IGNORE on the unique keys), so a second run adds nothing.
// The demo password comes from DEMO_PASSWORD in backend/.env and is never printed or written.
// Logins (without the password) go to backend/demo-logins.local.md (git-ignored).
import fs from 'node:fs';
import path from 'node:path';
import bcrypt from 'bcrypt';
import dotenv from 'dotenv';
import type { Connection, ResultSetHeader, RowDataPacket } from 'mysql2/promise';
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { connect, ensureDir, stamp, EVIDENCE_DIR } = require('../lib') as {
  connect: () => Promise<Connection>;
  ensureDir: (d: string) => string;
  stamp: () => string;
  EVIDENCE_DIR: string;
};

const ROOT = path.join(__dirname, '..', '..');
const backendEnv = dotenv.parse(fs.readFileSync(path.join(ROOT, 'backend', '.env')));

const DEMO_PASSWORD = backendEnv.DEMO_PASSWORD ?? '';
const BCRYPT_COST = Number(backendEnv.BCRYPT_COST || 11);
const YES = process.argv.includes('--yes');

const DEMO_TENANT_NAME = 'Souqly Demo Tenant (test data)';
const DEMO_STORE_NAME = 'Souqly Demo Store (test data)';
const DEMO_SLUG = 'souqly-demo-store';
const ADMIN_EMAIL = 'admin@souqly.test';
const merchantEmail = (storeId: number) => `merchant${storeId}@souqly.test`;

/** Real stores of different sizes (store 1 is the largest: 180K customers). 5 buyers each. */
const CUSTOMER_STORES = [1, 2, 3, 10, 25, 50, 100, 150, 200];
const PER_STORE = 5;

// sku, title, category, price, stock, is_active
const DEMO_PRODUCTS: [string, string, string, string, number, 0 | 1][] = [
  ['DEMO-0001', 'Demo Coffee Beans 1kg', 'Grocery', '18.50', 100, 1],
  ['DEMO-0002', 'Demo Olive Oil 750ml', 'Grocery', '12.90', 100, 1],
  ['DEMO-0003', 'Demo Wireless Mouse', 'Electronics', '24.99', 100, 1],
  ['DEMO-0004', 'Demo USB-C Cable 2m', 'Electronics', '7.49', 100, 1],
  ['DEMO-0005', 'Demo Cotton T-Shirt', 'Fashion', '15.00', 100, 1],
  ['DEMO-0006', 'Demo Running Shoes', 'Fashion', '79.00', 100, 1],
  ['DEMO-0007', 'Demo Desk Lamp', 'Home', '32.00', 100, 1],
  ['DEMO-0008', 'Demo Ceramic Mug', 'Home', '6.75', 100, 1],
  ['DEMO-0009', 'Demo Notebook A5', 'Books', '4.20', 100, 1],
  ['DEMO-0010', 'Demo Last Units Item', 'Home', '10.00', 5, 1], // T05: N buyers race for the last K units
  ['DEMO-0011', 'Demo Inactive Item', 'Home', '9.99', 50, 0], // checkout test: inactive product → 409
  ['DEMO-0012', 'Demo Sold Out Item', 'Home', '9.99', 0, 1], // checkout test: out of stock → 409
];
const DEMO_CUSTOMERS = [1, 2, 3, 4, 5].map((i) => ({
  email: `shopper${i}@demo.souqly.test`,
  first: 'Demo',
  last: `Shopper${i}`,
}));

interface StoreRow extends RowDataPacket {
  id: number;
  tenant_id: number;
  slug: string;
}
interface IdRow extends RowDataPacket {
  id: number;
}
interface CustRow extends RowDataPacket {
  id: number;
  store_id: number;
  email: string;
}

const out: string[] = [];
const say = (s = '') => {
  console.log(s);
  out.push(s);
};

/** 5 distinct recent buyers of a store: walks fk_orders_store backwards, stops after 50 entries. */
async function pickBuyers(conn: Connection, storeId: number): Promise<CustRow[]> {
  const [ids] = await conn.query<IdRow[]>(
    `SELECT DISTINCT x.customer_id AS id
       FROM (SELECT customer_id FROM orders WHERE store_id = ? ORDER BY id DESC LIMIT 50) x
      LIMIT ${PER_STORE}`,
    [storeId],
  );
  if (!ids.length) return [];
  const [rows] = await conn.query<CustRow[]>(
    'SELECT id, store_id, email FROM customers WHERE store_id = ? AND id IN (?) ORDER BY id',
    [storeId, ids.map((r) => r.id)],
  );
  return rows;
}

async function main(): Promise<void> {
  if (DEMO_PASSWORD.length < 8) throw new Error('DEMO_PASSWORD in backend/.env must be at least 8 characters');
  const conn = await connect();
  try {
    const [[users]] = await conn.query<RowDataPacket[]>(
      "SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = 'users'",
    );
    const usersTable = Number(users?.n) > 0;
    if (YES && !usersTable) throw new Error('Table users does not exist: run the migrations first (npm run migrate:up -- --yes)');

    // ---------- reads (also in dry run) ----------
    const [[existingDemo]] = await conn.query<StoreRow[]>('SELECT id, tenant_id, slug FROM stores WHERE slug = ?', [
      DEMO_SLUG,
    ]);
    const [realStores] = await conn.query<StoreRow[]>('SELECT id, tenant_id, slug FROM stores WHERE slug <> ? ORDER BY id', [
      DEMO_SLUG,
    ]);
    const buyers: CustRow[] = [];
    for (const sid of CUSTOMER_STORES) buyers.push(...(await pickBuyers(conn, sid)));

    say(`# seed_users ${YES ? 'APPLY' : 'DRY RUN'} at ${new Date().toISOString()}`);
    say(`demo store "${DEMO_SLUG}": ${existingDemo ? `exists (id ${existingDemo.id})` : 'will be created with a new demo tenant'}`);
    say(`demo products: ${DEMO_PRODUCTS.length} (INSERT IGNORE on store_id+sku)`);
    say(`demo customers: ${DEMO_CUSTOMERS.length} (INSERT IGNORE on store_id+email)`);
    say(`users: 1 admin, ${realStores.length + 1} merchants (${realStores.length} real stores + demo),`);
    say(`       ${DEMO_CUSTOMERS.length + buyers.length} customers (${DEMO_CUSTOMERS.length} demo + ${buyers.length} existing in stores ${CUSTOMER_STORES.join(', ')})`);
    if (!usersTable) say('note: table users does not exist yet (migrations 001-003 pending)');
    say(`bcrypt cost ${BCRYPT_COST}; one hash (own salt) per user; password from backend/.env, not printed`);

    if (!YES) {
      say('\nDry run only: nothing written. Re-run with --yes to apply.');
      return;
    }

    // ---------- hash before BEGIN, so the transaction stays short ----------
    const nUsers = 1 + realStores.length + 1 + DEMO_CUSTOMERS.length + buyers.length;
    const t0 = Date.now();
    const hashes = await Promise.all(Array.from({ length: nUsers }, () => bcrypt.hash(DEMO_PASSWORD, BCRYPT_COST)));
    say(`hashed ${nUsers} passwords in ${Date.now() - t0} ms`);
    let h = 0;
    const nextHash = () => hashes[h++] as string;

    // ---------- one transaction: all or nothing ----------
    await conn.query('SET SESSION TRANSACTION ISOLATION LEVEL READ COMMITTED');
    await conn.beginTransaction();
    try {
      const counts: Record<string, number> = {};
      const add = (k: string, r: ResultSetHeader) => (counts[k] = (counts[k] ?? 0) + r.affectedRows);

      // 1. demo tenant + store
      let demo = existingDemo;
      if (!demo) {
        const [t] = await conn.query<ResultSetHeader>(
          "INSERT INTO tenants (name, plan, country_code, created_at) VALUES (?, 'pro', 'PS', UTC_TIMESTAMP())",
          [DEMO_TENANT_NAME],
        );
        add('tenants', t);
        const [s] = await conn.query<ResultSetHeader>(
          "INSERT INTO stores (tenant_id, name, slug, currency, created_at) VALUES (?, ?, ?, 'USD', UTC_TIMESTAMP())",
          [t.insertId, DEMO_STORE_NAME, DEMO_SLUG],
        );
        add('stores', s);
        demo = { id: s.insertId, tenant_id: t.insertId, slug: DEMO_SLUG } as StoreRow;
      }

      // 2. demo products, customers, order sequence (created_at in UTC like UTC_TIMESTAMP())
      const nowUtc = new Date().toISOString().slice(0, 19).replace('T', ' ');
      const [p] = await conn.query<ResultSetHeader>(
        'INSERT IGNORE INTO products (tenant_id, store_id, sku, title, category, price, stock_qty, is_active, created_at) VALUES ?',
        [DEMO_PRODUCTS.map(([sku, title, cat, price, stock, act]) => [demo.tenant_id, demo.id, sku, title, cat, price, stock, act, nowUtc])],
      );
      add('products', p);
      const [c] = await conn.query<ResultSetHeader>(
        'INSERT IGNORE INTO customers (tenant_id, store_id, email, first_name, last_name, phone, city, country_code, created_at) VALUES ?',
        [DEMO_CUSTOMERS.map((d) => [demo.tenant_id, demo.id, d.email, d.first, d.last, null, 'Jenin', 'PS', nowUtc])],
      );
      add('customers', c);
      const [demoCust] = await conn.query<CustRow[]>(
        'SELECT id, store_id, email FROM customers WHERE store_id = ? AND email IN (?) ORDER BY id',
        [demo.id, DEMO_CUSTOMERS.map((d) => d.email)],
      );
      add('store_order_seq', (await conn.query<ResultSetHeader>('INSERT IGNORE INTO store_order_seq (store_id, next_seq) VALUES (?, 1)', [demo.id]))[0]);

      // 3. users
      const [[admin]] = await conn.query<IdRow[]>(
        "SELECT id FROM users WHERE role = 'admin' AND store_id IS NULL AND email = ?",
        [ADMIN_EMAIL],
      );
      const adminHash = nextHash();
      if (!admin) {
        add('users.admin', (await conn.query<ResultSetHeader>(
          "INSERT INTO users (role, store_id, customer_id, email, password_hash) VALUES ('admin', NULL, NULL, ?, ?)",
          [ADMIN_EMAIL, adminHash],
        ))[0]);
      }
      const merchantRows = [...realStores, demo].map((s) => ['merchant', s.id, null, merchantEmail(s.id), nextHash()]);
      add('users.merchant', (await conn.query<ResultSetHeader>(
        'INSERT IGNORE INTO users (role, store_id, customer_id, email, password_hash) VALUES ?',
        [merchantRows],
      ))[0]);
      // store_id is taken from the customers row itself, so a login can never point at another store.
      const customerRows = [...demoCust, ...buyers].map((cu) => ['customer', cu.store_id, cu.id, cu.email, nextHash()]);
      add('users.customer', (await conn.query<ResultSetHeader>(
        'INSERT IGNORE INTO users (role, store_id, customer_id, email, password_hash) VALUES ?',
        [customerRows],
      ))[0]);

      await conn.commit();
      say('\nCOMMIT. Rows inserted (0 = already there):');
      for (const [k, v] of Object.entries(counts)) say(`  ${k.padEnd(16)} ${v}`);
    } catch (e) {
      await conn.rollback();
      say('ROLLBACK: nothing was written.');
      throw e;
    }

    // ---------- local login sheet (no password) ----------
    const [list] = await conn.query<RowDataPacket[]>(
      `SELECT u.role, u.email, u.store_id, s.slug, u.customer_id
         FROM users u LEFT JOIN stores s ON s.id = u.store_id
        ORDER BY FIELD(u.role, 'admin', 'merchant', 'customer'), u.store_id, u.id`,
    );
    const lines = [
      '# Souqly demo logins (LOCAL ONLY, git-ignored)',
      '',
      'Password for every account: the value of `DEMO_PASSWORD` in `backend/.env`.',
      `Demo store for tests: \`${DEMO_SLUG}\` (id ${demo_id(list)}).`,
      '',
      '| role | email | store_id | store slug | customer_id |',
      '|---|---|---|---|---|',
      ...list.map((r) => `| ${r.role} | ${r.email} | ${r.store_id ?? ''} | ${r.slug ?? ''} | ${r.customer_id ?? ''} |`),
      '',
    ];
    const sheet = path.join(ROOT, 'backend', 'demo-logins.local.md');
    fs.writeFileSync(sheet, lines.join('\n'));
    say(`\nlogin sheet: backend/demo-logins.local.md (${list.length} accounts)`);
  } finally {
    await conn.end();
    if (YES && out.length) {
      const file = path.join(ensureDir(path.join(EVIDENCE_DIR, 'schema')), `seed_users_${stamp()}.txt`);
      fs.writeFileSync(file, out.join('\n') + '\n');
      console.log(`log: ${path.relative(ROOT, file)}`);
    }
  }
}

function demo_id(list: RowDataPacket[]): string {
  const row = list.find((r) => r.slug === DEMO_SLUG);
  return row ? String(row.store_id) : '?';
}

main().catch((e: { code?: string; message?: string }) => {
  console.error(`seed FAILED: ${e.code ?? ''} ${e.message ?? String(e)}`);
  process.exitCode = 1;
});
