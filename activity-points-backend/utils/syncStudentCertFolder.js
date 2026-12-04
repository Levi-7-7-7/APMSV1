/**
 * utils/syncStudentCertFolder.js
 *
 * Keeps a student's ImageKit files in sync with their current
 * name / branch / batch. Folder scheme:
 *   /certificates/{branch}/{batch}/{studentName}
 *
 * Design (idempotent, per-file, self-healing):
 *   - MongoDB decides which files belong to the student: every
 *     Certificate (fileId + fileUrl) plus Student.profilePhoto*.
 *   - Each file is located by fileId. If ImageKit says that id does not
 *     exist (ids can go stale, e.g. after an earlier folder-level move), the
 *     file is looked up by the file name taken from the stored URL in the
 *     student's target folder, old folder and any other batch/branch folder
 *     of the same name. When found, the Mongo fileId + URL are repaired.
 *   - Located files are moved with moveFile only if they are not already in
 *     the target folder, and Mongo is updated immediately (updateOne, so a
 *     legacy document failing schema validation can't leave a stale URL).
 *   - Records whose file cannot be found anywhere are reported as "missing"
 *     (never deleted automatically).
 *   - Leftover folders with this student's name in other batches/branches are
 *     deleted ONLY when ImageKit reports them completely empty.
 *   - No moveFolder (async job; would also drag along a same-named student).
 *
 * Never throws: failures are returned so the admin's edit is never blocked.
 */

const Certificate = require('../models/Certificate');
const Student = require('../models/Student');
const Batch = require('../models/Batch');
const Branch = require('../models/Branch');
const imagekit = require('./imagekit');
const { buildStudentCertFolder } = require('./imagekitPaths');

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

function errText(err) {
  // ImageKit SDK errors are plain objects: { message, help, ... }
  return err?.message || err?.help || (typeof err === 'string' ? err : JSON.stringify(err));
}

const isNotFound = (err) => /does not exist|not found|no such/i.test(errText(err) || '');

// Create every segment of `folderPath`. "Already exists" errors are ignored.
async function ensureFolder(folderPath) {
  const segments = folderPath.split('/').filter(Boolean);
  for (let i = 0; i < segments.length; i++) {
    const parentFolderPath = '/' + segments.slice(0, i).join('/');
    try {
      await imagekit.createFolder({ folderName: segments[i], parentFolderPath });
    } catch (err) { /* already exists -> fine */ }
  }
}

// "https://ik.imagekit.io/abc/certificates/CS/2023/Rahul/x.pdf?updatedAt=1" -> "/certificates/CS/2023/Rahul/x.pdf"
function pathFromUrl(url) {
  try {
    let p = decodeURIComponent(new URL(url).pathname);
    try {
      const ep = new URL(process.env.IMAGEKIT_URL_ENDPOINT).pathname.replace(/\/$/, '');
      if (ep && p.startsWith(ep + '/')) p = p.slice(ep.length);
    } catch (_) {}
    return p;
  } catch (_) { return null; }
}
const baseName = (p) => (p ? p.slice(p.lastIndexOf('/') + 1) : null);
const dirName  = (p) => (p && p.lastIndexOf('/') > 0 ? p.slice(0, p.lastIndexOf('/')) : null);

// Lists the files of a folder once per run (errors/missing folder -> []).
function makeFolderLister() {
  const cache = new Map();
  return async (folder) => {
    if (!cache.has(folder)) {
      let items = [];
      try { items = await imagekit.listFiles({ path: folder, type: 'file', limit: 1000 }); }
      catch (_) { items = []; }
      cache.set(folder, Array.isArray(items) ? items : []);
    }
    return cache.get(folder);
  };
}

// Find the file on ImageKit: by fileId first, then (if the id is stale) by the
// file name from the stored URL inside the folders it could be in.
async function locate(doc, idField, urlField, searchFolders, listFolder) {
  let firstErr = null;
  if (doc[idField]) {
    try {
      const d = await imagekit.getFileDetails(doc[idField]);
      if (d?.filePath) return { details: d, healed: false };
    } catch (err) {
      if (!isNotFound(err)) throw err;   // auth/network problem: don't mask it as "missing"
      firstErr = err;
    }
  }
  const urlPath = pathFromUrl(doc[urlField]);
  const name = baseName(urlPath);
  if (!name) return null;

  const folders = [dirName(urlPath), ...searchFolders].filter(Boolean);
  for (const folder of [...new Set(folders)]) {
    const hit = (await listFolder(folder)).find(f => f.name === name);
    if (hit) {
      const d = await imagekit.getFileDetails(hit.fileId);
      return { details: d, healed: true, staleReason: firstErr ? errText(firstErr) : 'no fileId' };
    }
  }
  return null;
}

