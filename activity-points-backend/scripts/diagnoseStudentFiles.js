/**
 * scripts/diagnoseStudentFiles.js
 *
 * Read-only. Shows, for one student, what MongoDB believes vs where
 * ImageKit actually has each file, so we can see exactly why a move did
 * not happen. Changes nothing.
 *
 *   node scripts/diagnoseStudentFiles.js <registerNumber | studentId>
 */
require('dotenv').config();
const mongoose = require('mongoose');
const Student = require('../models/Student');
const Certificate = require('../models/Certificate');
const imagekit = require('../utils/imagekit');
const { buildStudentCertFolder } = require('../utils/imagekitPaths');

const msg = (e) => e?.message || e?.help || JSON.stringify(e);

async function where(label, fileId, dbUrl, target) {
  if (!fileId) return console.log(`  ${label}: NO fileId in MongoDB`);
  try {
    const d = await imagekit.getFileDetails(fileId);
    const parent = d.filePath.slice(0, d.filePath.lastIndexOf('/'));
    console.log(`  ${label}`);
    console.log(`     fileId     : ${fileId}`);
    console.log(`     ImageKit   : ${d.filePath}   ${parent === target ? '(in correct folder)' : '(NOT in target folder)'}`);
    console.log(`     URL in DB  : ${dbUrl === d.url ? 'matches ImageKit' : 'STALE -> ' + dbUrl}`);
  } catch (e) {
    console.log(`  ${label}: getFileDetails FAILED for fileId ${fileId}: ${msg(e)}`);
  }
}

async function main() {
  await mongoose.connect(process.env.MONGO_URI);
  const key = process.argv[2];
  if (!key) throw new Error('Usage: node scripts/diagnoseStudentFiles.js <registerNumber|studentId>');

  const q = mongoose.isValidObjectId(key) ? { _id: key } : { registerNumber: key };
  const s = await Student.findOne(q).populate('batch', 'name').populate('branch', 'name');
  if (!s) throw new Error('Student not found');

  const target = buildStudentCertFolder(s.branch?.name, s.batch?.name, s.name);
  console.log(`Student : ${s.name} (${s.registerNumber})  batch=${s.batch?.name} branch=${s.branch?.name}`);
  console.log(`Target  : ${target}\n`);

  const certs = await Certificate.find({ student: s._id });
  console.log(`Certificates in MongoDB: ${certs.length}`);
  for (const c of certs) await where(`certificate ${c._id} (${c.eventName || c.subcategory})`, c.fileId, c.fileUrl, target);

  console.log('\nProfile photo:');
  await where('profile photo', s.profilePhotoFileId, s.profilePhoto, target);

  console.log(`\nFiles ImageKit currently lists in target folder:`);
  try { (await imagekit.listFiles({ path: target, type: 'file' })).forEach(f => console.log('  ', f.filePath, f.fileId)); }
  catch (e) { console.log('  list failed:', msg(e)); }

  await mongoose.disconnect();
}
main().catch(e => { console.error(e.message || e); process.exit(1); });
