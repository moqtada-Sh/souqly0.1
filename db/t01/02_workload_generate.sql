-- T01 step 2 (DBeaver variant of 02_workload.js)
-- Generates the Souqly marketplace workload as plain SQL statements with REAL
-- literal values sampled from shopdb_full. Run it, copy the `stmt` column into
-- a new SQL editor, TRUNCATE the digests, then execute that script (Alt+X).
-- Same statements and traffic mix as queries.js (perRound x rounds, capped).
-- Change @rounds to scale the run.

SET @rounds = 3;
SET @H = '/*+ MAX_EXECUTION_TIME(120000) */';
SET @last_order = (SELECT created_at  FROM orders ORDER BY id DESC LIMIT 1);
SET @last_event = (SELECT occurred_at FROM events ORDER BY id DESC LIMIT 1);
SET @since30 = QUOTE(DATE_FORMAT(@last_order - INTERVAL 30 DAY, '%Y-%m-%d %H:%i:%s'));
SET @since7  = QUOTE(DATE_FORMAT(@last_event - INTERVAL 7 DAY,  '%Y-%m-%d %H:%i:%s'));
SET @maxp = (SELECT MAX(id) FROM products);
SET @maxc = (SELECT MAX(id) FROM customers);
SET @maxo = (SELECT MAX(id) FROM orders);
SET @maxe = (SELECT MAX(id) FROM events);

WITH RECURSIVE
k AS (SELECT 1 AS i UNION ALL SELECT i + 1 FROM k WHERE i < 120),
-- random ids are materialized first (LIMIT stops the CTE merge, so RAND() runs once per row),
-- then joined on the primary key with id = rid (eq_ref: one PK lookup each, even on events).
rp AS (SELECT i, CAST(FLOOR(1 + RAND() * @maxp) AS UNSIGNED) AS rid FROM k LIMIT 1000),
rc AS (SELECT i, CAST(FLOOR(1 + RAND() * @maxc) AS UNSIGNED) AS rid FROM k LIMIT 1000),
ro AS (SELECT i, CAST(FLOOR(1 + RAND() * @maxo) AS UNSIGNED) AS rid FROM k LIMIT 1000),
re AS (SELECT i, CAST(FLOOR(1 + RAND() * @maxe) AS UNSIGNED) AS rid FROM k LIMIT 1000),
P AS (SELECT ROW_NUMBER() OVER () AS i, x.id, x.store_id, x.category, LOWER(SUBSTRING_INDEX(x.title, ' ', 1)) AS word
        FROM rp JOIN products x ON x.id = rp.rid),
