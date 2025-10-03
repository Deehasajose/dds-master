import express from 'express';
import pool from '../db.js';


const router = express.Router();



// Get all deliveries
router.get('/deliveries', async (_req, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT id, department, litres, priority, status, requested_by
       FROM deliveries
       ORDER BY id DESC`
    );
    res.json(rows);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to fetch deliveries' });
  }
});


/* 
// list deliveries
router.get('/deliveries', async (req, res) => {
  try {
    const rows = await pool.query('SELECT * FROM deliveries ORDER BY date DESC');
    res.json(rows.rows);
  } catch (err) {
    res.status(500).json({ error: 'db_error' });
  }
});
**/

// Mark a delivery as delivered
router.put('/deliveries/:id/deliver', async (req, res) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // 1. Get litres for this delivery
    const { rows } = await client.query(
      'SELECT litres FROM deliveries WHERE id = $1',
      [req.params.id]
    );
    if (!rows.length) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Delivery not found' });
    }
    const deliveredLitres = Number(rows[0].litres);

    // 2. Get current stock
    const stockRes = await client.query('SELECT total_litres FROM stock LIMIT 1');
    const currentStock = Number(stockRes.rows[0].total_litres);
    if (deliveredLitres > currentStock) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'Not enough stock to deliver' });
    }

    // 3. Update delivery status
    await client.query(
      `UPDATE deliveries SET status = 'Delivered' WHERE id = $1`,
      [req.params.id]
    );
    // 4. Deduct from stock
    await client.query(
      'UPDATE stock SET total_litres = total_litres - $1',
      [deliveredLitres]
    );
    await client.query('COMMIT');
    res.json({ success: true });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error(err);
    res.status(500).json({ error: 'Update failed' });
  } finally {
    client.release();
  }
});


/*
// update status
router.put('/deliveries/:id/status', async (req, res) => {
  try {
    const id = Number(req.params.id);
    const { status } = req.body;
    if (!['pending','in_transit','delivered'].includes(status)) {
      return res.status(400).json({ error: 'invalid_status' });
    }
    const updated = await pool.query('UPDATE deliveries SET status = $1, updated_at = NOW() WHERE id = $2', [status, id]);
    if (!updated.rowCount) return res.status(404).json({ error: 'not_found' });
    const row = await pool.query('SELECT * FROM deliveries WHERE id = $1', [id]);
    res.json(row.rows[0]);
  } catch (err) {
    res.status(500).json({ error: 'db_error' });
  }
});
**/
// create order (maps to deliveries table)
router.post('/orders', async (req, res) => {
  try {
    const { department, liters: litres, priority, date, requested_by } = req.body;
    
    if (!department || !litres || !priority || !date || !requested_by) {
      return res.status(400).json({ error: 'missing_fields' });
    }

    const { rows } = await pool.query(
      'INSERT INTO deliveries (status, department, litres, priority, date, requested_by) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id',
      ['pending', department, litres, priority, date, requested_by]
    );
    if (!rows.length) {
      return res.status(500).json({ error: 'insert_failed' });
    }
    const { id } = rows[0];
    const newRow = await pool.query('SELECT * FROM deliveries WHERE id = $1', [id]);
    res.status(201).json(newRow.rows[0]);
  } catch (err) {
    res.status(500).json({ error: 'db_error' + err.message });
  }
});

// stats
router.get('/stats', async (req, res) => {
  try {
    const total = await pool.query('SELECT COUNT(*) as cnt FROM deliveries');
    const pending = await pool.query('SELECT COUNT(*) as cnt FROM deliveries WHERE status = $1', ['pending']);
    const in_transit = await pool.query('SELECT COUNT(*) as cnt FROM deliveries WHERE status = $1', ['in_transit']);
    const delivered = await pool.query('SELECT COUNT(*) as cnt FROM deliveries WHERE status = $1', ['delivered']);
    res.json({
      total: total.rows[0].cnt,
      pending: pending.rows[0].cnt,
      in_transit: in_transit.rows[0].cnt,
      delivered: delivered.rows[0].cnt
    });
  } catch (err) {
    res.status(500).json({ error: 'db_error' + err.message });
  }
});

// Get current stock level
router.get('/stock', async (_req, res) => {
  try {
    const { rows } = await pool.query('SELECT total_litres FROM stock LIMIT 1');
    if (!rows.length) return res.status(404).json({ error: 'No stock found' });

    res.json({ total_litres: rows[0].total_litres });
  } catch (err) {
    res.status(500).json({ error: 'db_error: ' + err.message });
  }
});

// Update stock level
router.post('/update_stock', async (req, res) => {
  try {
    const { total_litres } = req.body;
    if (typeof total_litres !== 'number' || total_litres < 0) {
      return res.status(400).json({ error: 'Invalid stock value' });
    }
    await pool.query('UPDATE stock SET total_litres = $1', [total_litres]);
    res.json({ success: true, total_litres });
  } catch (err) {
    res.status(500).json({ error: 'db_error: ' + err.message });
  }
});

export default router;
