const path = require('path');
const express = require('express');
const Database = require('better-sqlite3');

const app = express();
const PORT = process.env.PORT || 3000;

const db = new Database(path.join(__dirname, 'data', 'app.db'));
initDb();

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

app.get('/health', (_req, res) => {
  res.json({ ok: true, now: new Date().toISOString() });
});

app.get('/api/config', (_req, res) => {
  const classes = db.prepare('SELECT class_id, class_name, grade, subject FROM classes WHERE active = 1 ORDER BY class_id').all();
  const students = db.prepare('SELECT student_id, class_id, seat_no, name FROM students WHERE active = 1 ORDER BY class_id, seat_no').all();
  const tags = db.prepare('SELECT tag_id, category, label, severity, color, default_follow_up FROM tags ORDER BY severity DESC, tag_id').all();
  const seatMap = db.prepare('SELECT class_id, row_no AS row, col_no AS col, student_id FROM seat_map ORDER BY class_id, row_no, col_no').all();

  const classMap = {};
  classes.forEach(c => {
    classMap[c.class_id] = { ...c, lesson_options: [] };
  });

  db.prepare('SELECT class_id, lesson_name FROM class_lessons ORDER BY class_id, lesson_order').all().forEach(item => {
    if (classMap[item.class_id]) classMap[item.class_id].lesson_options.push(item.lesson_name);
  });

  res.json({
    classes: Object.values(classMap),
    students,
    tags,
    seatMap
  });
});

app.get('/api/records', (req, res) => {
  const classId = String(req.query.class_id || '').trim();
  const classDate = String(req.query.class_date || '').trim();
  const lesson = String(req.query.lesson || '').trim();

  const rows = db.prepare(`
    SELECT r.record_id, r.created_at, r.class_date, r.teacher, r.class_id, r.student_id, r.unit, r.lesson,
           r.tag_id, r.note, r.follow_up, r.resolved, r.status,
           s.seat_no AS student_number, s.name AS student_name,
           t.label AS tag_label, t.color AS tag_color, t.severity
    FROM records r
    LEFT JOIN students s ON s.student_id = r.student_id
    LEFT JOIN tags t ON t.tag_id = r.tag_id
    WHERE (? = '' OR r.class_id = ?)
      AND (? = '' OR r.class_date = ?)
      AND (? = '' OR r.lesson = ?)
    ORDER BY r.created_at DESC
  `).all(classId, classId, classDate, classDate, lesson, lesson);

  res.json(rows);
});

app.post('/api/records', (req, res) => {
  const body = req.body || {};

  const classId = normalizeText(body.class_id);
  const classDate = normalizeDate(body.class_date);
  const lesson = String(body.lesson || '').trim();
  const teacher = String(body.teacher || '').trim();
  const unit = String(body.unit || '').trim();
  const note = String(body.note || '').trim();
  const tagId = normalizeText(body.tag_id);
  const ids = Array.isArray(body.student_ids) ? body.student_ids.map(normalizeText).filter(Boolean) : [];

  if (!classId) return res.status(400).json({ message: 'class_id 必填' });
  if (!classDate) return res.status(400).json({ message: 'class_date 必填 (YYYY-MM-DD)' });
  if (!lesson) return res.status(400).json({ message: 'lesson 必填' });
  if (!tagId) return res.status(400).json({ message: 'tag_id 必填' });
  if (!ids.length) return res.status(400).json({ message: '請至少選 1 位學生' });

  const tag = db.prepare('SELECT default_follow_up FROM tags WHERE tag_id = ?').get(tagId);
  const followUp = tag ? Number(tag.default_follow_up) : 0;

  const insert = db.prepare(`
    INSERT INTO records
      (record_id, created_at, class_date, teacher, class_id, student_id, unit, lesson, tag_id, note, follow_up, resolved, status)
    VALUES
      (@record_id, @created_at, @class_date, @teacher, @class_id, @student_id, @unit, @lesson, @tag_id, @note, @follow_up, 0, 'open')
  `);

  const now = new Date();
  const createdAt = now.toISOString().replace('T', ' ').slice(0, 19);
  const baseId = now.toISOString().replace(/[-:.TZ]/g, '').slice(0, 17);

  const tx = db.transaction(() => {
    ids.forEach((studentId, idx) => {
      insert.run({
        record_id: `R${baseId}-${String(idx + 1).padStart(2, '0')}`,
        created_at: createdAt,
        class_date: classDate,
        teacher,
        class_id: classId,
        student_id: studentId,
        unit,
        lesson,
        tag_id: tagId,
        note,
        follow_up: followUp
      });
    });
  });

  tx();
  res.json({ success: true, inserted: ids.length, message: `已儲存 ${ids.length} 筆` });
});