C AS (SELECT ROW_NUMBER() OVER () AS i, x.id, x.store_id, x.email FROM rc JOIN customers x ON x.id = rc.rid),
O AS (SELECT ROW_NUMBER() OVER () AS i, x.id, x.store_id, x.customer_id, x.order_number FROM ro JOIN orders x ON x.id = ro.rid),
E AS (SELECT ROW_NUMBER() OVER () AS i, x.id, x.store_id, x.customer_id, x.session_id FROM re JOIN events x ON x.id = re.rid),
S AS (SELECT ROW_NUMBER() OVER (ORDER BY RAND()) AS i, id, slug FROM stores),
-- n = number of calls of one statement type
N AS (SELECT i FROM (WITH RECURSIVE m AS (SELECT 1 AS i UNION ALL SELECT i + 1 FROM m WHERE i < 400) SELECT i FROM m) t),
W AS (
  SELECT CONCAT('SELECT ', @H, ' id, tenant_id, name, slug, currency FROM stores WHERE slug = ', QUOTE(s.slug)) AS stmt
    FROM N JOIN S s ON s.i = 1 + (N.i % 200) WHERE N.i <= 10 * @rounds
  UNION ALL SELECT CONCAT('SELECT ', @H, ' id, sku, title, category, price, stock_qty FROM products WHERE store_id = ', p.store_id,
                          ' AND is_active = 1 ORDER BY created_at DESC LIMIT 24 OFFSET ', ELT(1 + N.i % 4, 0, 0, 24, 48))
    FROM N JOIN P p ON p.i = 1 + (N.i % 60) WHERE N.i <= 10 * @rounds
  UNION ALL SELECT CONCAT('SELECT ', @H, ' id, sku, title, price, stock_qty FROM products WHERE store_id = ', p.store_id,
                          ' AND is_active = 1 AND category = ', QUOTE(p.category), ' ORDER BY price LIMIT 24')
    FROM N JOIN P p ON p.i = 1 + ((N.i * 7) % 60) WHERE N.i <= 6 * @rounds
  UNION ALL SELECT CONCAT('SELECT ', @H, ' p.id, p.sku, p.title, p.category, p.price, p.stock_qty, s.name AS store_name, s.slug FROM products p JOIN stores s ON s.id = p.store_id WHERE p.store_id = ', p.store_id, ' AND p.id = ', p.id)
    FROM N JOIN P p ON p.i = 1 + ((N.i * 11) % 60) WHERE N.i <= 10 * @rounds
  UNION ALL SELECT CONCAT('SELECT ', @H, ' id, title, price FROM products WHERE store_id = ', p.store_id,
                          ' AND is_active = 1 AND title LIKE ', QUOTE(CONCAT('%', w.word, '%')), ' ORDER BY title LIMIT 24')
    FROM N JOIN P p ON p.i = 1 + ((N.i * 13) % 60) JOIN P w ON w.i = 1 + ((N.i * 17) % 60) WHERE N.i <= 5 * @rounds
  UNION ALL SELECT CONCAT('SELECT ', @H, ' id, store_id, title, price FROM products WHERE is_active = 1 AND title LIKE ',
                          QUOTE(CONCAT('%', w.word, '%')), ' ORDER BY price LIMIT 24')
    FROM N JOIN P w ON w.i = 1 + ((N.i * 19) % 60) WHERE N.i <= 3 * @rounds
  UNION ALL SELECT CONCAT('SELECT ', @H, ' id, first_name, last_name FROM customers WHERE store_id = ', c.store_id, ' AND email = ', QUOTE(c.email))
    FROM N JOIN C c ON c.i = 1 + (N.i % 60) WHERE N.i <= 4 * @rounds
  UNION ALL SELECT CONCAT('SELECT ', @H, ' id, order_number, status, total, created_at FROM orders WHERE store_id = ', o.store_id,
                          ' AND customer_id = ', o.customer_id, ' ORDER BY created_at DESC LIMIT 20')
    FROM N JOIN O o ON o.i = 1 + (N.i % 60) WHERE N.i <= 4 * @rounds
  UNION ALL SELECT CONCAT('SELECT ', @H, ' id, store_id, status, subtotal, shipping_fee, discount, total, created_at FROM orders WHERE store_id = ', o.store_id,
                          ' AND order_number = ', QUOTE(o.order_number))
    FROM N JOIN O o ON o.i = 1 + ((N.i * 7) % 60) WHERE N.i <= 4 * @rounds
  UNION ALL SELECT CONCAT('SELECT ', @H, ' oi.product_id, p.title, oi.quantity, oi.unit_price, oi.line_total FROM order_items oi JOIN products p ON p.id = oi.product_id WHERE oi.order_id = ', o.id)
    FROM N JOIN O o ON o.i = 1 + ((N.i * 11) % 60) WHERE N.i <= 4 * @rounds
  UNION ALL SELECT CONCAT('SELECT ', @H, ' provider, status, amount, currency, created_at FROM payments WHERE order_id = ', o.id)
    FROM N JOIN O o ON o.i = 1 + ((N.i * 13) % 60) WHERE N.i <= 4 * @rounds
  UNION ALL SELECT CONCAT('SELECT ', @H, ' product_id, MAX(occurred_at) AS last_seen FROM events WHERE store_id = ', e.store_id,
                          ' AND customer_id = ', e.customer_id, ' AND event_type = ''product_view'' GROUP BY product_id ORDER BY last_seen DESC LIMIT 10')
    FROM N JOIN (SELECT ROW_NUMBER() OVER () AS i, store_id, customer_id FROM E WHERE customer_id IS NOT NULL) e ON e.i = N.i
    WHERE N.i <= LEAST(1 * @rounds, 4)
  UNION ALL SELECT CONCAT('SELECT ', @H, ' id, event_type, product_id, occurred_at FROM events WHERE session_id = ', QUOTE(e.session_id), ' ORDER BY occurred_at')
    FROM N JOIN E e ON e.i = 1 + ((N.i * 7) % 60) WHERE N.i <= LEAST(1 * @rounds, 4)
  UNION ALL SELECT CONCAT('SELECT ', @H, ' id, order_number, customer_id, status, total, created_at FROM orders WHERE store_id = ', s.id,
                          ' AND status = ', QUOTE(ELT(1 + N.i % 5, 'pending', 'paid', 'fulfilled', 'shipped', 'delivered')), ' ORDER BY created_at DESC LIMIT 50')
    FROM N JOIN S s ON s.i = 1 + ((N.i * 7) % 200) WHERE N.i <= 3 * @rounds
  UNION ALL SELECT CONCAT('SELECT ', @H, ' COUNT(*) AS orders, SUM(total) AS revenue, AVG(total) AS aov FROM orders WHERE store_id = ', s.id,
                          ' AND created_at >= ', @since30, ' AND status NOT IN (''cancelled'', ''refunded'')')
    FROM N JOIN S s ON s.i = 1 + ((N.i * 11) % 200) WHERE N.i <= 2 * @rounds
  UNION ALL SELECT CONCAT('SELECT ', @H, ' DATE(created_at) AS d, COUNT(*) AS orders, SUM(total) AS revenue FROM orders WHERE store_id = ', s.id,
                          ' AND created_at >= ', @since30, ' GROUP BY d ORDER BY d')
    FROM N JOIN S s ON s.i = 1 + ((N.i * 13) % 200) WHERE N.i <= 2 * @rounds
  UNION ALL SELECT CONCAT('SELECT ', @H, ' oi.product_id, p.title, SUM(oi.quantity) AS units, SUM(oi.line_total) AS revenue FROM orders o JOIN order_items oi ON oi.order_id = o.id JOIN products p ON p.id = oi.product_id WHERE o.store_id = ', s.id,
                          ' AND o.created_at >= ', @since30, ' GROUP BY oi.product_id, p.title ORDER BY revenue DESC LIMIT 10')
    FROM N JOIN S s ON s.i = 1 + ((N.i * 17) % 200) WHERE N.i <= 1 * @rounds
  UNION ALL SELECT CONCAT('SELECT ', @H, ' p.provider, p.status, COUNT(*) AS n, SUM(p.amount) AS amount FROM payments p JOIN orders o ON o.id = p.order_id WHERE o.store_id = ', s.id,
                          ' AND o.created_at >= ', @since30, ' GROUP BY p.provider, p.status')
    FROM N JOIN S s ON s.i = 1 + ((N.i * 19) % 200) WHERE N.i <= 1 * @rounds
  UNION ALL SELECT CONCAT('SELECT ', @H, ' id, sku, title, stock_qty FROM products WHERE store_id = ', s.id, ' AND is_active = 1 AND stock_qty < 10 ORDER BY stock_qty LIMIT 50')
    FROM N JOIN S s ON s.i = 1 + ((N.i * 23) % 200) WHERE N.i <= 1 * @rounds
  UNION ALL SELECT CONCAT('SELECT ', @H, ' id, email, first_name, last_name, city, created_at FROM customers WHERE store_id = ', s.id, ' ORDER BY created_at DESC LIMIT 50')
    FROM N JOIN S s ON s.i = 1 + ((N.i * 29) % 200) WHERE N.i <= 1 * @rounds
  UNION ALL SELECT CONCAT('SELECT ', @H, ' event_type, COUNT(*) AS n FROM events WHERE store_id = ', s.id, ' AND occurred_at >= ', @since7, ' GROUP BY event_type')
    FROM N JOIN S s ON s.i = 1 + ((N.i * 31) % 200) WHERE N.i <= LEAST(1 * @rounds, 4)
  UNION ALL SELECT CONCAT('SELECT ', @H, ' DATE(created_at) AS d, COUNT(*) AS orders, SUM(total) AS gmv FROM orders WHERE created_at >= ', @since30, ' GROUP BY d ORDER BY d')
    FROM N WHERE N.i <= LEAST(1 * @rounds, 6)
  UNION ALL SELECT CONCAT('SELECT ', @H, ' t.id, t.name, t.plan, COUNT(s.id) AS stores FROM tenants t LEFT JOIN stores s ON s.tenant_id = t.id GROUP BY t.id, t.name, t.plan ORDER BY t.id')
    FROM N WHERE N.i <= LEAST(1 * @rounds, 6)
)
SELECT CONCAT(stmt, ';') AS stmt FROM W ORDER BY RAND();
