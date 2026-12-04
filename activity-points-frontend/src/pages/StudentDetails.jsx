import React, { useEffect, useState, useMemo } from 'react';
import useBackClose from '../hooks/useBackClose';
import { createPortal } from 'react-dom';
import { useParams, useNavigate } from 'react-router-dom';
import tutorAxios from '../api/tutorAxios';
import { Loader2, Award, Info, ArrowLeft, Eye, CheckCircle, XCircle, Trash2, X } from 'lucide-react';
import CertModal from '../components/CertModal';
import '../css/StudentDetails.css';
import { calcCappedPoints, passThreshold } from '../utils/calcPoints';

const StudentDetails = () => {
  const { studentId } = useParams();
  const navigate      = useNavigate();

  const [certificates, setCertificates] = useState([]);
  const [categories, setCategories]     = useState([]);
  const [studentInfo, setStudentInfo]   = useState(null); // full student record from tutor/students
  const [loading, setLoading]           = useState(true);
  const [filter, setFilter]             = useState('all');
  const [modalUrl, setModalUrl]         = useState(null);
  const [modalFile, setModalFile]       = useState('');
  const [deleting, setDeleting]         = useState(false);
  const [avatarExpanded, setAvatarExpanded] = useState(false);
  useBackClose(avatarExpanded, () => setAvatarExpanded(false));

  useEffect(() => {
    const fetchData = async () => {
      try {
        const [certRes, catRes, studentsRes] = await Promise.all([
          tutorAxios.get('/tutors/certificates'),
          tutorAxios.get('/categories'),
          tutorAxios.get('/tutors/students'),
        ]);

        const allCerts     = certRes.data.certificates || [];
        const studentCerts = allCerts.filter(
          c => (c.student?._id || c.student) === studentId
        );
        setCertificates(studentCerts);
        setCategories(catRes.data.categories || []);

        // Get full student info (includes isLateralEntry)
        const found = (studentsRes.data.students || []).find(s => s._id === studentId);
        setStudentInfo(found || null);
      } catch (err) {
        console.error('Error fetching student details:', err);
      } finally {
        setLoading(false);
      }
    };
    fetchData();
  }, [studentId]);

  // Lock the background page scroll whenever the modal is open — otherwise
  // touch-scrolling inside the modal also scrolls the certificate grid behind it.
  useEffect(() => {
    if (modalUrl) {
      const prevOverflow = document.body.style.overflow;
      document.body.style.overflow = 'hidden';
      return () => { document.body.style.overflow = prevOverflow; };
    }
  }, [modalUrl]);

  // Lock the background page scroll whenever the avatar preview is open.
  useEffect(() => {
    if (avatarExpanded) {
      const prevOverflow = document.body.style.overflow;
      document.body.style.overflow = 'hidden';
      return () => { document.body.style.overflow = prevOverflow; };
    }
  }, [avatarExpanded]);

  const isLateralEntry = studentInfo?.isLateralEntry ?? false;
  const requiredPoints = passThreshold(isLateralEntry);

  const pointsSummary = useMemo(() => {
    const approvedCerts = certificates.filter(c => c.status?.toLowerCase() === 'approved');
    const rawTotal    = approvedCerts.reduce((s, c) => s + (c.pointsAwarded || 0), 0);
    const cappedTotal = calcCappedPoints(approvedCerts, categories, isLateralEntry);
    return { rawTotal, cappedTotal };
  }, [certificates, categories, isLateralEntry]);

  const hasPassed = pointsSummary.cappedTotal >= requiredPoints;

  const filteredCerts = filter === 'all'
    ? certificates
    : certificates.filter(c => c.status?.toLowerCase() === filter);

  // Use studentInfo for name/reg (more reliable than cert.student)
  const studentName = studentInfo?.name || certificates[0]?.student?.name || '—';
  const studentReg  = studentInfo?.registerNumber || certificates[0]?.student?.registerNumber || '';
  const studentEmail= studentInfo?.email || certificates[0]?.student?.email || '';

  const displayPoints = (cert) => {
    if (cert.status?.toLowerCase() === 'approved') return cert.pointsAwarded ?? 0;
    const sub = cert.category?.subcategories?.find(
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

  const openModal = (cert) => {
    const ext  = cert.fileUrl?.split('.').pop()?.split('?')[0] || 'jpg';
    const name = `${studentName}_${cert.subcategory || 'cert'}.${ext}`;
    setModalFile(name);
    setModalUrl(cert.fileUrl);
  };

  const handleDeleteStudent = async () => {
    const ok = window.confirm(
      `Delete student "${studentName}"? This will also remove all their certificates.`
    );
    if (!ok) return;

    setDeleting(true);
    try {
      await tutorAxios.delete(`/tutors/students/${studentId}`);
      navigate('/tutor/dashboard/students');
    } catch (err) {
      alert(err.response?.data?.error || 'Failed to delete student');
      setDeleting(false);
    }
  };

  return (
    <div className="student-details-container">
      {modalUrl && (
        <CertModal
          url={modalUrl}
          fileName={modalFile}
          onClose={() => { setModalUrl(null); setModalFile(''); }}
        />
      )}

      {/* Portaled — this page renders inside TutorDashboard's animated
          <motion.div> route transition, whose transform breaks
          position:fixed the same way the swipe track's transform did. */}
      {avatarExpanded && studentInfo?.profilePhoto && createPortal(
        <div className="avatar-overlay" onClick={() => setAvatarExpanded(false)}>
          <button
            className="avatar-overlay-close"
            onClick={() => setAvatarExpanded(false)}
            aria-label="Close"
            type="button"
          >
            <X size={22} />
          </button>
          <div className="avatar-overlay-circle" onClick={e => e.stopPropagation()}>
            <img
              src={studentInfo.profilePhoto}
              alt={studentName}
              className="avatar-overlay-img"
            />
          </div>
        </div>,
        document.body
      )}

      <div className="student-details-topbar">
        <button className="back-btn" onClick={() => navigate('/tutor/dashboard/students')}>
          <ArrowLeft size={18}/> Back to Students
        </button>

        {!loading && (
          <button className="delete-student-btn" onClick={handleDeleteStudent} disabled={deleting}>
            <Trash2 size={15}/> {deleting ? 'Deleting…' : 'Delete Student'}
          </button>
        )}
      </div>

      {loading ? (
        <div className="loading-state">
          <Loader2 size={16} className="icon-spin sd-loading-icon"/>
          <p>Loading student records…</p>
        </div>
      ) : (
        <>
          {/* ── Profile card ── */}
          <header className="student-profile-card">
            <div className="profile-main">
              {studentInfo?.profilePhoto ? (
                <img
                  src={studentInfo.profilePhoto}
                  alt={studentName}
                  className="avatar-photo avatar-photo-clickable"
                  onClick={() => setAvatarExpanded(true)}
                />
              ) : (
                <div className="avatar-circle">{studentName.charAt(0)}</div>
              )}
              <div className="profile-info">
                <h2>{studentName}</h2>
                <p className="reg-no">{studentReg}</p>
                <p className="email-text">{studentEmail}</p>
                {isLateralEntry && (
                  <span className="lateral-badge">Lateral Entry</span>
                )}
              </div>
            </div>

            <div className="stats-grid">
              <div className="stat-box raw">
                <span className="stat-label">Raw Total</span>
                <span className="stat-value">{pointsSummary.rawTotal}</span>
              </div>
              <div className="stat-box capped">
                <span className="stat-label">
                  Capped Total <Info size={14} className="info-icon"/>
                </span>
                <span className="stat-value">{pointsSummary.cappedTotal}</span>
              </div>
              {/* Lateral-entry-aware pass/fail indicator */}
              <div className={`stat-box ${hasPassed ? 'pass' : 'fail'}`}>
                <span className="stat-label">
                  Status <span className="req-pts">({requiredPoints} pts req.)</span>
                </span>
                <span className="stat-value status-val">
                  {hasPassed
                    ? <><CheckCircle size={18}/> Pass</>
                    : <><XCircle size={18}/> {requiredPoints - pointsSummary.cappedTotal} pts left</>
                  }
                </span>
              </div>
            </div>
          </header>

          {/* ── Certificates ── */}
          <section className="certificates-section">
            <div className="section-header">
              <h3>Certificates ({filteredCerts.length})</h3>
              <div className="filter-pills">
                {['all', 'pending', 'approved', 'rejected'].map(s => (
                  <button key={s} onClick={() => setFilter(s)}
                    className={`pill ${filter === s ? 'active' : ''}`}>
                    {s}
                  </button>
                ))}
              </div>
            </div>

            {!filteredCerts.length ? (
              <div className="empty-placeholder">
                <Award size={48}/>
                <p>No {filter !== 'all' ? filter : ''} certificates found.</p>
              </div>
            ) : (
              <div className="cert-grid">
                {filteredCerts.map(cert => (
                  <div key={cert._id} className={`cert-card border-${cert.status}`}>
                    <div className="cert-top">
                      <span className={`status-indicator ${cert.status}`}>{cert.status}</span>
                      <h4 className="truncate">{cert.category?.name}</h4>
                    </div>
                    <div className="cert-body">
                      <p className="subcat"><strong>Subcategory:</strong> {cert.subcategory}</p>
                      {(cert.level || cert.prizeType) && (
                        <p className="subcat" style={{ color: 'var(--slate-500)', fontSize: '0.8rem' }}>
                          {cert.level}{cert.level && cert.prizeType ? ' · ' : ''}{cert.prizeType}
                        </p>
                      )}
                      <div className="points-badge">{displayPoints(cert)} pts</div>
                    </div>

                    {/* Show rejection reason if rejected */}
                    {cert.status?.toLowerCase() === 'rejected' && cert.rejectionReason && (
                      <div className="cert-rejection-reason">
                        <XCircle size={13} style={{ flexShrink: 0 }}/>
                        <span><strong>Rejected:</strong> {cert.rejectionReason}</span>
                      </div>
                    )}

                    <div className="cert-footer">
                      <button className="view-doc" onClick={() => openModal(cert)}>
                        <Eye size={13}/> View
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
};

export default StudentDetails;
