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

// Move one tracked file into targetFolder (if needed) and persist its URL.
async function moveAndRefresh(doc, idField, urlField, targetFolder) {
  const fileId = doc[idField];
  if (!fileId) return { skipped: true };

  const before = await imagekit.getFileDetails(fileId);
  if (!before?.filePath) throw new Error('file not found on ImageKit');

  const parent = before.filePath.slice(0, before.filePath.lastIndexOf('/'));
  if (parent !== targetFolder) {
    await imagekit.moveFile({ sourceFilePath: before.filePath, destinationPath: targetFolder });
  }

  const after = await imagekit.getFileDetails(fileId); // URL changes with the path
  if (after?.url && after.url !== doc[urlField]) {
    doc[urlField] = after.url;
    await doc.save();
  }
  return { moved: parent !== targetFolder };
}

// Delete the folder only if ImageKit says nothing is left in it.
async function removeIfEmpty(folderPath) {
  try {
    const items = await imagekit.listFiles({ path: folderPath, limit: 1 });
    if (Array.isArray(items) && items.length === 0) {
      await imagekit.deleteFolder(folderPath);
    }
  } catch (err) {
    console.error(`Could not clean up folder ${folderPath}:`, err.message);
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
    const items = certificates.map(c => ({ doc: c, idField: 'fileId', urlField: 'fileUrl', label: `certificate ${c._id}` }));
    if (student.profilePhotoFileId) {
      items.push({ doc: student, idField: 'profilePhotoFileId', urlField: 'profilePhoto', label: 'profile photo' });
    }
    if (!items.length) return { moved: true, filesMoved: 0 };

    await ensureFolder(targetFolder);

    // Sequential on purpose: student.save() for the photo must not race,
    // and one failure must not hide the others.
    const failed = [];
    let filesMoved = 0;
    for (const it of items) {
      try {
        const r = await moveAndRefresh(it.doc, it.idField, it.urlField, targetFolder);
        if (r.moved) filesMoved++;
      } catch (err) {
        console.error(`Failed to sync ${it.label} for student ${studentId}:`, err.message);
        failed.push(it.label);
      }
    }

    if (oldFolder && oldFolder !== targetFolder) await removeIfEmpty(oldFolder);

    if (failed.length) {
      return {
        moved: false,
        filesMoved,
        failed,
        warning: `${failed.length} of ${items.length} file(s) could not be moved to the new folder. Their links still work; use "Re-sync files" to retry.`,
      };
    }
    return { moved: true, filesMoved };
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