// Move one tracked file into targetFolder (if needed) and persist id/URL.
async function moveAndRefresh(doc, idField, urlField, targetFolder, Model, ctx) {
  const found = await locate(doc, idField, urlField, ctx.searchFolders, ctx.listFolder);
  if (!found) return { status: 'missing', expected: baseName(pathFromUrl(doc[urlField])) };

  const fileId = found.details.fileId || doc[idField];
  const from = found.details.filePath;
  const parent = dirName(from);
  const needsMove = parent !== targetFolder;
  let after = found.details;

  if (needsMove) {
    await ctx.ensure();
    await imagekit.moveFile({ sourceFilePath: from, destinationPath: targetFolder });
    // Wait until ImageKit actually reports the new location.
    for (let i = 0; i < 6; i++) {
      after = await imagekit.getFileDetails(fileId);
      if (after?.filePath?.startsWith(targetFolder + '/')) break;
      await sleep(500);
    }
    if (!after?.filePath?.startsWith(targetFolder + '/')) {
      throw new Error(`moveFile returned but file is still at ${after?.filePath}`);
    }
  }

  const set = {};
  if (found.healed) set[idField] = fileId;
  if (after?.url && after.url !== doc[urlField]) set[urlField] = after.url;
  if (Object.keys(set).length) await Model.updateOne({ _id: doc._id }, { $set: set });

  ctx.trackedIds.add(fileId);
  return {
    status: needsMove ? 'moved' : (found.healed ? 'repaired' : 'already'),
    from, to: after.filePath, healed: found.healed,
  };
}

// Files in a folder this student used to live in that NO Mongo record owns
// (e.g. uploaded by hand). They can only belong to this folder, so move them.
// Files owned by another record (e.g. a same-named student) are left alone.
async function sweepUntracked(folder, targetFolder, ctx, details) {
  let items = [];
  try { items = await imagekit.listFiles({ path: folder, type: 'file', limit: 100 }); }
  catch (err) { return; }
  for (const f of items || []) {
    if (!f.fileId || ctx.trackedIds.has(f.fileId)) continue;
    const owned = (await Certificate.exists({ fileId: f.fileId }))
               || (await Student.exists({ profilePhotoFileId: f.fileId }));
    if (owned) continue;
    try {
      await ctx.ensure();
      await imagekit.moveFile({ sourceFilePath: f.filePath, destinationPath: targetFolder });
      details.push({ label: `untracked ${f.name}`, status: 'moved', from: f.filePath });
    } catch (err) {
      details.push({ label: `untracked ${f.name}`, status: 'failed', error: errText(err) });
    }
  }
}

// Delete the folder only if ImageKit says NOTHING (files or subfolders) is in it.
async function removeIfEmpty(folderPath) {
  try {
    const items = await imagekit.listFiles({ path: folderPath, type: 'all', limit: 1 });
    if (Array.isArray(items) && items.length === 0) {
      await imagekit.deleteFolder(folderPath);
      return true;
    }
  } catch (_) { /* folder doesn't exist, or not deletable: nothing to do */ }
  return false;
}

// Every /certificates/{branch}/{batch}/{studentName} folder this student could
// have lived in, other than the current one.
async function candidateOldFolders(studentName, targetFolder) {
  const [branches, batches] = await Promise.all([
    Branch.find().select('name').lean(),
    Batch.find().select('name').lean(),
  ]);
  const out = new Set();
  for (const br of branches || []) {
    for (const ba of batches || []) {
      const f = buildStudentCertFolder(br.name, ba.name, studentName);
      if (f && f !== targetFolder) out.add(f);
    }
  }
  return [...out];
}

/**
 * Make every file belonging to `studentId` live under the folder matching the
 * student's CURRENT name/branch/batch in MongoDB. `oldFolder` (optional) is the
 * folder they were in just before an edit.
 */
