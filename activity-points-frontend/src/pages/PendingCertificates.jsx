import React, { useEffect, useMemo, useRef, useState } from 'react';
import useBackClose from '../hooks/useBackClose';
import { createPortal } from 'react-dom';
import { useSearchParams } from 'react-router-dom';
import { Loader2, Award, Eye, AlertCircle, X, Edit2, Check, ChevronLeft, ChevronRight, Clock } from 'lucide-react';
import tutorAxios from '../api/tutorAxios';
import CertModal from '../components/CertModal';
import { getCached, setCached, clearCached, isSessionCached } from '../utils/pageDataCache';
import useTutorTabContext from '../context/TutorTabContext';
import '../css/PendingCertificates.css';

const CACHE_KEY = 'tutor-pending';

const PendingCertificates = () => {
  // Provided by TutorDashboard via TutorTabContext — lets us nudge the
  // bottom-nav badge count to refresh immediately after an
  // approve/reject/reassign, instead of waiting for its own poll.
  // refreshToken bumps whenever the top-bar refresh button is tapped.
  const { refreshPendingCount, refreshToken, triggerRefresh } = useTutorTabContext();
  const lastRefreshToken = useRef(refreshToken);

  const cached = getCached(CACHE_KEY);
  const [pendingCerts, setPendingCerts]   = useState(cached?.pendingCerts ?? []);
  const [loading, setLoading]             = useState(!cached);
  const [processingId, setProcessingId]   = useState(null);
  const [modalUrl, setModalUrl]           = useState(null);
  const [modalFile, setModalFile]         = useState('');
  const [categories, setCategories]       = useState(cached?.categories ?? []);

  // Which student's certificate queue is currently open. null = show the
  // student list (grouped, WhatsApp-chat-list style) instead of every
  // single certificate card flattened out.
  const [selectedStudentId, setSelectedStudentId] = useState(null);

  // Deep-link support: a "new certificate" push notification's data.link
  // points here with ?studentId=<id>&certId=<id> so tapping it lands the
  // tutor directly in that student's queue instead of the generic list,
  // with the specific certificate that triggered the notification
  // visually highlighted and scrolled into view.
  const [searchParams, setSearchParams] = useSearchParams();
  const [highlightedCertId, setHighlightedCertId] = useState(null);

  // Reject modal state
  const [rejectingCert, setRejectingCert] = useState(null);
  useBackClose(Boolean(rejectingCert), () => setRejectingCert(null));
  const [rejectReason, setRejectReason]   = useState('');
  const [rejectError, setRejectError]     = useState('');

  // Edit category/subcategory/level modal state
  const [editingCert, setEditingCert]     = useState(null);
  useBackClose(Boolean(editingCert), () => setEditingCert(null));
  const [editCatId, setEditCatId]         = useState('');
  const [editSubcat, setEditSubcat]       = useState('');
  const [editLevel, setEditLevel]         = useState('');
  const [editPrize, setEditPrize]         = useState('');
  const [editSaving, setEditSaving]       = useState(false);

  const prizeLevels = ['Participation', 'First', 'Second', 'Third'];

  // Lock the background page scroll whenever any modal is open — otherwise
  // on touch devices, scrolling inside the modal also scrolls the
  // certificate list behind it (the overlay doesn't stop scroll by itself).
  useEffect(() => {
    const anyModalOpen = !!(modalUrl || rejectingCert || editingCert);
    if (anyModalOpen) {
      const prevOverflow = document.body.style.overflow;
      document.body.style.overflow = 'hidden';
      return () => { document.body.style.overflow = prevOverflow; };
    }
  }, [modalUrl, rejectingCert, editingCert]);

  const fetchPending = async () => {
    setLoading(true);
    try {
      const [certRes, catRes] = await Promise.all([
        tutorAxios.get('/tutors/certificates/pending'),
        tutorAxios.get('/categories'),
      ]);
      const nextPending = certRes.data || [];
      const nextCategories = catRes.data.categories || [];
      setPendingCerts(nextPending);
      setCategories(nextCategories);
      setCached(CACHE_KEY, { pendingCerts: nextPending, categories: nextCategories });
    } catch (err) {
      console.error('Error fetching pending certificates:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    // Reuse cached data on a plain remount (e.g. tapping back to this tab);
    // only hit the network on first-ever load or when the global refresh
    // button bumps refreshToken.
    const isRefresh = refreshToken !== undefined && refreshToken !== lastRefreshToken.current;
    lastRefreshToken.current = refreshToken;
    // False on a cold start even though this component's top-level
    // getCached(CACHE_KEY) call (for instant paint) has already run —
    // that's just a passive read, not a real fetch, so it doesn't mark
    // the key session-fetched. See pageDataCache.js for why.
    const alreadySessionCached = isSessionCached(CACHE_KEY);
    const existing = getCached(CACHE_KEY);
    // A notification deep-link must use fresh pending data. The certificate
    // can be newer than the session cache, and the cache may not contain it.
    const hasCertDeepLink = !!new URLSearchParams(window.location.search).get('certId');
    if (existing && !isRefresh && alreadySessionCached && !hasCertDeepLink) {
      setPendingCerts(existing.pendingCerts);
      setCategories(existing.categories);
      setLoading(false);
      return;
    }
    fetchPending();
  }, [refreshToken]);

  // Group flat pendingCerts (already oldest-first from the backend) into
  // per-student queues. Iterating in that order and pushing each student's
  // first appearance to `order` means: whichever student has been waiting
  // the longest (oldest single pending certificate) appears first in the
  // list — "whoever posted first is first" — while every certificate for
  // that student, old and new, is collected in their own queue.
  const studentGroups = useMemo(() => {
    const byId = new Map();
    const order = [];
    for (const cert of pendingCerts) {
      const sid = cert.student?._id || cert.student;
      if (!sid) continue;
      if (!byId.has(sid)) {
        byId.set(sid, { student: cert.student, certs: [] });
        order.push(sid);
      }
      byId.get(sid).certs.push(cert);
    }
    return order.map(sid => byId.get(sid));
  }, [pendingCerts]);

  // One-time consumption of ?studentId= from a notification tap. Runs
  // once pending certs have loaded (so the group actually exists to
  // select), then removes the param so it doesn't override manual
  // "All students" navigation afterwards.
  useEffect(() => {
    const studentIdParam = searchParams.get('studentId');
    const certIdParam = searchParams.get('certId');

    if ((!studentIdParam && !certIdParam) || loading) return;

    // The certificate id is the authoritative target. If an older push
    // notification (or a stale link) has a missing/wrong studentId, derive
    // the student from the freshly fetched certificate list instead of
    // silently falling back to the generic student list.
    let targetStudentId = studentIdParam;
    if (certIdParam) {
      const targetCert = pendingCerts.find(c => String(c._id) === String(certIdParam));
      const certStudentId = targetCert?.student?._id || targetCert?.student;
      if (certStudentId) targetStudentId = String(certStudentId);
    }

    if (targetStudentId) {
      const exists = studentGroups.some(
        g => String(g.student?._id || g.student) === String(targetStudentId)
      );
      if (exists) setSelectedStudentId(targetStudentId);
    }

    if (certIdParam) {
      setHighlightedCertId(certIdParam);
    }

    // Consume the deep-link only after the fresh data has been loaded and
    // the target has been resolved. The selected state above survives the
    // query-string cleanup.
    setSearchParams({}, { replace: true });
    // Scrolling is handled after selectedStudentId has rendered its actual
    // certificate cards below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, studentGroups, pendingCerts, searchParams, setSearchParams]);

  // Once the notification-selected student is rendered, wait for the card
  // to exist before scrolling. This fixes the race introduced by the
  // grouped student queue: setting selectedStudentId causes a second render.
  useEffect(() => {
    if (!highlightedCertId || !selectedStudentId || loading) return;
    let attempts = 0;
    let rafId;
    let timeoutId;
    const scrollToCard = () => {
      const el = document.getElementById(`pending-card-${highlightedCertId}`);
      if (el) {
        // The grouped queue is rendered after selectedStudentId changes, so
        // only scroll once the exact certificate card exists in the DOM.
        el.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' });
        return;
      }
      if (++attempts < 30) {
        rafId = requestAnimationFrame(() => {
          timeoutId = setTimeout(scrollToCard, 80);
        });
      }
    };
    const t = setTimeout(scrollToCard, 50);
    const clearHighlight = setTimeout(() => setHighlightedCertId(null), 4000);
    return () => { cancelAnimationFrame(rafId); clearTimeout(timeoutId); clearTimeout(t); clearTimeout(clearHighlight); };
  }, [highlightedCertId, selectedStudentId, loading]);

  const selectedGroup = selectedStudentId
    ? studentGroups.find(g => (g.student?._id || g.student) === selectedStudentId)
    : null;

  // If the student currently open no longer has any pending certificates
  // (e.g. the tutor just approved/rejected their last one), automatically
  // drop back to the student list instead of showing an empty detail view.
  useEffect(() => {
    if (selectedStudentId && !loading && !selectedGroup) {
      setSelectedStudentId(null);
    }
  }, [selectedStudentId, selectedGroup, loading]);

  const timeAgo = (dateStr) => {
    if (!dateStr) return '';
    const diffMs = Date.now() - new Date(dateStr).getTime();
    const mins = Math.floor(diffMs / 60000);
    if (mins < 1) return 'just now';
    if (mins < 60) return `${mins}m ago`;
    const hrs = Math.floor(mins / 60);
    if (hrs < 24) return `${hrs}h ago`;
    const days = Math.floor(hrs / 24);
    return `${days}d ago`;
  };

  const getPotentialPoints = (cert) => {
    if (!cert?.category) return 0;
    const sub = cert.category.subcategories?.find(
      s => s.name.toLowerCase() === cert.subcategory?.toLowerCase()
    );
    if (!sub) return 0;
    if (sub.fixedPoints != null) return sub.fixedPoints;
    if (sub.levels && cert.level && cert.prizeType) {
      const lvl   = sub.levels.find(l => l.name === cert.level);
      const prize = lvl?.prizes.find(p => p.type === cert.prizeType);
      return prize?.points ?? 0;
    }
    return 0;
  };

  // ── Approve ──
  const handleApprove = async (certId) => {
    if (!window.confirm('Approve this certificate?')) return;
    setProcessingId(certId);
    try {
      await tutorAxios.post(`/tutors/certificates/${certId}/approve`);
      await fetchPending();
      refreshPendingCount?.();
      triggerRefresh?.();
      // Approval changes the student's total points and adds to their
      // approved list — invalidate those cached pages so switching to
      // Students/Approved doesn't show stale numbers.
      clearCached('tutor-students');
      clearCached('tutor-approved');
    } catch (err) {
      alert(err.response?.data?.error || 'Failed to approve certificate');
    } finally {
      setProcessingId(null);
    }
  };

  // ── Reject modal ──
  const openRejectModal = (cert) => {
    setRejectingCert(cert);
    setRejectReason('');
    setRejectError('');
  };
  const closeRejectModal = () => {
    setRejectingCert(null);
    setRejectReason('');
    setRejectError('');
  };
  const submitReject = async () => {
    if (!rejectReason.trim()) {
      setRejectError('Please provide a reason for rejection so the student knows what to fix.');
      return;
    }
    setProcessingId(rejectingCert._id);
    closeRejectModal();
    try {
      await tutorAxios.post(`/tutors/certificates/${rejectingCert._id}/reject`, {
        reason: rejectReason.trim(),
      });
      await fetchPending();
      refreshPendingCount?.();
      triggerRefresh?.();
    } catch (err) {
      alert(err.response?.data?.error || 'Failed to reject certificate');
    } finally {
      setProcessingId(null);
    }
  };

  // ── Edit category/subcategory/level ──
  const openEditModal = (cert) => {
    setEditingCert(cert);
    setEditCatId(cert.category?._id || '');
    setEditSubcat(cert.subcategory || '');
    setEditLevel(cert.level || '');
    setEditPrize(cert.prizeType || '');
    setEditSaving(false);
  };
  const closeEditModal = () => {
    setEditingCert(null);
  };

  const editCategory = categories.find(c => c._id === editCatId);
  const editSubcats = editCategory?.subcategories || [];
  const editCurrentSub = editSubcats.find(s => s.name === editSubcat);
  const editHasLevels = editCurrentSub?.levels?.length > 0;

  // The specific level object currently selected, and the *actual* prize
  // options it defines (some subcategories, e.g. "Professional Body
  // Competitions", only ever define a "Participation" prize — not all 4).
  const editLevelObj = editCurrentSub?.levels?.find(l => l.name === editLevel);
  const editPrizeItems = editLevelObj?.prizes || [];

  const getEditPoints = () => {
    if (!editCurrentSub) return null;
    if (editCurrentSub.fixedPoints != null) return editCurrentSub.fixedPoints;
    if (editHasLevels && editLevel && editPrize) {
      const lvl = editCurrentSub.levels.find(l => l.name === editLevel);
      const prize = lvl?.prizes.find(p => p.type === editPrize);
      return prize?.points ?? null;
    }
    return null;
  };

  const submitEdit = async () => {
    if (!editCatId || !editSubcat) { alert('Please select category and subcategory'); return; }
    setEditSaving(true);
    try {
      await tutorAxios.patch(`/tutors/certificates/${editingCert._id}/reassign`, {
        categoryId: editCatId,
        subcategoryName: editSubcat,
        level: editLevel || '',
        prizeType: editPrize || '',
      });
      closeEditModal();
      await fetchPending();
    } catch (err) {
      alert(err.response?.data?.error || 'Failed to update certificate. The backend may not support this yet.');
    } finally {
      setEditSaving(false);
    }
  };

  const openModal = (cert) => {
    const ext  = cert.fileUrl?.split('.').pop()?.split('?')[0] || 'jpg';
    const name = `${cert.student?.name || 'certificate'}_${cert.subcategory || ''}.${ext}`;
    setModalFile(name);
    setModalUrl(cert.fileUrl);
  };

  if (loading) return <p className="pending-loading"><Loader2 size={16} className="icon-spin pc-inline-icon"/> Loading pending certificates…</p>;
  if (!pendingCerts.length) return (
    <div className="pending-loading" style={{ textAlign: 'center', padding: '3rem 1rem' }}>
      <Award size={48} style={{ color: '#22c55e', marginBottom: '0.5rem' }} />
      <p style={{ color: '#15803d', fontWeight: 600 }}>All caught up! No pending certificates.</p>
    </div>
  );

  return (
    <div className="pending-container">
      {/* Image/PDF viewer modal */}
      {modalUrl && (
        <CertModal
          url={modalUrl}
          fileName={modalFile}
          onClose={() => { setModalUrl(null); setModalFile(''); }}
        />
      )}

      {/* Reject reason modal — portaled to document.body so this fixed
          overlay positions against the viewport instead of the swipeable
          tab track (which has its own CSS transform; see PendingCertificates
          bug notes). */}
      {rejectingCert && createPortal(
        <div className="reject-overlay" onClick={e => { if (e.target === e.currentTarget) closeRejectModal(); }}>
          <div className="reject-modal">
            <div className="reject-modal-header">
              <div className="reject-modal-title">
                <AlertCircle size={20} className="reject-icon" />
                <span>Reject Certificate</span>
              </div>
              <button className="reject-close-btn" onClick={closeRejectModal}><X size={18}/></button>
            </div>
            <div className="reject-modal-body">
              <div className="reject-cert-info">
                <strong>{rejectingCert.student?.name}</strong>
                <span> — {rejectingCert.category?.name} / {rejectingCert.subcategory}</span>
              </div>
              <label className="reject-label">
                Reason for rejection <span className="reject-required">*</span>
                <span className="reject-hint">The student will see this message.</span>
              </label>
              <textarea
                className="reject-textarea"
                placeholder="e.g. Certificate image is blurry and unreadable. Please re-upload a clear scan."
                value={rejectReason}
                onChange={e => { setRejectReason(e.target.value); setRejectError(''); }}
                rows={4}
                autoFocus
              />
              {rejectError && <p className="reject-error"><AlertCircle size={13}/> {rejectError}</p>}
            </div>
            <div className="reject-modal-footer">
              <button className="reject-cancel-btn" onClick={closeRejectModal}>Cancel</button>
              <button className="reject-confirm-btn" onClick={submitReject}>Reject Certificate</button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* Edit category/subcategory/level modal — also portaled, same reason
          as the reject modal above. */}
      {editingCert && createPortal(
        <div className="reject-overlay" onClick={e => { if (e.target === e.currentTarget) closeEditModal(); }}>
          <div className="reject-modal" style={{ maxWidth: 460 }}>
            <div className="reject-modal-header">
              <div className="reject-modal-title">
                <Edit2 size={18} className="reject-icon" style={{ color: '#2563eb' }} />
                <span>Reassign Certificate</span>
              </div>
              <button className="reject-close-btn" onClick={closeEditModal}><X size={18}/></button>
            </div>
            <div className="reject-modal-body">
              <div className="reject-cert-info" style={{ marginBottom: '1rem' }}>
                <strong>{editingCert.student?.name}</strong> — change category / subcategory / level
              </div>

              {/* Category */}
              <label className="reject-label">Category</label>
              <select
                className="reject-textarea"
                style={{ fontFamily: 'inherit', fontSize: '14px', padding: '8px', borderRadius: '8px', border: '1.5px solid #cbd5e1', resize: 'none' }}
                value={editCatId}
                onChange={e => { setEditCatId(e.target.value); setEditSubcat(''); setEditLevel(''); setEditPrize(''); }}
              >
                <option value="">Select category</option>
                {categories.map(c => <option key={c._id} value={c._id}>{c.name}</option>)}
              </select>

              {/* Subcategory */}
              {editSubcats.length > 0 && (
                <>
                  <label className="reject-label" style={{ marginTop: '0.75rem' }}>Subcategory</label>
                  <select
                    className="reject-textarea"
                    style={{ fontFamily: 'inherit', fontSize: '14px', padding: '8px', borderRadius: '8px', border: '1.5px solid #cbd5e1', resize: 'none' }}
                    value={editSubcat}
                    onChange={e => { setEditSubcat(e.target.value); setEditLevel(''); setEditPrize(''); }}
                  >
                    <option value="">Select subcategory</option>
                    {editSubcats.map(s => <option key={s.name} value={s.name}>{s.name}</option>)}
                  </select>
                </>
              )}

              {/* Level */}
              {editHasLevels && (
                <>
                  <label className="reject-label" style={{ marginTop: '0.75rem' }}>Level</label>
                  <select
                    className="reject-textarea"
                    style={{ fontFamily: 'inherit', fontSize: '14px', padding: '8px', borderRadius: '8px', border: '1.5px solid #cbd5e1', resize: 'none' }}
                    value={editLevel}
                    onChange={e => {
                      const v = e.target.value;
                      setEditLevel(v);
                      const lvl = editCurrentSub?.levels?.find(l => l.name === v);
                      // Auto-select the prize when the level only has one option
                      // (e.g. subcategories like "Professional Body Competitions"
                      // that only ever award "Participation" points)
                      setEditPrize(lvl?.prizes?.length === 1 ? lvl.prizes[0].type : '');
                    }}
                  >
                    <option value="">Select Level</option>
                    {editCurrentSub.levels.map(l => <option key={l.name} value={l.name}>{l.name}</option>)}
                  </select>

                  <label className="reject-label" style={{ marginTop: '0.75rem' }}>Prize Type</label>
                  <select
                    className="reject-textarea"
                    style={{ fontFamily: 'inherit', fontSize: '14px', padding: '8px', borderRadius: '8px', border: '1.5px solid #cbd5e1', resize: 'none' }}
                    value={editPrize}
                    onChange={e => setEditPrize(e.target.value)}
                    disabled={!editLevel}
                  >
                    <option value="">Select Prize</option>
                    {editPrizeItems.map(p => <option key={p.type} value={p.type}>{p.type}</option>)}
                  </select>
                </>
              )}

              {getEditPoints() !== null && (
                <div style={{ marginTop: '0.75rem', padding: '8px 12px', background: '#ecfeff', borderRadius: '8px', fontSize: '14px', color: '#0c4a6e', fontWeight: 600 }}>
                  <Award size={14} style={{ display: 'inline', marginRight: 6 }} />
                  Points after reassign: {getEditPoints()}
                </div>
              )}
            </div>
            <div className="reject-modal-footer">
              <button className="reject-cancel-btn" onClick={closeEditModal}>Cancel</button>
              <button
                className="reject-confirm-btn"
                style={{ background: '#2563eb' }}
                onClick={submitEdit}
                disabled={editSaving}
              >
                {editSaving ? <><Loader2 size={14} className="icon-spin pc-inline-icon"/> Saving…</> : <><Check size={14}/> Save Changes</>}
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* Student list (default view) or a single student's certificate queue */}
      {!selectedGroup ? (
        <div className="pending-student-list">
          {studentGroups.map(group => {
            const sid = group.student?._id || group.student;
            const oldest = group.certs[0];
            const initials = (group.student?.name || '?')
              .split(' ').map(n => n[0]).join('').toUpperCase().slice(0, 2);

            return (
              <button
                key={sid}
                type="button"
                className="pending-student-row"
                onClick={() => setSelectedStudentId(sid)}
              >
                <span className="pending-student-avatar">{initials}</span>

                <span className="pending-student-info">
                  <span className="pending-student-name">{group.student?.name || 'N/A'}</span>
                  <span className="pending-student-reg">{group.student?.registerNumber}</span>
                  <span className="pending-student-preview">
                    <Clock size={12} />
                    Waiting since {timeAgo(oldest?.createdAt)} · {oldest?.category?.name || oldest?.subcategory || 'Certificate'}
                  </span>
                </span>

                <span className="pending-student-meta">
                  <span className="pending-student-badge">{group.certs.length}</span>
                  <ChevronRight size={18} className="pending-student-chevron" />
                </span>
              </button>
            );
          })}
        </div>
      ) : (
        <div className="pending-detail">
          <button type="button" className="pending-back-btn" onClick={() => setSelectedStudentId(null)}>
            <ChevronLeft size={18} /> All students
          </button>

          <div className="pending-detail-header">
            <span className="pending-student-avatar lg">
              {(selectedGroup.student?.name || '?').split(' ').map(n => n[0]).join('').toUpperCase().slice(0, 2)}
            </span>
            <div>
              <h3 className="pending-detail-name">{selectedGroup.student?.name || 'N/A'}</h3>
              <p className="pending-detail-reg">
                {selectedGroup.student?.registerNumber} · {selectedGroup.certs.length} pending certificate{selectedGroup.certs.length !== 1 ? 's' : ''}
              </p>
            </div>
          </div>

          {/* Certificate cards for this student, oldest upload first */}
          {selectedGroup.certs.map(cert => {
            const isProcessing = processingId === cert._id;
            const points       = getPotentialPoints(cert);

            return (
              <div
                key={cert._id}
                id={`pending-card-${cert._id}`}
                className={`pending-card${highlightedCertId === cert._id ? ' pending-card-highlighted' : ''}`}
              >
                <div className="card-left">
                  <p><strong>Category:</strong> {cert.category?.name || 'N/A'}</p>
                  <p><strong>Subcategory:</strong> {cert.subcategory || 'N/A'}</p>

                  {cert.eventName && (
                    <p><strong>Event / Competition:</strong> {cert.eventName}</p>
                  )}

                  {(cert.level || cert.prizeType) && (
                    <p className="level-info">
                      <Award size={14}/>
                      {cert.level ?? ''}{cert.level && cert.prizeType ? ' · ' : ''}{cert.prizeType ?? ''}
                    </p>
                  )}

                  {/* Duration / Date range */}
                  {(cert.dateFrom || cert.dateTo) && (
                    <p style={{ fontSize: '0.82rem', color: 'var(--slate-500)', marginTop: '0.2rem' }}>
                      <strong>Duration:</strong>{' '}
                      {cert.dateFrom ? new Date(cert.dateFrom).toLocaleDateString('en-IN') : '—'}
                      {cert.dateTo && cert.dateTo !== cert.dateFrom
                        ? ` → ${new Date(cert.dateTo).toLocaleDateString('en-IN')}`
                        : ''}
                    </p>
                  )}

                  <p className="points"><strong>Points:</strong> {points} pts</p>
                  <p className="pending-uploaded-at"><Clock size={12}/> Uploaded {timeAgo(cert.createdAt)}</p>

                  <div className="cert-file-actions">
                    <button className="view-link" onClick={() => openModal(cert)}>
                      <Eye size={14}/> View Certificate
                    </button>
                    <button
                      className="view-link"
                      style={{ color: '#2563eb', marginLeft: '0.5rem' }}
                      onClick={() => openEditModal(cert)}
                    >
                      <Edit2 size={14}/> Edit Assignment
                    </button>
                  </div>
                </div>

                <div className="card-right">
                  <button
                    className="btn-approve"
                    onClick={() => handleApprove(cert._id)}
                    disabled={isProcessing}
                  >
                    {isProcessing
                      ? <><Loader2 size={14} className="icon-spin pc-inline-icon"/> Processing…</>
                      : 'Approve'
                    }
                  </button>
                  <button
                    className="btn-reject"
                    onClick={() => openRejectModal(cert)}
                    disabled={isProcessing}
                  >
                    {isProcessing
                      ? <><Loader2 size={14} className="icon-spin pc-inline-icon"/> Processing…</>
                      : 'Reject'
                    }
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};

export default PendingCertificates;
