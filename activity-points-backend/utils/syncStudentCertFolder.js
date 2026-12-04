/**
 * utils/syncStudentCertFolder.js
 *
 * Keeps a student's ImageKit files in sync with their current
 * name / branch / batch. The folder scheme is
 *   /certificates/{branch}/{batch}/{studentName}
 *
 * Design (idempotent, per-file):
 *   - The source of truth for "which files belong to this student" is
 *     MongoDB: every Certificate.fileId plus Student.profilePhotoFileId.
 *   - Each file is looked up by fileId, moved with moveFile ONLY if it is
 *     not already in the target folder, then its fresh URL is saved back
 *     to Mongo immediately. So Mongo never points at a stale URL for a file
 *     that has moved, and one failed file never affects the others.
 *   - We never use moveFolder (async job + would drag along another
 *     student's files when two students share the same name) and never
 *     delete the old folder unless ImageKit reports it empty.
 *   - Because it just "makes reality match the student's current record",
 *     it is safe to run any number of times. `resyncStudentFiles` exposes
 *     that for retries / repair.
 *
 * Never throws: failures are logged and returned so the admin's edit is
 * never blocked.
 */

const Certificate = require('../models/Certificate');
const Student = require('../models/Student');
const imagekit = require('./imagekit');
const { buildStudentCertFolder } = require('./imagekitPaths');

// Create every segment of `folderPath` (ImageKit may not create missing
// parents on move). "Already exists" errors are expected and ignored.
async function ensureFolder(folderPath) {
  const segments = folderPath.split('/').filter(Boolean);
  for (let i = 0; i < segments.length; i++) {
    const parentFolderPath = '/' + segments.slice(0, i).join('/');
    try {
      await imagekit.createFolder({ folderName: segments[i], parentFolderPath });
    } catch (err) {
      // already exists -> fine. Anything else will surface on moveFile.
    }
  }
}

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

function errText(err) {
  // ImageKit SDK errors are plain objects: { message, help, ... }
  return err?.message || err?.help || (typeof err === 'string' ? err : JSON.stringify(err));
}

// Move one tracked file into targetFolder (if needed) and persist its URL.
// Uses updateOne (not doc.save()) so a legacy document that fails schema
// validation can never leave Mongo pointing at a stale URL after the file moved.
async function moveAndRefresh(doc, idField, urlField, targetFolder, Model, ensure) {
  const fileId = doc[idField];
  if (!fileId) throw new Error('no fileId stored in MongoDB');

  const before = await imagekit.getFileDetails(fileId);
  if (!before?.filePath) throw new Error('ImageKit returned no filePath for this fileId');

  const from = before.filePath;
  const parent = from.slice(0, from.lastIndexOf('/'));
  let after = before;
  const needsMove = parent !== targetFolder;

  if (needsMove) {
    await ensure();
    await imagekit.moveFile({ sourceFilePath: from, destinationPath: targetFolder });
    // Wait until ImageKit actually reports the new location (don't trust the call alone).
    for (let i = 0; i < 6; i++) {
      after = await imagekit.getFileDetails(fileId);
      if (after?.filePath?.startsWith(targetFolder + '/')) break;
      await sleep(500);
    }
    if (!after?.filePath?.startsWith(targetFolder + '/')) {
      throw new Error(`moveFile returned but file is still at ${after?.filePath}`);
    }
  }

  if (after?.url && after.url !== doc[urlField]) {
    await Model.updateOne({ _id: doc._id }, { $set: { [urlField]: after.url } });
  }
  return { status: needsMove ? 'moved' : 'already', from, to: after.filePath };
}

// Files that sit in the student's old folder but are tracked by NO record in
// MongoDB (e.g. uploaded by hand, or left over from older app versions).
// They can only belong to this folder, so move them too. Anything owned by a
// different record (e.g. another student with the same name) is left alone.
async function sweepUntracked(folders, targetFolder, trackedIds, details, ensure) {
  for (const folder of folders) {
    let items = [];
    try { items = await imagekit.listFiles({ path: folder, type: 'file', limit: 100 }); }
    catch (err) { details.push({ label: `list ${folder}`, status: 'failed', error: errText(err) }); continue; }

    for (const f of items) {
      if (!f.fileId || trackedIds.has(f.fileId)) continue;
      const owned = (await Certificate.exists({ fileId: f.fileId }))
                 || (await Student.exists({ profilePhotoFileId: f.fileId }));
      if (owned) continue; // belongs to someone else
      try {
        await ensure();
        await imagekit.moveFile({ sourceFilePath: f.filePath, destinationPath: targetFolder });
        details.push({ label: `untracked ${f.name}`, status: 'moved', from: f.filePath });
      } catch (err) {
        details.push({ label: `untracked ${f.name}`, status: 'failed', error: errText(err) });
      }
    }
  }
}

// Delete the folder only if ImageKit says nothing is left in it.
async function removeIfEmpty(folderPath) {
  try {
    const items = await imagekit.listFiles({ path: folderPath, limit: 1 });
    if (Array.isArray(items) && items.length === 0) {
      await imagekit.deleteFolder(folderPath);
    }
  } catch (err) {
    console.error(`Could not clean up folder ${folderPath}:`, errText(err));
  }
}

/**
 * Make every file belonging to `studentId` live under the folder that
 * matches the student's CURRENT name/branch/batch in MongoDB.
 * Optionally pass `oldFolder` to tidy it up afterwards if it ends up empty.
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

    // Create the destination only when something actually needs to move into it.
    let ensured = false;
    const ensure = async () => { if (!ensured) { await ensureFolder(targetFolder); ensured = true; } };

    // Sequential on purpose: one failure must not hide the others.
    const details = [];
    const sourceFolders = new Set();
    if (oldFolder && oldFolder !== targetFolder) sourceFolders.add(oldFolder);
    const trackedIds = new Set();

    for (const it of items) {
      trackedIds.add(it.doc[it.idField]);
      try {
        const r = await moveAndRefresh(it.doc, it.idField, it.urlField, targetFolder, it.Model, ensure);
        details.push({ label: it.label, ...r });
        const parent = r.from.slice(0, r.from.lastIndexOf('/'));
        if (parent !== targetFolder) sourceFolders.add(parent);
      } catch (err) {
        const error = errText(err);
        console.error(`Failed to sync ${it.label} for student ${studentId}:`, error);
        details.push({ label: it.label, status: 'failed', error });
      }
    }

    await sweepUntracked([...sourceFolders], targetFolder, trackedIds, details, ensure);
    for (const f of sourceFolders) await removeIfEmpty(f);

    const failed = details.filter(d => d.status === 'failed');
    const filesMoved = details.filter(d => d.status === 'moved').length;
    if (failed.length) {
      return {
        moved: false,
        filesMoved,
        failed: failed.map(f => f.label),
        details,
        warning: `${failed.length} file(s) could not be moved (${failed[0].label}: ${failed[0].error}). Their links still work; use "Re-sync files" to retry.`,
      };
    }
    return { moved: true, filesMoved, details };
  } catch (err) {
    console.error(`Failed to sync ImageKit files for student ${studentId}:`, err.message);
    return { moved: false, warning: 'Could not move certificate/profile files to match the update. Use "Re-sync files" to retry.' };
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