app.post('/api/admin/seed', (req, res) => {
  const body = req.body || {};
  if (body.admin_key !== (process.env.ADMIN_KEY || 'admin123')) {
    return res.status(403).json({ message: 'admin_key 錯誤' });
  }

  const classes = Array.isArray(body.classes) ? body.classes : [];
  const students = Array.isArray(body.students) ? body.students : [];
  const tags = Array.isArray(body.tags) ? body.tags : [];
  const seatMap = Array.isArray(body.seat_map) ? body.seat_map : [];
  const lessons = Array.isArray(body.lessons) ? body.lessons : [];

  const tx = db.transaction(() => {
    classes.forEach(c => db.prepare('INSERT OR REPLACE INTO classes (class_id, class_name, grade, subject, active) VALUES (?, ?, ?, ?, ?)').run(
      normalizeText(c.class_id), String(c.class_name || ''), String(c.grade || ''), String(c.subject || ''), Number(c.active ?? 1)
    ));

    students.forEach(s => db.prepare('INSERT OR REPLACE INTO students (student_id, class_id, seat_no, name, active) VALUES (?, ?, ?, ?, ?)').run(
      normalizeText(s.student_id), normalizeText(s.class_id), String(s.seat_no || ''), String(s.name || ''), Number(s.active ?? 1)
    ));

    tags.forEach(t => db.prepare('INSERT OR REPLACE INTO tags (tag_id, category, label, severity, color, default_follow_up) VALUES (?, ?, ?, ?, ?, ?)').run(
      normalizeText(t.tag_id), String(t.category || ''), String(t.label || ''), Number(t.severity || 0), normalizeColor(t.color), Number(t.default_follow_up || 0)
    ));

    seatMap.forEach(s => db.prepare('INSERT OR REPLACE INTO seat_map (class_id, row_no, col_no, student_id) VALUES (?, ?, ?, ?)').run(
      normalizeText(s.class_id), Number(s.row || 0), Number(s.col || 0), normalizeText(s.student_id)
    ));

    lessons.forEach(l => db.prepare('INSERT OR REPLACE INTO class_lessons (class_id, lesson_name, lesson_order) VALUES (?, ?, ?)').run(
      normalizeText(l.class_id), String(l.lesson_name || ''), Number(l.lesson_order || 999)
    ));
  });

  tx();
  res.json({ success: true, message: '種子資料匯入完成' });
});

app.listen(PORT, () => {
  // eslint-disable-next-line no-console
  console.log(`Server running on http://localhost:${PORT}`);
});

function initDb() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS classes (
      class_id TEXT PRIMARY KEY,
      class_name TEXT NOT NULL,
      grade TEXT DEFAULT '',
      subject TEXT DEFAULT '',
      active INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS class_lessons (
      class_id TEXT NOT NULL,
      lesson_name TEXT NOT NULL,
      lesson_order INTEGER NOT NULL DEFAULT 999,
      PRIMARY KEY (class_id, lesson_name)
    );

    CREATE TABLE IF NOT EXISTS students (
      student_id TEXT PRIMARY KEY,
      class_id TEXT NOT NULL,
      seat_no TEXT NOT NULL,
      name TEXT NOT NULL,
      active INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS seat_map (
      class_id TEXT NOT NULL,
      row_no INTEGER NOT NULL,
      col_no INTEGER NOT NULL,
      student_id TEXT NOT NULL,
      PRIMARY KEY (class_id, row_no, col_no)
    );

    CREATE TABLE IF NOT EXISTS tags (
      tag_id TEXT PRIMARY KEY,
      category TEXT DEFAULT '',
      label TEXT NOT NULL,
      severity INTEGER NOT NULL DEFAULT 0,
      color TEXT NOT NULL DEFAULT 'gray',
      default_follow_up INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS records (
      record_id TEXT PRIMARY KEY,
      created_at TEXT NOT NULL,
      class_date TEXT NOT NULL,
      teacher TEXT DEFAULT '',
      class_id TEXT NOT NULL,
      student_id TEXT NOT NULL,
      unit TEXT DEFAULT '',
      lesson TEXT NOT NULL,
      tag_id TEXT NOT NULL,
      note TEXT DEFAULT '',
      follow_up INTEGER NOT NULL DEFAULT 0,
      resolved INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'open'
    );
  `);
}

function normalizeText(v) {
  return String(v || '').trim();
}

function normalizeDate(v) {
  const t = String(v || '').trim();
  const m = t.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return m ? t : '';
}

function normalizeColor(v) {
  const c = String(v || '').trim().toLowerCase();
  const allow = ['yellow', 'orange', 'red', 'green', 'gray', 'blue'];
  return allow.includes(c) ? c : 'gray';
}
