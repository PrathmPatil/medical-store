import fs from 'node:fs';
import path from 'node:path';
import { pool } from '../db';

async function main() {
  const dir = path.join(__dirname, '../../db/migrations');
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();
  console.log(`Running ${files.length} migrations against database…`);
  for (const file of files) {
    const sql = fs.readFileSync(path.join(dir, file), 'utf8');
    console.log(`→ ${file}`);
    await pool.query(sql);
  }
  console.log('Done.');
  await pool.end();
}

main().catch(async (err) => {
  console.error(err);
  await pool.end();
  process.exit(1);
});