async function resyncStudentFiles(studentId, oldFolder = null) {
  try {
    const student = await Student.findById(studentId)
      .populate('batch', 'name')
      .populate('branch', 'name');
    if (!student) return { moved: false, warning: 'Student not found' };

    const targetFolder = buildStudentCertFolder(student.branch?.name, student.batch?.name, student.name);
    if (!targetFolder) return { moved: false, warning: 'Student has no batch/branch/name to build a folder from' };

    const certificates = await Certificate.find({ student: studentId });
    const items = certificates.map(c => ({ doc: c, Model: Certificate, idField: 'fileId', urlField: 'fileUrl', label: `certificate ${c._id}` }));
    if (student.profilePhotoFileId) {
      items.push({ doc: student, Model: Student, idField: 'profilePhotoFileId', urlField: 'profilePhoto', label: 'profile photo' });
    }

    const candidates = await candidateOldFolders(student.name, targetFolder);

    let ensured = false;
    const ctx = {
      trackedIds: new Set(items.map(i => i.doc[i.idField]).filter(Boolean)),
      listFolder: makeFolderLister(),
      searchFolders: [targetFolder, ...(oldFolder && oldFolder !== targetFolder ? [oldFolder] : []), ...candidates],
      ensure: async () => { if (!ensured) { await ensureFolder(targetFolder); ensured = true; } },
    };

    const details = [];
    const sourceFolders = new Set();
    if (oldFolder && oldFolder !== targetFolder) sourceFolders.add(oldFolder);

    // Sequential on purpose: one failure must not hide the others.
    for (const it of items) {
      try {
        const r = await moveAndRefresh(it.doc, it.idField, it.urlField, targetFolder, it.Model, ctx);
        details.push({ label: it.label, ...r });
        const parent = r.from && dirName(r.from);
        if (parent && parent !== targetFolder) sourceFolders.add(parent);
      } catch (err) {
        const error = errText(err);
        console.error(`Failed to sync ${it.label} for student ${studentId}:`, error);
        details.push({ label: it.label, status: 'failed', error });
      }
    }

    for (const f of sourceFolders) await sweepUntracked(f, targetFolder, ctx, details);

    // Clean up leftovers: every folder this student could have had elsewhere.
    // Only ever deletes a folder that is completely empty.
    const toClean = new Set([...sourceFolders, ...candidates]);
    toClean.delete(targetFolder);
    const cleanup = [...toClean];
    const removedFolders = [];
    for (let i = 0; i < cleanup.length; i += 5) {
      const chunk = cleanup.slice(i, i + 5);
      const res = await Promise.all(chunk.map(removeIfEmpty));
      res.forEach((ok, j) => { if (ok) removedFolders.push(chunk[j]); });
    }

    const failed  = details.filter(d => d.status === 'failed');
    const missing = details.filter(d => d.status === 'missing');
    const filesMoved    = details.filter(d => d.status === 'moved').length;
    const filesRepaired = details.filter(d => d.status === 'repaired').length;

    const parts = [];
    if (failed.length)  parts.push(`${failed.length} file(s) could not be moved (${failed[0].label}: ${failed[0].error})`);
    if (missing.length) parts.push(`${missing.length} record(s) point to files that no longer exist on ImageKit (e.g. "${missing[0].expected}")`);

    return {
      moved: parts.length === 0,
      filesMoved, filesRepaired, removedFolders,
      ...(failed.length  ? { failed: failed.map(f => f.label) } : {}),
      ...(missing.length ? { missing: missing.map(m => m.label) } : {}),
      details,
      ...(parts.length ? { warning: parts.join('. ') + '.' } : {}),
    };
  } catch (err) {
    console.error(`Failed to sync ImageKit files for student ${studentId}:`, errText(err));
    return { moved: false, warning: `Could not sync files: ${errText(err)}` };
  }
}

/**
 * Called by the admin PATCH route after Mongo has been updated.
 * @param before { name, branchName, batchName } — values before the edit
 * @param after  { name, branchName, batchName } — values after the edit
 */
async function syncStudentCertFolder(studentId, before, after) {
  const oldFolder = buildStudentCertFolder(before.branchName, before.batchName, before.name);
  const newFolder = buildStudentCertFolder(after.branchName, after.batchName, after.name);
  if (!oldFolder || !newFolder || oldFolder === newFolder) return { moved: false };
  return resyncStudentFiles(studentId, oldFolder);
}

module.exports = syncStudentCertFolder;
module.exports.resyncStudentFiles = resyncStudentFiles;
