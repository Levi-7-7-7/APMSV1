/**
 * scripts/resyncCertFolders.js
 *
 * One-off / repair: for every student, make sure their ImageKit files sit in
 * /certificates/{branch}/{batch}/{studentName} and that Certificate.fileUrl /
 * Student.profilePhoto in MongoDB match. Safe to re-run (idempotent).
 *
 *   node scripts/resyncCertFolders.js            # all students
 *   node scripts/resyncCertFolders.js <studentId> # just one
 */
require('dotenv').config();
const mongoose = require('mongoose');
const Student = require('../models/Student');
const { resyncStudentFiles } = require('../utils/syncStudentCertFolder');

async function main() {
  await mongoose.connect(process.env.MONGO_URI);
  const only = process.argv[2];
  const students = only
    ? await Student.find({ _id: only }).select('_id name')
    : await Student.find().select('_id name');

  let ok = 0, warn = 0;
  for (const s of students) {
    const r = await resyncStudentFiles(s._id);
    if (r.warning) { warn++; console.warn(`[WARN] ${s.name} (${s._id}): ${r.warning}`); }
    else { ok++; if (r.filesMoved) console.log(`[OK] ${s.name}: moved ${r.filesMoved} file(s)`); }
  }
  console.log(`Done. ${ok} ok, ${warn} with warnings.`);
  await mongoose.disconnect();
}

main().catch(err => { console.error(err); process.exit(1); });
