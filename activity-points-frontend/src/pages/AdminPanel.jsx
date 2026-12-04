import React, { useEffect, useState, useRef } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import adminAxios from "../api/adminAxios";
import * as XLSX from "xlsx";
import {
  UserPlus, FilePlus, Download, Edit2, Trash2, Plus,
  LogOut, Link2, Users, Layers, GitBranch, Tag, Shield, Search, ArrowRightLeft,
  History, Filter, ChevronLeft, ChevronRight, MoreVertical, Camera, Loader2, X, MessageSquare, Bell, Palette
} from "lucide-react";
import PhotoCropModal from "../components/PhotoCropModal";
import useBackClose from "../hooks/useBackClose";
import { resetToLogin } from "../utils/appNavigation";
import ProfileCompletionRing from "../components/ProfileCompletionRing";
import ProfileCompletionHint from "../components/ProfileCompletionHint";
import AppearanceSettings from "./AppearanceSettings";
import NotificationPermissionBanner from "../components/NotificationPermissionBanner";
import OfflineBanner from "../components/OfflineBanner";
import AdminTickets from "./AdminTickets";
import { getAdminTicketUnreadCount, getAdminTicketNotifications } from "../utils/ticketApi";
import { listenForForegroundMessages, syncPushToken, unregisterPushNotifications, showForegroundNotification } from "../utils/pushNotifications";
import { clearAllOfflineCaches } from "../utils/pageDataCache";
import { noImgCallout } from "../utils/noImgCallout";
import ConfirmDialog from "../components/ConfirmDialog";
import "../css/AdminPanel.css";
import SafeImg from '../components/SafeImg';

// Small circular avatar used throughout the panel (admin/tutor/student
// tables + the top bar) — shows the photo if there is one, otherwise
// initials derived from a name or email.
function getInitials(nameOrEmail) {
  return (nameOrEmail || "?")
    .split(/[\s@.]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map(w => w[0])
    .join("")
    .toUpperCase();
}

function AvatarThumb({ src, name, onClick }) {
  return (
    <button type="button" className="ap-avatar-thumb" onClick={onClick} aria-label={`View ${name || "profile"} photo`}>
      <SafeImg src={src} alt={name || "Profile"} className="no-img-callout" {...noImgCallout} fallback={<span>{getInitials(name)}</span>}/>
    </button>
  );
}

// Which activity-log actions each actor type can actually perform — used to
// keep the "Action" filter from offering nonsensical combos like Students +
// "Admin Login". Kept in sync with the action strings used across the
// backend's logActivity(...) calls (see activity-points-backend/routes/*).
const ACTIONS_BY_ACTOR = {
  student: [
    "student_login", "student_password_reset", "student_profile_photo_updated",
    "certificate_uploaded", "certificate_deleted",
  ],
  tutor: [
    "tutor_login", "tutor_password_reset", "tutor_profile_photo_updated",
    "student_created", "student_deleted", "students_bulk_uploaded",
    "certificate_approved", "certificate_rejected", "certificate_reassigned", "certificate_reverted_to_pending",
  ],
  admin: [
    "admin_login", "admin_profile_photo_updated", "admin_profile_photo_deleted", "admin_created", "admin_deleted",
    "student_created", "student_updated", "student_deleted",
    "tutor_created", "tutor_deleted", "tutor_assigned", "tutor_renamed", "tutors_bulk_uploaded",
    "batch_created", "batch_deleted", "batch_students_deleted",
    "branch_created", "branch_deleted",
    "category_created", "category_updated", "category_deleted",
    "subcategory_created", "subcategory_updated", "subcategory_deleted",
    "level_created", "level_updated", "level_deleted",
  ],
  system: ["admin_created"],
};

export default function AdminPanel() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const [logoutConfirmOpen, setLogoutConfirmOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const performLogout = async () => {
    // Clear the server-side FCM token and this browser's Firebase token
    // before removing the JWT, so this device receives no pushes after
    // logout. A later login registers a fresh token again.
    await unregisterPushNotifications('admin');
    localStorage.removeItem("adminToken");
    localStorage.removeItem("adminEmail");
    clearAllOfflineCaches();
    resetToLogin(navigate);
  };

  // Logout button -> open the in-app confirmation dialog (no browser popup)
  const handleLogout = () => setLogoutConfirmOpen(true);

  const confirmLogout = async () => {
    setLoggingOut(true);
    try {
      await performLogout();
    } finally {
      setLoggingOut(false);
      setLogoutConfirmOpen(false);
    }
  };

  // Admin identity for the top bar (email stored at login time)
  const adminEmail = localStorage.getItem("adminEmail") || "Admin";
  const adminInitials = getInitials(adminEmail);

  // Three-dot top bar menu — closes on outside click or Escape
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef(null);
  useEffect(() => {
    if (!menuOpen) return;
    const onClick = (e) => { if (menuRef.current && !menuRef.current.contains(e.target)) setMenuOpen(false); };
    const onKey = (e) => { if (e.key === "Escape") setMenuOpen(false); };
    document.addEventListener("mousedown", onClick);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onClick);
      document.removeEventListener("keydown", onKey);
    };
  }, [menuOpen]);

  // ── Ticket notifications: bell icon + badge on the Tickets card/tab ──
  // Same polling pattern as the tutor panel's ticket badge (see
  // TutorDashboard.jsx) but keyed on *arrival* (new tickets landing in the
  // admin queue) rather than resolution, since it's admin's turn to act.
  const [ticketUnreadCount, setTicketUnreadCount] = useState(0);
  const [ticketNotifications, setTicketNotifications] = useState([]);
  const [notifOpen, setNotifOpen] = useState(false);
  const [focusTicketId, setFocusTicketId] = useState(null);
  const notifRef = useRef(null);

  const refreshTicketNotifications = React.useCallback(() => {
    getAdminTicketNotifications()
      .then(res => setTicketNotifications(Array.isArray(res.data) ? res.data : []))
      .catch(() => {});
    getAdminTicketUnreadCount()
      .then(res => setTicketUnreadCount(res.data?.count || 0))
      .catch(() => {});
  }, []);

  useEffect(() => {
    refreshTicketNotifications();
    const interval = setInterval(refreshTicketNotifications, 20000);
    return () => clearInterval(interval);
  }, [refreshTicketNotifications]);

  useEffect(() => {
    if (!notifOpen) return;
    const onClick = (e) => { if (notifRef.current && !notifRef.current.contains(e.target)) setNotifOpen(false); };
    const onKey = (e) => { if (e.key === "Escape") setNotifOpen(false); };
    document.addEventListener("mousedown", onClick);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onClick);
      document.removeEventListener("keydown", onKey);
    };
  }, [notifOpen]);

  // Jump straight to the ticket a notification was about: open the Tickets
  // section, hand AdminTickets the id to auto-expand/scroll to, and drop it
  // from the bell dropdown right away so the badge count feels instant.
  const goToTicketFromNotification = (ticketId) => {
    setNotifOpen(false);
    setFocusTicketId(ticketId);
    setTicketNotifications(prev => prev.filter(t => t._id !== ticketId));
    setTicketUnreadCount(prev => Math.max(0, prev - 1));
    openSection("tickets");
  };

  // Deep-link support: an admin-facing push notification's data.link points
  // to /admin?ticketId=<id> (see sendPushToAdmins() calls in
  // ticketRoutes.js) — this app is a single route with client-side tabs, so
  // there's no /admin/tickets path for the service worker to land on the
  // way CertificatesPage.jsx does for students. Instead we read the query
  // param here once the panel mounts, open the same Tickets section a
  // bell-dropdown click would, and strip the param so it doesn't reapply on
  // a later manual tab switch.
  useEffect(() => {
    const ticketId = searchParams.get("ticketId");
    if (!ticketId) return;
    setFocusTicketId(ticketId);
    setTicketNotifications(prev => prev.filter(t => t._id !== ticketId));
    setTicketUnreadCount(prev => Math.max(0, prev - 1));
    openSection("tickets");
    setSearchParams({}, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Foreground push notifications (tab open + focused) — the service
  // worker only fires for background/closed-tab pushes, so this covers
  // the gap using the same browser Notification UI as Student/Tutor (see
  // StudentLayout.jsx / TutorDashboard.jsx). showForegroundNotification
  // goes through the service worker's registration.showNotification(),
  // so a click is handled by the SAME notificationclick listener in
  // firebase-messaging-sw.js that background pushes use — no separate
  // click-handling logic needed here.
  useEffect(() => {
    const unsubscribe = listenForForegroundMessages(({ title, body, data }) => {
      showForegroundNotification(title, body, data);
    });
    return unsubscribe;
  }, []);

  // Covers every login, not just the very first: if this browser already
  // has notification permission granted (from an earlier session, or a
  // different admin account on a shared device), make sure the backend
  // still has a valid token for *this* account. Same reasoning as
  // Student/Tutor's syncPushToken calls — see StudentLayout.jsx.
  useEffect(() => {
    syncPushToken('admin');
  }, []);

  // ── Admin's own profile photo ──
  const [adminPhoto, setAdminPhoto] = useState(null);
  const [adminCompletion, setAdminCompletion] = useState(25);
  const [adminCompletionSteps, setAdminCompletionSteps] = useState({ login: true, photo: false, adminAction1: false, adminAction2: false });
  const [photoUploading, setPhotoUploading] = useState(false);
  const [photoError, setPhotoError] = useState("");
  const [pendingAdminPhoto, setPendingAdminPhoto] = useState(null); // file picked, pre-crop
  const adminPhotoInputRef = useRef(null);

  useEffect(() => {
    adminAxios.get("/admin/auth/me")
      .then(res => {
        setAdminPhoto(res.data?.admin?.profilePhoto ?? null);
        if (typeof res.data?.completionPercent === "number") setAdminCompletion(res.data.completionPercent);
        if (res.data?.completionSteps) setAdminCompletionSteps(res.data.completionSteps);
      })
      .catch(() => {});
  }, []);

  const handleAdminPhotoClick = () => { if (!photoUploading) adminPhotoInputRef.current?.click(); };

  const handleAdminPhotoFileChange = (e) => {
    const file = e.target.files?.[0];
    if (adminPhotoInputRef.current) adminPhotoInputRef.current.value = "";
    if (!file) return;
    setPhotoError("");
    setPendingAdminPhoto(file);
  };

  const refreshAdminCompletion = async () => {
    try {
      const res = await adminAxios.get("/admin/auth/me");
      setAdminPhoto(res.data?.admin?.profilePhoto ?? null);
      if (typeof res.data?.completionPercent === "number") setAdminCompletion(res.data.completionPercent);
      if (res.data?.completionSteps) setAdminCompletionSteps(res.data.completionSteps);
    } catch (_) {}
  };

  // Keep the ring live while the admin is using the panel. Any successful
  // admin action is logged by the backend, so the next refresh can award the
  // next 25% without requiring logout/login or a manual page refresh.
  useEffect(() => {
    const timer = setInterval(refreshAdminCompletion, 5000);
    return () => clearInterval(timer);
  }, []);

  const handleAdminPhotoDelete = async () => {
    if (!adminPhoto || photoUploading) return;
    if (!window.confirm("Delete your profile photo?")) return;
    setPhotoError("");
    setPhotoUploading(true);
    try {
      await adminAxios.delete("/admin/auth/profile-photo");
      setAdminPhoto(null);
      await refreshAdminCompletion();
    } catch (err) {
      setPhotoError(err.response?.data?.error || "Could not delete photo. Please try again.");
    } finally {
      setPhotoUploading(false);
    }
  };

  const confirmAdminPhotoUpload = async (croppedFile) => {
    setPhotoError("");
    setPhotoUploading(true);
    try {
      const formData = new FormData();
      formData.append("photo", croppedFile);
      const res = await adminAxios.patch("/admin/auth/profile-photo", formData, {
        headers: { "Content-Type": "multipart/form-data" },
      });
      setAdminPhoto(res.data.profilePhoto);
      setPendingAdminPhoto(null);
      await refreshAdminCompletion();
    } catch (err) {
      setPhotoError(err.response?.data?.error || "Could not upload photo. Please try again.");
    } finally {
      setPhotoUploading(false);
    }
  };

  // ── Shared "tap to enlarge" viewer for any profile photo in the panel
  // (admin's own, other admins, tutors, students) ──
  const [viewerPhoto, setViewerPhoto] = useState(null); // { src, initials, label }

  // Decode the logged-in admin's own id from their JWT (no library needed —
  // just reading the payload) so we can flag "You" in the admins list and
  // warn before a self-delete.
  const currentAdminId = (() => {
    try {
      const token = localStorage.getItem("adminToken");
      return JSON.parse(atob(token.split(".")[1])).id;
    } catch { return null; }
  })();

  const [tab, setTab]     = useState(null); // null = dashboard (card grid)
  const [dashboardSearch, setDashboardSearch] = useState("");
  const [sectionLoading, setSectionLoading] = useState(false);
  // Tracks which resources have already been fetched once, so re-opening a
  // section (or switching back and forth) doesn't re-fetch data that's
  // already in memory.
  const loadedRef = useRef({ tutors: false, batches: false, branches: false, categories: false, admins: false });
  const [logsEverLoaded, setLogsEverLoaded] = useState(false);
  const [msg, setMsg]     = useState("");
  const [msgType, setMsgType] = useState("success");

  const flash = (text, type = "success") => {
    setMsg(text); setMsgType(type);
    setTimeout(() => setMsg(""), type === "error" ? 9000 : 4000);
  };

  const [tutors, setTutors]         = useState([]);
  const [batches, setBatches]       = useState([]);
  const [branches, setBranches]     = useState([]);
  const [categories, setCategories] = useState([]);
  const [students, setStudents]     = useState([]);

  const [studentForm, setStudentForm] = useState({ name: "", registerNumber: "", email: "", isLateralEntry: false, batchId: "", branchId: "" });
  const [studentView, setStudentView] = useState("search"); // "search" | "add" | "delete"
  const [deleteQuery, setDeleteQuery] = useState("");
  const [deleteResults, setDeleteResults] = useState([]);
  const [deleteSearched, setDeleteSearched] = useState(false);
  const [studentSearch, setStudentSearch] = useState("");
  const [studentsEverLoaded, setStudentsEverLoaded] = useState(false);
  const [studentBatchFilter, setStudentBatchFilter]   = useState("");
  const [studentBranchFilter, setStudentBranchFilter] = useState("");
  const [createdStudentPassword, setCreatedStudentPassword] = useState("");
  const [studentWelcomeEmailSent, setStudentWelcomeEmailSent] = useState(false);

  // Move-student panel: which student is currently being reassigned
  const [movingStudentId, setMovingStudentId] = useState(null);
  const [moveBatchId, setMoveBatchId]   = useState("");
  const [moveBranchId, setMoveBranchId] = useState("");
  // True while the move request is in flight (DB update + moving the
  // student's certificate files between folders can take several seconds).
  const [movingInProgress, setMovingInProgress] = useState(false);
  const [moveElapsed, setMoveElapsed] = useState(0);

  // Batch delete (students who have passed out, or any batch being cleared out)
  const [batchDeleteBatchId, setBatchDeleteBatchId] = useState("");
  const [batchDeleteBranchId, setBatchDeleteBranchId] = useState("");
  const [batchDeletePreviewCount, setBatchDeletePreviewCount] = useState(null);
  const [batchDeleting, setBatchDeleting] = useState(false);

  const [tutorForm, setTutorForm]   = useState({ name: "", email: "", password: "", role: "tutor", batchId: "", branchId: "" });
  const tutorCsvRef = useRef(null);

  const [admins, setAdmins] = useState([]);
  const [adminForm, setAdminForm] = useState({ email: "", password: "" });

  const [editingTutorId, setEditingTutorId] = useState(null);
  const [editTutorName,  setEditTutorName]  = useState("");
  const [assignTutorId,  setAssignTutorId]  = useState("");
  const [assignBatchId,  setAssignBatchId]  = useState("");
  const [assignBranchId, setAssignBranchId] = useState("");
  const [assignRole,     setAssignRole]     = useState("");

  const [batchName,  setBatchName]  = useState("");
  const [branchName, setBranchName] = useState("");

  const [categoryForm, setCategoryForm] = useState({ name: "", description: "", maxPoints: "", minDuration: "" });
  const [editingCat, setEditingCat] = useState(null);
  const [newSub, setNewSub]         = useState({ name: "", points: "" });

  // Which category currently has its "add subcategory" inline form open
  const [addingSubCatId, setAddingSubCatId] = useState(null);

  // Subcategory editing state
  const [editingSub, setEditingSub]   = useState(null); // { catId, sub }
  const [editSubForm, setEditSubForm] = useState({ name: "", points: "" });

  // Level management state
  const [managingLevelsCat, setManagingLevelsCat] = useState(null); // catId
  const [managingLevelsSub, setManagingLevelsSub] = useState(null); // subId
  const [newLevel, setNewLevel] = useState({ name: "", prizes: [
    { type: "Participation", points: "" },
    { type: "First", points: "" },
    { type: "Second", points: "" },
    { type: "Third", points: "" },
  ]});

  // Level editing state — lets the admin fix an existing level's name/points
  // instead of having to delete and recreate it from scratch
  const [editingLevelName, setEditingLevelName] = useState(null); // original name of the level being edited
  const [editLevelForm, setEditLevelForm] = useState({ name: "", prizes: [] });

  // ── ACTIVITY LOG ──
  const [logs, setLogs] = useState([]);
  const [logsLoading, setLogsLoading] = useState(false);
  const [logActions, setLogActions] = useState([]);
  const [logFilters, setLogFilters] = useState({ actorType: "", action: "", search: "", from: "", to: "" });
  const [logPage, setLogPage] = useState(1);
  const [logPages, setLogPages] = useState(1);
  const [logTotal, setLogTotal] = useState(0);
  const logLimit = 50;

  // ── Lazy, per-resource fetchers ──
  // Nothing is fetched on mount. Each section pulls only the data it needs,
  // the first time it's opened — the Students and Activity Log sections
  // don't auto-fetch at all, since those lists can get large; the admin
  // searches/filters for what they want instead.
  const fetchTutors = async () => {
    try { const res = await adminAxios.get("/admin/tutors"); setTutors(res.data.tutors || []); }
    catch { flash("Failed to fetch tutors", "error"); }
  };
  const fetchBatches = async () => {
    try { const res = await adminAxios.get("/admin/batches"); setBatches(res.data.batches || []); }
    catch { flash("Failed to fetch batches", "error"); }
  };
  const fetchBranches = async () => {
    try { const res = await adminAxios.get("/admin/branches"); setBranches(res.data.branches || []); }
    catch { flash("Failed to fetch branches", "error"); }
  };
  const fetchCategories = async () => {
    try { const res = await adminAxios.get("/admin/categories"); setCategories(res.data.categories || []); }
    catch { flash("Failed to fetch categories", "error"); }
  };
  const fetchAdmins = async () => {
    try { const res = await adminAxios.get("/admin/auth/admins"); setAdmins(res.data.admins || []); }
    catch { flash("Failed to fetch admins", "error"); }
  };

  // Fetch a resource only if it hasn't been fetched yet this session.
  const ensureLoaded = async (key, fetchFn) => {
    if (loadedRef.current[key]) return;
    loadedRef.current[key] = true;
    await fetchFn();
  };

  // Opens a section from the dashboard cards (or the sidebar), pulling in
  // only whatever that section actually needs.
  const openSection = async (id) => {
    setTab(id);
    setSectionLoading(true);
    try {
      if (id === "tutors") {
        await Promise.all([
          ensureLoaded("tutors", fetchTutors),
          ensureLoaded("batches", fetchBatches),
          ensureLoaded("branches", fetchBranches),
        ]);
      } else if (id === "students") {
        // Student list itself is never auto-fetched — only batch/branch
        // dropdown options, needed for the add/filter/move forms.
        await Promise.all([
          ensureLoaded("batches", fetchBatches),
          ensureLoaded("branches", fetchBranches),
        ]);
      } else if (id === "batches") {
        await ensureLoaded("batches", fetchBatches);
      } else if (id === "branches") {
        await ensureLoaded("branches", fetchBranches);
      } else if (id === "categories") {
        await ensureLoaded("categories", fetchCategories);
      } else if (id === "admins") {
        await ensureLoaded("admins", fetchAdmins);
      }
      // "logs" needs nothing preloaded — its own filter form fetches on demand.
    } finally {
      setSectionLoading(false);
    }
  };

  const goToDashboard = () => setTab(null);

  // ── ACTIVITY LOG ──
  const fetchLogs = async (overrides = {}) => {
    const page = overrides.page ?? logPage;
    setLogsLoading(true);
    try {
      const params = { page, limit: logLimit };
      if (logFilters.actorType) params.actorType = logFilters.actorType;
      if (logFilters.action)    params.action    = logFilters.action;
      if (logFilters.search)    params.search    = logFilters.search;
      if (logFilters.from)      params.from      = logFilters.from;
      if (logFilters.to)        params.to        = logFilters.to;

      const res = await adminAxios.get("/admin/logs", { params });
      setLogs(res.data.logs || []);
      setLogTotal(res.data.total || 0);
      setLogPages(res.data.pages || 1);
      setLogActions(res.data.actions || []);
      setLogPage(page);
    } catch { flash("Failed to fetch activity log", "error"); }
    finally { setLogsLoading(false); }
  };

  const applyLogFilters = (e) => {
    e.preventDefault();
    setLogsEverLoaded(true);
    fetchLogs({ page: 1 });
  };

  const clearLogFilters = () => {
    setLogFilters({ actorType: "", action: "", search: "", from: "", to: "" });
  };

  const exportLogsCsv = async () => {
    try {
      const params = {};
      if (logFilters.actorType) params.actorType = logFilters.actorType;
      if (logFilters.action)    params.action    = logFilters.action;
      if (logFilters.search)    params.search    = logFilters.search;
      if (logFilters.from)      params.from      = logFilters.from;
      if (logFilters.to)        params.to        = logFilters.to;

      const res = await adminAxios.get("/admin/logs/export", { params, responseType: "blob" });
      const url = window.URL.createObjectURL(new Blob([res.data]));
      const a = document.createElement("a");
      a.href = url;
      a.download = `activity-log-${new Date().toISOString().slice(0, 10)}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.URL.revokeObjectURL(url);
      flash("Log exported");
    } catch { flash("Failed to export activity log", "error"); }
  };

  const actorBadgeClass = (actorType) => {
    if (actorType === "admin")  return "purple";
    if (actorType === "tutor")  return "blue";
    if (actorType === "student") return "green";
    return "none";
  };

  // ── Generic progress overlay for slow admin actions ──
  // runBusy(title, stages, fn): shows a blocking overlay with a moving bar,
  // the current stage and elapsed seconds while fn() runs, then hides it.
  // `stages` is [{ until: seconds, text }]; the last entry applies after.
  const [busyTask, setBusyTask] = useState(null);   // { title, stages }
  const [busyElapsed, setBusyElapsed] = useState(0);
  const runBusy = async (title, stages, fn) => {
    setBusyTask({ title, stages });
    try { return await fn(); } finally { setBusyTask(null); }
  };
  const SAVING = [{ until: 999, text: "Saving changes" }];
  const busy = (title, stages, fn) => (...args) => runBusy(title, stages, () => fn(...args));
  useEffect(() => {
    if (!busyTask) { setBusyElapsed(0); return undefined; }
    const t0 = Date.now();
    const timer = setInterval(() => setBusyElapsed(Math.floor((Date.now() - t0) / 1000)), 500);
    return () => clearInterval(timer);
  }, [busyTask]);

  // ── TUTORS ──
  const handleTutorCreate_ = async (e) => {
    e.preventDefault();
    if (tutorForm.role === "tutor" && (!tutorForm.batchId || !tutorForm.branchId)) {
      return flash("A tutor needs both a batch and a branch selected", "error");
    }
    if (tutorForm.role === "hod" && !tutorForm.branchId) {
      return flash("An HOD needs a branch selected", "error");
    }
    try {
      const res = await adminAxios.post("/admin/tutors", tutorForm);
      setTutors(p => [res.data.tutor, ...p]);
      setTutorForm({ name: "", email: "", password: "", role: "tutor", batchId: "", branchId: "" });
      flash("Tutor created successfully");
    } catch (err) { flash(err.response?.data?.error || "Failed to create tutor", "error"); }
  };
  const handleTutorCreate = busy("Creating tutor…", SAVING, handleTutorCreate_);

  const handleCsvUpload_ = async (e) => {
    e.preventDefault();
    const file = tutorCsvRef.current?.files?.[0];
    if (!file) return flash("Select a CSV file first", "error");
    const fd = new FormData(); fd.append("file", file);
    try {
      const res = await adminAxios.post("/admin/tutors/upload", fd, { headers: { "Content-Type": "multipart/form-data" } });
      flash(res.data.message || "CSV uploaded");
      if (res.data.skipped?.length) {
        window.alert(`Some rows were skipped:\n\n${res.data.skipped.join("\n")}`);
      }
      fetchTutors();
    } catch (err) { flash(err.response?.data?.error || "CSV upload failed", "error"); }
  };
  const handleCsvUpload = busy("Uploading CSV…", [{ until: 4, text: "Uploading file" }, { until: 999, text: "Processing rows" }], handleCsvUpload_);

  const handleTutorRename_ = async (id) => {
    const name = editTutorName.trim().replace(/\s+/g, " ");
    if (!name) return flash("Name cannot be empty", "error");
    const current = tutors.find(t => t._id === id);
    if (current && current.name === name) { setEditingTutorId(null); return; }
    try {
      const res = await adminAxios.patch(`/admin/tutors/${id}/name`, { name });
      setTutors(p => p.map(t => t._id === id ? { ...t, ...res.data.tutor } : t));
      setEditingTutorId(null); setEditTutorName("");
      flash("Tutor name updated");
    } catch (err) { flash(err.response?.data?.error || "Failed to update tutor name", "error"); }
  };
  const handleTutorRename = busy("Updating name…", SAVING, handleTutorRename_);

  const handleDeleteTutor = async (id) => {
    if (!window.confirm("Delete this tutor?")) return;
    await runBusy("Deleting tutor…", [{ until: 99, text: "Removing tutor account" }], async () => {
      try {
        await adminAxios.delete(`/admin/tutors/${id}`);
        setTutors(p => p.filter(t => t._id !== id)); flash("Tutor deleted");
      } catch { flash("Failed to delete tutor", "error"); }
    });
  };

  // ── ADMINS ──
  const handleAdminCreate_ = async (e) => {
    e.preventDefault();
    if (adminForm.password.length < 8) return flash("Password must be at least 8 characters", "error");
    try {
      const res = await adminAxios.post("/admin/auth/register", adminForm);
      setAdmins(p => [...p, { _id: res.data.id, email: adminForm.email }].sort((a, b) => a.email.localeCompare(b.email)));
      setAdminForm({ email: "", password: "" });
      flash("Admin created successfully");
    } catch (err) { flash(err.response?.data?.error || "Failed to create admin", "error"); }
  };
  const handleAdminCreate = busy("Creating admin…", SAVING, handleAdminCreate_);

  const handleDeleteAdmin = async (id, email) => {
    const isSelf = id === currentAdminId;
    const warning = isSelf
      ? `This is YOUR OWN account (${email}) — deleting it will log you out immediately. Continue?`
      : `Delete admin ${email}?`;
    if (!window.confirm(warning)) return;
    const done = await runBusy("Deleting admin…", [{ until: 99, text: "Removing admin account" }], async () => {
      try {
        await adminAxios.delete(`/admin/auth/admins/${id}`);
        setAdmins(p => p.filter(a => a._id !== id));
        flash("Admin deleted");
        return true;
      } catch (err) { flash(err.response?.data?.error || "Failed to delete admin", "error"); return false; }
    });
    if (done && isSelf) performLogout();
  };

  const handleAssign_ = async (e) => {
    e.preventDefault();
    if (!assignTutorId) return flash("Select a tutor", "error");
    const payload = {};
    if (assignBatchId)  payload.batchId  = assignBatchId;
    if (assignBranchId) payload.branchId = assignBranchId;
    if (assignRole)      payload.role     = assignRole;
    if (!payload.batchId && !payload.branchId && !payload.role) return flash("Select a batch, branch, or role", "error");
    try {
      await adminAxios.patch(`/admin/tutors/${assignTutorId}/assign`, payload);
      flash("Tutor updated");
      setAssignTutorId(""); setAssignBatchId(""); setAssignBranchId(""); setAssignRole("");
      fetchTutors();
    } catch (err) { flash(err.response?.data?.error || "Failed to assign", "error"); }
  };
  const handleAssign = busy("Updating tutor…", SAVING, handleAssign_);

  // ── STUDENTS ──
  const fetchStudents = async (overrides = {}) => {
    const search = overrides.search ?? studentSearch;
    const batch  = overrides.batch  ?? studentBatchFilter;
    const branch = overrides.branch ?? studentBranchFilter;
    try {
      const params = {};
      if (search) params.search = search;
      if (batch)  params.batch  = batch;
      if (branch) params.branch = branch;
      const res = await adminAxios.get("/admin/students", { params });
      setStudents(res.data.students || []);
      setStudentsEverLoaded(true);
    } catch { flash("Failed to fetch students", "error"); }
  };

  const handleAddStudent_ = async (e) => {
    e.preventDefault();
    setCreatedStudentPassword("");
    setStudentWelcomeEmailSent(false);
    try {
      const res = await adminAxios.post("/admin/students", studentForm);
      flash(res.data.message || "Student added");
      setCreatedStudentPassword(res.data.defaultPassword || "");
      setStudentWelcomeEmailSent(!!res.data.emailSent);
      setStudentForm({ name: "", registerNumber: "", email: "", isLateralEntry: false, batchId: "", branchId: "" });
      fetchStudents();
    } catch (err) { flash(err.response?.data?.error || "Failed to add student", "error"); }
  };
  const handleAddStudent = busy("Adding student…", SAVING, handleAddStudent_);

  const handleDeleteStudent = async (id) => {
    if (!window.confirm("Delete this student? This also removes their uploaded certificates and profile photo permanently.")) return;
    await runBusy("Deleting student…", [
      { until: 3, text: "Removing student record" },
      { until: 8, text: "Deleting certificates and photos from the file server" },
      { until: 999, text: "Still working — this can take a little longer" },
    ], async () => {
      try {
        await adminAxios.delete(`/admin/students/${id}`);
        setStudents(p => p.filter(s => s._id !== id));
        flash("Student deleted");
      } catch (err) { flash(err.response?.data?.error || "Failed to delete student", "error"); }
    });
  };

  // Delete tab: find a student to remove
  const handleDeleteSearch = async (e) => {
    e.preventDefault();
    try {
      const res = await adminAxios.get("/admin/students", { params: { search: deleteQuery.trim() } });
      setDeleteResults(res.data.students || []);
      setDeleteSearched(true);
    } catch { flash("Failed to search students", "error"); }
  };
  const handleDeleteStudentFromTab = async (id) => {
    await handleDeleteStudent(id);
    setDeleteResults(p => p.filter(s => s._id !== id));
  };

  // A batch name is expected to look like "2022-2026" — treat it as passed
  // out once its end year is this year or earlier.
  const isBatchPassedOut = (batchName) => {
    const match = /(\d{4})\s*-\s*(\d{4})/.exec(batchName || "");
    if (!match) return false;
    return parseInt(match[2], 10) <= new Date().getFullYear();
  };

  // Recompute how many students match the chosen batch/branch, so the admin
  // sees a count before committing to the delete.
  useEffect(() => {
    if (!batchDeleteBatchId) { setBatchDeletePreviewCount(null); return; }
    let cancelled = false;
    (async () => {
      try {
        const params = { batch: batchDeleteBatchId };
        if (batchDeleteBranchId) params.branch = batchDeleteBranchId;
        const res = await adminAxios.get("/admin/students", { params });
        if (!cancelled) setBatchDeletePreviewCount((res.data.students || []).length);
      } catch {
        if (!cancelled) setBatchDeletePreviewCount(null);
      }
    })();
    return () => { cancelled = true; };
  }, [batchDeleteBatchId, batchDeleteBranchId]);

  const handleBatchDeleteStudents = async () => {
    if (!batchDeleteBatchId) return flash("Select a batch first", "error");
    const batchName  = batches.find(b => b._id === batchDeleteBatchId)?.name || "this batch";
    const branchName = branches.find(br => br._id === batchDeleteBranchId)?.name;
    const scopeLabel = branchName ? `${batchName} — ${branchName}` : `${batchName} (all branches)`;

    if (!window.confirm(
      `Delete ALL ${batchDeletePreviewCount ?? ""} student(s) in ${scopeLabel}? ` +
      `This permanently removes their accounts, certificates, profile photos, and the batch's ` +
      `certificate folder(s) from the file server. This cannot be undone.`
    )) return;

    setBatchDeleting(true);
    await runBusy(`Deleting ${batchDeletePreviewCount ?? ""} student(s)…`.replace("  "," "), [
      { until: 4, text: "Removing student records" },
      { until: 15, text: "Deleting certificates, photos and folders from the file server" },
      { until: 999, text: "Still working — large batches take a while. Please don't close the app." },
    ], async () => {
      try {
        const params = {};
        if (batchDeleteBranchId) params.branch = batchDeleteBranchId;
        const res = await adminAxios.delete(`/admin/batches/${batchDeleteBatchId}/students`, { params });
        flash(res.data.message || "Batch students deleted");
        setBatchDeleteBatchId(""); setBatchDeleteBranchId(""); setBatchDeletePreviewCount(null);
        fetchStudents();
      } catch (err) {
        flash(err.response?.data?.error || "Batch delete failed", "error");
      } finally {
        setBatchDeleting(false);
      }
    });
  };

  // Ticks once a second while a move is running so the progress overlay can
  // show the stage and elapsed time instead of looking frozen.
  useEffect(() => {
    if (!movingInProgress) { setMoveElapsed(0); return undefined; }
    const t0 = Date.now();
    const timer = setInterval(() => setMoveElapsed(Math.floor((Date.now() - t0) / 1000)), 500);
    return () => clearInterval(timer);
  }, [movingInProgress]);

  // Phone Back button: close the photo viewer / move dialog first, then step
  // out of an open section back to the dashboard (and only after that does
  // Back reach the app-level "Exit app?" prompt).
  useBackClose(Boolean(viewerPhoto), () => setViewerPhoto(null));
  useBackClose(Boolean(movingStudentId), () => { if (!movingInProgress) setMovingStudentId(null); });
  useBackClose(tab !== null, () => setTab(null));

  const startMoveStudent = (student) => {
    setMovingStudentId(student._id);
    setMoveBatchId(student.batch?._id || "");
    setMoveBranchId(student.branch?._id || "");
  };

  // Retry/repair: re-moves any of the student's files that are not in the
  // folder matching their current batch/branch and refreshes stored URLs.
  const handleResyncFiles = async (id) => {
    await runBusy("Re-syncing files…", [
      { until: 4, text: "Checking the student's certificate folders" },
      { until: 999, text: "Moving files to the right folder" },
    ], async () => {
      try {
        const res = await adminAxios.post(`/admin/students/${id}/resync-files`);
        const fs = res.data.folderSync;
        if (fs?.warning) flash(fs.warning, "error");
        else flash(fs?.filesMoved ? `Re-synced ${fs.filesMoved} file(s)` : "Files already in the right folder");
      } catch (err) { flash(err.response?.data?.error || "Failed to re-sync files", "error"); }
    });
  };

  const handleMoveStudent = async (e) => {
    e.preventDefault();
    const payload = {};
    if (moveBatchId)  payload.batchId  = moveBatchId;
    if (moveBranchId) payload.branchId = moveBranchId;
    if (!payload.batchId && !payload.branchId) return flash("Select a batch and/or branch", "error");
    if (movingInProgress) return;
    setMovingInProgress(true);
    try {
      const res = await adminAxios.patch(`/admin/students/${movingStudentId}`, payload);
      setStudents(p => p.map(s => s._id === movingStudentId ? res.data.student : s));
      const warning = res.data.folderSync?.warning;
      if (warning) flash(`Student moved, but: ${warning}`, "error");
      else flash("Student moved successfully");
      setMovingStudentId(null); setMoveBatchId(""); setMoveBranchId("");
    } catch (err) {
      flash(err.response?.data?.error || "Failed to move student", "error");
    } finally {
      setMovingInProgress(false);
    }
  };

  // ── BATCHES ──
  const handleAddBatch_ = async (e) => {
    e.preventDefault();
    try {
      const res = await adminAxios.post("/admin/batches", { name: batchName.trim() });
      setBatches(p => [res.data.batch, ...p]); setBatchName(""); flash("Batch added");
    } catch (err) { flash(err.response?.data?.error || "Failed to add batch", "error"); }
  };
  const handleAddBatch = busy("Adding batch…", SAVING, handleAddBatch_);

  const handleDeleteBatch_ = async (id) => {
    if (!window.confirm("Delete this batch?")) return;
    try {
      await adminAxios.delete(`/admin/batches/${id}`);
      setBatches(p => p.filter(b => b._id !== id)); flash("Batch deleted");
    } catch { flash("Failed to delete batch", "error"); }
  };
  const handleDeleteBatch = busy("Deleting batch…", SAVING, handleDeleteBatch_);

  // ── BRANCHES ──
  const handleAddBranch_ = async (e) => {
    e.preventDefault();
    try {
      const res = await adminAxios.post("/admin/branches", { name: branchName.trim() });
      setBranches(p => [res.data.branch, ...p]); setBranchName(""); flash("Branch added");
    } catch (err) { flash(err.response?.data?.error || "Failed to add branch", "error"); }
  };
  const handleAddBranch = busy("Adding branch…", SAVING, handleAddBranch_);

  const handleDeleteBranch_ = async (id) => {
    if (!window.confirm("Delete this branch?")) return;
    try {
      await adminAxios.delete(`/admin/branches/${id}`);
      setBranches(p => p.filter(b => b._id !== id)); flash("Branch deleted");
    } catch { flash("Failed to delete branch", "error"); }
  };
  const handleDeleteBranch = busy("Deleting branch…", SAVING, handleDeleteBranch_);

  // ── CATEGORIES ──
  const handleSaveCategory_ = async (e) => {
    e.preventDefault();
    const payload = { ...categoryForm, maxPoints: categoryForm.maxPoints ? Number(categoryForm.maxPoints) : undefined };
    try {
      if (editingCat) {
        const res = await adminAxios.put(`/admin/categories/${editingCat._id}`, payload);
        setCategories(p => p.map(c => c._id === res.data.category._id ? res.data.category : c));
        setEditingCat(null); flash("Category updated");
      } else {
        const res = await adminAxios.post("/admin/categories", payload);
        setCategories(p => [res.data.category, ...p]); flash("Category created");
      }
      setCategoryForm({ name: "", description: "", maxPoints: "", minDuration: "" });
    } catch (err) { flash(err.response?.data?.error || "Failed to save category", "error"); }
  };
  const handleSaveCategory = busy("Saving category…", SAVING, handleSaveCategory_);

  const handleDeleteCategory_ = async (id) => {
    if (!window.confirm("Delete this category?")) return;
    try {
      await adminAxios.delete(`/admin/categories/${id}`);
      setCategories(p => p.filter(c => c._id !== id)); flash("Category deleted");
    } catch { flash("Failed to delete", "error"); }
  };
  const handleDeleteCategory = busy("Deleting category…", SAVING, handleDeleteCategory_);

  const handleAddSub_ = async (catId) => {
    if (!newSub.name || !newSub.points) return flash("Subcategory name + points required", "error");
    try {
      const res = await adminAxios.post(`/admin/categories/${catId}/subcategory`, { name: newSub.name, points: Number(newSub.points) });
      setCategories(p => p.map(c => c._id === catId ? res.data.category : c));
      setNewSub({ name: "", points: "" });
      setAddingSubCatId(null);
      flash("Subcategory added");
    } catch (err) { flash(err.response?.data?.error || "Failed", "error"); }
  };
  const handleAddSub = busy("Adding subcategory…", SAVING, handleAddSub_);

  const handleOpenAddSub = (catId) => {
    setNewSub({ name: "", points: "" });
    setAddingSubCatId(prev => (prev === catId ? null : catId));
  };

  const handleDeleteSub_ = async (catId, subId) => {
    if (!window.confirm("Remove this subcategory?")) return;
    try {
      await adminAxios.delete(`/admin/categories/${catId}/subcategory/${subId}`);
      setCategories(p => p.map(c => c._id !== catId ? c : { ...c, subcategories: c.subcategories.filter(s => s._id !== subId) }));
      flash("Subcategory removed");
    } catch { flash("Failed to remove subcategory", "error"); }
  };
  const handleDeleteSub = busy("Removing subcategory…", SAVING, handleDeleteSub_);

  const handleEditSubOpen = (cat, sub) => {
    setEditingSub({ catId: cat._id, subId: sub._id });
    setEditSubForm({ name: sub.name, points: sub.fixedPoints != null ? String(sub.fixedPoints) : "" });
  };

  const handleEditSubSave_ = async () => {
    if (!editingSub) return;
    const { catId, subId } = editingSub;
    try {
      const payload = { name: editSubForm.name, points: editSubForm.points !== "" ? Number(editSubForm.points) : null };
      const res = await adminAxios.put(`/admin/categories/${catId}/subcategory/${subId}`, payload);
      setCategories(p => p.map(c => c._id === catId ? res.data.category : c));
      setEditingSub(null);
      flash("Subcategory updated");
    } catch (err) { flash(err.response?.data?.error || "Failed to update subcategory", "error"); }
  };
  const handleEditSubSave = busy("Saving subcategory…", SAVING, handleEditSubSave_);

  const handleAddLevel_ = async () => {
    if (!managingLevelsCat || !managingLevelsSub) return;
    if (!newLevel.name.trim()) return flash("Level name required", "error");
    const prizes = newLevel.prizes.filter(p => p.points !== "").map(p => ({ type: p.type, points: Number(p.points) }));
    try {
      const res = await adminAxios.post(`/admin/categories/${managingLevelsCat}/subcategory/${managingLevelsSub}/level`, { name: newLevel.name, prizes });
      setCategories(p => p.map(c => c._id === managingLevelsCat ? res.data.category : c));
      setNewLevel({ name: "", prizes: [{ type: "Participation", points: "" }, { type: "First", points: "" }, { type: "Second", points: "" }, { type: "Third", points: "" }] });
      flash("Level added");
    } catch (err) { flash(err.response?.data?.error || "Failed to add level", "error"); }
  };
  const handleAddLevel = busy("Adding level…", SAVING, handleAddLevel_);

  const handleDeleteLevel_ = async (catId, subId, levelName) => {
    if (!window.confirm(`Remove level "${levelName}"?`)) return;
    try {
      const res = await adminAxios.delete(`/admin/categories/${catId}/subcategory/${subId}/level/${encodeURIComponent(levelName)}`);
      setCategories(p => p.map(c => c._id === catId ? res.data.category : c));
      flash("Level removed");
    } catch (err) { flash(err.response?.data?.error || "Failed to remove level", "error"); }
  };
  const handleDeleteLevel = busy("Removing level…", SAVING, handleDeleteLevel_);

  const handleEditLevelOpen = (level) => {
    setEditingLevelName(level.name);
    // Always show all 4 prize slots so the admin can add a missing one
    // (e.g. a level that only has "Participation" can have First/Second/Third added here too)
    const allTypes = ["Participation", "First", "Second", "Third"];
    setEditLevelForm({
      name: level.name,
      prizes: allTypes.map(type => {
        const existing = level.prizes.find(p => p.type === type);
        return { type, points: existing ? String(existing.points) : "" };
      }),
    });
  };

  const handleEditLevelSave_ = async (catId, subId) => {
    if (!editingLevelName) return;
    if (!editLevelForm.name.trim()) return flash("Level name required", "error");
    const prizes = editLevelForm.prizes.filter(p => p.points !== "").map(p => ({ type: p.type, points: Number(p.points) }));
    if (!prizes.length) return flash("At least one prize with points is required", "error");
    try {
      const res = await adminAxios.put(
        `/admin/categories/${catId}/subcategory/${subId}/level/${encodeURIComponent(editingLevelName)}`,
        { name: editLevelForm.name.trim(), prizes }
      );
      setCategories(p => p.map(c => c._id === catId ? res.data.category : c));
      setEditingLevelName(null);
      flash("Level updated");
    } catch (err) { flash(err.response?.data?.error || "Failed to update level", "error"); }
  };
  const handleEditLevelSave = busy("Saving level…", SAVING, handleEditLevelSave_);

  const exportExcel = () => {
    const ws = XLSX.utils.json_to_sheet(tutors.map(t => ({ Name: t.name, Email: t.email, Batch: t.batch?.name || "", Branch: t.branch?.name || "" })));
    const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, "Tutors");
    XLSX.writeFile(wb, "tutors.xlsx");
  };

  const tabs = [
    { id: "students",   label: "Students",     desc: "Search, add, or delete student accounts",   icon: <UserPlus size={15}/>,   bigIcon: <UserPlus size={26}/>,   cls: "blue"   },
    { id: "tutors",     label: "Tutors",       desc: "Add tutors, assign batches, upload CSV",      icon: <Users size={15}/>,      bigIcon: <Users size={26}/>,      cls: "teal"   },
    { id: "batches",    label: "Batches",      desc: "Manage academic batches",                     icon: <Layers size={15}/>,     bigIcon: <Layers size={26}/>,     cls: "green"  },
    { id: "branches",   label: "Branches",     desc: "Manage department branches",                  icon: <GitBranch size={15}/>,  bigIcon: <GitBranch size={26}/>,  cls: "orange" },
    { id: "categories", label: "Categories",   desc: "Activity point categories & levels",          icon: <Tag size={15}/>,        bigIcon: <Tag size={26}/>,        cls: "purple" },
    { id: "admins",     label: "Admins",       desc: "Manage admin accounts",                       icon: <Shield size={15}/>,     bigIcon: <Shield size={26}/>,     cls: "pink"   },
    { id: "tickets",    label: "Help & Support", desc: "Forwarded requests & tutor questions",         icon: <MessageSquare size={15}/>, bigIcon: <MessageSquare size={26}/>, cls: "amber" },
    { id: "logs",       label: "Activity Log", desc: "See who did what, and when",                  icon: <History size={15}/>,    bigIcon: <History size={26}/>,    cls: "slate"  },
  ];

  const currentTabLabel = tab === "appearance" ? "Appearance" : (tabs.find(t => t.id === tab)?.label || "Dashboard");

  // Every individual feature/card inside every section, so the dashboard
  // search can jump straight to "Add Tutor" or "Batch Delete Students"
  // instead of only matching the 7 big section names. `anchorId` is the
  // DOM id of that feature's card (see the id="..." attributes below);
  // openSection() switches tabs, then we scroll that card into view.
  const searchIndex = [
    { tabId: "students",   subTab: "add",    anchorId: "sf-add-student",     label: "Add Student",             section: "Students",     keywords: "add create new student register enroll" },
    { tabId: "students",   subTab: "search", anchorId: "sf-search-filter",   label: "Search Student",          section: "Students",     keywords: "search filter find student name register number email batch branch move" },
    { tabId: "students",   subTab: "delete", anchorId: "sf-delete-student",  label: "Delete Student",          section: "Students",     keywords: "delete remove student" },
    { tabId: "students",   subTab: "delete", anchorId: "sf-batch-delete",    label: "Delete Entire Batch",     section: "Students",     keywords: "delete remove batch passed out bulk" },
    { tabId: "tutors",     anchorId: "sf-add-tutor",       label: "Add Tutor",               section: "Tutors",       keywords: "add create new tutor hod principal role" },
    { tabId: "tutors",     anchorId: "sf-bulk-upload",     label: "Bulk Upload Tutors (CSV)", section: "Tutors",      keywords: "csv bulk upload import tutors" },
    { tabId: "tutors",     anchorId: "sf-assign-tutor",    label: "Assign Batch/Branch/Role", section: "Tutors",      keywords: "assign tutor batch branch role hod principal" },
    { tabId: "tutors",     anchorId: "sf-all-tutors",      label: "All Tutors",              section: "Tutors",       keywords: "table list tutors delete copy email edit rename name" },
    { tabId: "batches",    anchorId: "sf-add-batch",       label: "Add New Batch",           section: "Batches",      keywords: "add create new batch" },
    { tabId: "batches",    anchorId: "sf-all-batches",     label: "All Batches",             section: "Batches",      keywords: "table list batches delete" },
    { tabId: "branches",   anchorId: "sf-add-branch",      label: "Add New Branch",          section: "Branches",     keywords: "add create new branch department" },
    { tabId: "branches",   anchorId: "sf-all-branches",    label: "All Branches",            section: "Branches",     keywords: "table list branches delete department" },
    { tabId: "categories", anchorId: "sf-add-category",    label: "Add Category",            section: "Categories",   keywords: "add create new category points cap duration" },
    { tabId: "categories", anchorId: "sf-add-subcategory", label: "Add Subcategory",         section: "Categories",   keywords: "subcategory sub category points" },
    { tabId: "categories", anchorId: "sf-category-list",   label: "All Categories & Levels", section: "Categories",   keywords: "table list categories levels prizes subcategories edit delete" },
    { tabId: "admins",     anchorId: "sf-add-admin",       label: "Add Admin",               section: "Admins",       keywords: "add create new admin account" },
    { tabId: "admins",     anchorId: "sf-all-admins",      label: "All Admins",              section: "Admins",       keywords: "table list admins delete" },
    { tabId: "tickets",    anchorId: "sf-tickets",         label: "Help & Support",          section: "Help & Support", keywords: "tickets help support complaints requests forwarded tutor resolve" },
    { tabId: "logs",       anchorId: "sf-activity-log",    label: "Activity Log",            section: "Activity Log", keywords: "logs history who did what filter export csv" },
  ];

  const searchQuery = dashboardSearch.trim().toLowerCase();
  const visibleDashboardCards = tabs.filter(t =>
    !searchQuery || t.label.toLowerCase().includes(searchQuery)
  );
  // Deeper feature-level matches, shown as a results list under the search
  // box whenever there's something typed in — these link into a specific
  // card inside a section, not just the section itself.
  const matchedFeatures = searchQuery
    ? searchIndex.filter(f =>
        f.label.toLowerCase().includes(searchQuery) ||
        f.section.toLowerCase().includes(searchQuery) ||
        f.keywords.includes(searchQuery)
      )
    : [];

  // Jump to a specific feature from a search result: open its section, then
  // scroll that feature's card into view once the section has rendered.
  const goToFeature = (feature) => {
    setDashboardSearch("");
    if (feature.subTab) setStudentView(feature.subTab);
    openSection(feature.tabId).then(() => {
      setTimeout(() => {
        document.getElementById(feature.anchorId)?.scrollIntoView({ behavior: "smooth", block: "start" });
      }, 120);
    });
  };

  return (
    <div className={`admin-panel${tab !== null ? " has-nav" : ""}`}>

      {/* ── Fixed WhatsApp-style top bar: avatar, admin name, current page title, three-dot menu ── */}
      <header className="ap-topbar">
        <div className="ap-topbar-avatar-wrap">
          <div
            className="ap-admin-completion-wrap"
            title={`Admin profile completion: ${adminCompletion}%. Login = 25%, profile photo = 25%, and any two admin actions = 50%.`}
          >
            <ProfileCompletionRing percent={adminCompletion} size={46} className="compact">
            <button
              className="ap-topbar-avatar"
              onClick={() => adminPhoto ? setViewerPhoto({ src: adminPhoto, name: adminEmail }) : handleAdminPhotoClick()}
              aria-label={adminPhoto ? "View profile photo" : "Add profile photo"}
              type="button"
            >
              <SafeImg src={adminPhoto} alt={adminEmail} className="no-img-callout" {...noImgCallout} fallback={<span>{adminInitials}</span>}/>
            </button>
            </ProfileCompletionRing>
          </div>
          <input ref={adminPhotoInputRef} type="file" accept="image/*" hidden onChange={handleAdminPhotoFileChange}/>
        </div>

        {tab !== null && (
          <button
            className="ap-topbar-back"
            onClick={goToDashboard}
            aria-label="Back to dashboard"
            type="button"
          >
            <ChevronLeft size={22}/>
          </button>
        )}

        <span className="ap-topbar-title">{tab === null ? adminEmail : currentTabLabel}</span>

        <div className="ap-topbar-notif" ref={notifRef}>
          <button
            className="ap-topbar-notif-btn"
            onClick={() => setNotifOpen(o => !o)}
            aria-label={ticketUnreadCount > 0 ? `${ticketUnreadCount} new tickets` : "Notifications"}
            aria-haspopup="true"
            aria-expanded={notifOpen}
            type="button"
          >
            <Bell size={20}/>
            {ticketUnreadCount > 0 && (
              <span className="ap-topbar-notif-badge">{ticketUnreadCount > 99 ? "99+" : ticketUnreadCount}</span>
            )}
          </button>

          {notifOpen && (
            <div className="ap-topbar-dropdown ap-notif-dropdown" role="menu">
              <div className="ap-notif-dropdown-header">New Requests</div>
              {ticketNotifications.length === 0 ? (
                <div className="ap-notif-empty">No new tickets right now.</div>
              ) : (
                ticketNotifications.map(n => (
                  <button
                    key={n._id}
                    role="menuitem"
                    type="button"
                    className="ap-notif-item"
                    onClick={() => goToTicketFromNotification(n._id)}
                  >
                    <span className="ap-notif-item-subject">{n.subject}</span>
                    <span className="ap-notif-item-meta">
                      {n.raisedByName} ({n.raisedByRole}){n.forwardedBy?.name ? ` · forwarded by ${n.forwardedBy.name}` : ''}
                    </span>
                  </button>
                ))
              )}
            </div>
          )}
        </div>

        <div className="ap-topbar-menu" ref={menuRef}>
          <button
            className="ap-topbar-menu-btn"
            onClick={() => setMenuOpen(o => !o)}
            aria-label="More options"
            aria-haspopup="true"
            aria-expanded={menuOpen}
            type="button"
          >
            <MoreVertical size={22}/>
          </button>

          {menuOpen && (
            <div className="ap-topbar-dropdown" role="menu">
              <button role="menuitem" type="button" onClick={() => { setMenuOpen(false); handleAdminPhotoClick(); }}>
                <Camera size={16}/>
                <span>{adminPhoto ? "Change Photo" : "Add Photo"}</span>
              </button>
              {adminPhoto && (
                <button role="menuitem" type="button" className="danger" onClick={() => { setMenuOpen(false); handleAdminPhotoDelete(); }}>
                  <Trash2 size={16}/>
                  <span>Delete Photo</span>
                </button>
              )}
              <button role="menuitem" type="button" onClick={() => { setMenuOpen(false); exportExcel(); }}>
                <Download size={16}/>
                <span>Export Tutors</span>
              </button>
              <div className="ap-topbar-dropdown-divider" role="separator" />
              <button role="menuitem" type="button" onClick={() => { setMenuOpen(false); setTab("appearance"); }}>
                <Palette size={16}/>
                <span>Appearance</span>
              </button>
              <div className="ap-topbar-dropdown-divider" role="separator" />
              <button role="menuitem" type="button" className="danger" onClick={() => { setMenuOpen(false); handleLogout(); }}>
                <LogOut size={16}/>
                <span>Logout</span>
              </button>
            </div>
          )}
        </div>
      </header>

      <ConfirmDialog
        open={logoutConfirmOpen}
        title="Log out?"
        message="You'll need to sign in again to access your account."
        confirmLabel="Log out"
        cancelLabel="Cancel"
        variant="danger"
        icon={<LogOut size={24} />}
        loading={loggingOut}
        onConfirm={confirmLogout}
        onCancel={() => setLogoutConfirmOpen(false)}
      />

      {/* ── Nav: left sidebar on desktop/tablet only. On mobile, navigation
          happens entirely through the dashboard cards + back button below —
          no more tiny bottom-bar icons. ── */}
      {tab !== null && (
        <nav className="ap-nav">
          {tabs.map(t => (
            <button key={t.id} className={`ap-tab ${tab === t.id ? "active" : ""}`} onClick={() => openSection(t.id)}>
              <span className="ap-tab-icon-wrap">
                {t.icon}
                {t.id === "tickets" && ticketUnreadCount > 0 && (
                  <span className="ap-tab-badge" aria-label={`${ticketUnreadCount} new tickets`}>
                    {ticketUnreadCount > 99 ? "99+" : ticketUnreadCount}
                  </span>
                )}
              </span>
              <span>{t.label}</span>
            </button>
          ))}
        </nav>
      )}

      <div className="ap-content">

        <OfflineBanner />
        <NotificationPermissionBanner role="admin" />

        {/* ── Toast ── */}
        {msg && <div className={`ap-toast ${msgType}`}>{msg}</div>}

        {/* ══════════════ DASHBOARD ══════════════ */}
        {tab === null && (
          <div className="ap-dashboard">
            <ProfileCompletionHint admin steps={adminCompletionSteps} />
            <div className="ap-dashboard-search">
              <Search size={18}/>
              <input
                className="ap-dashboard-search-input"
                placeholder="Search…  e.g. Add Tutor, Batch Delete, CSV Upload"
                value={dashboardSearch}
                onChange={e => setDashboardSearch(e.target.value)}
                onKeyDown={e => {
                  if (e.key !== "Enter") return;
                  if (matchedFeatures.length > 0) goToFeature(matchedFeatures[0]);
                  else if (visibleDashboardCards.length === 1) openSection(visibleDashboardCards[0].id);
                }}
              />
              {dashboardSearch && (
                <button type="button" className="ap-dashboard-search-clear" aria-label="Clear search" onClick={() => setDashboardSearch("")}>
                  <X size={16}/>
                </button>
              )}
            </div>

            {/* Deep results: specific features/cards inside sections, not just
                the section itself — e.g. typing "csv" jumps straight to the
                Bulk Upload card inside Tutors. */}
            {searchQuery && matchedFeatures.length > 0 && (
              <div className="ap-search-results">
                {matchedFeatures.map(f => (
                  <button key={f.anchorId} type="button" className="ap-search-result" onClick={() => goToFeature(f)}>
                    <Search size={14} className="ap-search-result-icon"/>
                    <span className="ap-search-result-label">{f.label}</span>
                    <span className="ap-search-result-section">{f.section}</span>
                  </button>
                ))}
              </div>
            )}

            {visibleDashboardCards.length === 0 ? (
              matchedFeatures.length === 0 && (
                <div className="ap-empty">No section or feature matches "{dashboardSearch}".</div>
              )
            ) : (
              <div className="ap-dashboard-grid">
                {visibleDashboardCards.map(t => (
                  <button key={t.id} className="ap-dashboard-card" onClick={() => openSection(t.id)} type="button">
                    <div className={`ap-dashboard-card-icon ${t.cls}`}>
                      {t.bigIcon}
                      {t.id === "tickets" && ticketUnreadCount > 0 && (
                        <span className="ap-dashboard-card-badge" aria-label={`${ticketUnreadCount} new tickets`}>
                          {ticketUnreadCount > 99 ? "99+" : ticketUnreadCount}
                        </span>
                      )}
                    </div>
                    <span className="ap-dashboard-card-label">{t.label}</span>
                    <span className="ap-dashboard-card-desc">{t.desc}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {sectionLoading && <div className="ap-empty" style={{ margin: "1rem 0" }}>Loading…</div>}

        {/* ══════════════ STUDENTS ══════════════ */}
        {tab === "students" && (
          <div className="sv-wrap">
            {/* Three clear sub-tabs: Search · Add · Delete */}
            <div className="sv-tabs" role="tablist" aria-label="Student actions">
              <button role="tab" type="button" aria-selected={studentView === "search"} className={`sv-tab sv-blue${studentView === "search" ? " active" : ""}`} onClick={() => setStudentView("search")}>
                <span className="sv-tab-icon"><Search size={18}/></span>
                <span className="sv-tab-text"><strong>Search Student</strong><small>Find, move or re-sync</small></span>
              </button>
              <button role="tab" type="button" aria-selected={studentView === "add"} className={`sv-tab sv-green${studentView === "add" ? " active" : ""}`} onClick={() => setStudentView("add")}>
                <span className="sv-tab-icon"><UserPlus size={18}/></span>
                <span className="sv-tab-text"><strong>Add Student</strong><small>Create a new account</small></span>
              </button>
              <button role="tab" type="button" aria-selected={studentView === "delete"} className={`sv-tab sv-red${studentView === "delete" ? " active" : ""}`} onClick={() => setStudentView("delete")}>
                <span className="sv-tab-icon"><Trash2 size={18}/></span>
                <span className="sv-tab-text"><strong>Delete Student</strong><small>Remove one or a whole batch</small></span>
              </button>
            </div>

            {/* ───── 1. SEARCH ───── */}
            {studentView === "search" && (
              <div>
                <div className="ap-card" id="sf-search-filter">
                  <div className="ap-card-header">
                    <div className="ap-card-icon green"><Search size={16}/></div>
                    <h3>Search for a student</h3>
                  </div>
                  <div className="ap-card-body">
                    <form
                      className="ap-form"
                      onSubmit={e => { e.preventDefault(); runBusy("Searching students…", [{ until: 999, text: "Loading results" }], () => fetchStudents()); }}
                    >
                      <div className="sv-searchbar">
                        <Search size={16}/>
                        <input
                          className="ap-input" placeholder="Type a name, register number or email…" value={studentSearch}
                          onChange={e => setStudentSearch(e.target.value)}
                        />
                        <button type="submit" className="btn-primary ap-btn">Search</button>
                      </div>
                      <div className="ap-form-row">
                        <div className="ap-field">
                          <label>Batch (optional)</label>
                          <select className="ap-select" value={studentBatchFilter} onChange={e => setStudentBatchFilter(e.target.value)}>
                            <option value="">All batches</option>
                            {batches.map(b => <option key={b._id} value={b._id}>{b.name}</option>)}
                          </select>
                        </div>
                        <div className="ap-field">
                          <label>Branch (optional)</label>
                          <select className="ap-select" value={studentBranchFilter} onChange={e => setStudentBranchFilter(e.target.value)}>
                            <option value="">All branches</option>
                            {branches.map(br => <option key={br._id} value={br._id}>{br.name}</option>)}
                          </select>
                        </div>
                      </div>
                      {(studentSearch || studentBatchFilter || studentBranchFilter) && (
                        <button
                          type="button" className="btn ap-btn sm" style={{ alignSelf: "flex-start" }}
                          onClick={() => { setStudentSearch(""); setStudentBatchFilter(""); setStudentBranchFilter(""); }}
                        >
                          <X size={13}/> Clear filters
                        </button>
                      )}
                      <p className="sv-hint">Results load only when you press <strong>Search</strong>.</p>
                    </form>
                  </div>
                </div>

                {/* Move student modal — overlay so it's visible regardless of scroll position */}
                {movingStudentId && (
                  <div className="ap-modal-overlay" onClick={() => { if (!movingInProgress) setMovingStudentId(null); }}>
                    <div className="ap-modal-panel" onClick={e => e.stopPropagation()} aria-busy={movingInProgress}>
                      <h3><ArrowRightLeft size={16}/> Move {students.find(s => s._id === movingStudentId)?.name || "Student"}</h3>
                      <p style={{ fontSize: "0.82rem", color: "var(--ap-muted)", margin: "0.25rem 0 1rem" }}>
                        Choose a new batch and/or branch. Leave either as "No change" to keep it as-is.
                      </p>
                      <form onSubmit={handleMoveStudent} className="ap-form">
                        <div className="ap-field">
                          <label>Batch</label>
                          <select className="ap-select" disabled={movingInProgress} value={moveBatchId} onChange={e => setMoveBatchId(e.target.value)}>
                            <option value="">No change</option>
                            {batches.map(b => <option key={b._id} value={b._id}>{b.name}</option>)}
                          </select>
                        </div>
                        <div className="ap-field">
                          <label>Branch</label>
                          <select className="ap-select" disabled={movingInProgress} value={moveBranchId} onChange={e => setMoveBranchId(e.target.value)}>
                            <option value="">No change</option>
                            {branches.map(br => <option key={br._id} value={br._id}>{br.name}</option>)}
                          </select>
                        </div>
                        <div className="ap-modal-actions">
                          <button type="button" className="btn ap-btn" disabled={movingInProgress} onClick={() => setMovingStudentId(null)}>Cancel</button>
                          <button className="btn-primary ap-btn" type="submit" disabled={movingInProgress}>
                            {movingInProgress ? <><Loader2 size={15} className="icon-spin" /> Moving…</> : "Move Student"}
                          </button>
                        </div>
                      </form>

                      {movingInProgress && (
                        <div className="ap-progress-cover" role="status" aria-live="polite">
                          <Loader2 size={30} className="icon-spin ap-progress-icon" />
                          <strong>Moving student…</strong>
                          <span className="ap-progress-stage">
                            {moveElapsed < 3 ? "Updating student record"
                              : moveElapsed < 8 ? "Moving certificate files to the new folder"
                              : "Still working — large uploads take a little longer"}
                          </span>
                          <div className="ap-progress-bar"><span /></div>
                          <span className="ap-progress-note">Please keep this screen open · {moveElapsed}s</span>
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {/* Results */}
                <div className="ap-card" id="sf-students-table">
                  <div className="ap-card-header">
                    <div className="ap-card-icon blue"><Users size={16}/></div>
                    <h3>Results {studentsEverLoaded && <span style={{ color: "var(--ap-muted)", fontWeight: 400 }}>({students.length})</span>}</h3>
                  </div>
                  <div className="sv-results">
                    {!studentsEverLoaded ? (
                      <div className="ap-empty">Enter a name, register number or email — or pick a batch/branch — then press <strong>Search</strong>.</div>
                    ) : students.length === 0 ? (
                      <div className="ap-empty">No students found.</div>
                    ) : students.map(s => (
                      <div className="sv-student" key={s._id}>
                        <AvatarThumb src={s.profilePhoto} name={s.name} onClick={() => setViewerPhoto({ src: s.profilePhoto, name: s.name })}/>
                        <div className="sv-student-info">
                          <div className="sv-student-name">{s.name}</div>
                          <div className="sv-student-sub">{s.registerNumber} · {s.email}</div>
                          <div className="sv-chips">
                            {s.batch?.name && <span className="ap-badge assigned">{s.batch.name}</span>}
                            {s.branch?.name && <span className="ap-badge assigned">{s.branch.name}</span>}
                            {s.isLateralEntry && <span className="ap-badge none">Lateral</span>}
                            <span className="sv-points">{s.totalPoints ?? 0} pts</span>
                          </div>
                        </div>
                        <div className="sv-student-actions">
                          <button onClick={() => startMoveStudent(s)} className="btn ap-btn sm"><ArrowRightLeft size={13}/> Move</button>
                          <button onClick={() => handleResyncFiles(s._id)} className="btn ap-btn sm" title="Re-move this student's certificates into the folder for their current batch">Re-sync files</button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {/* ───── 2. ADD ───── */}
            {studentView === "add" && (
              <div className="ap-card" id="sf-add-student">
                <div className="ap-card-header">
                  <div className="ap-card-icon green"><UserPlus size={16}/></div>
                  <h3>Add a new student</h3>
                </div>
                <div className="ap-card-body">
                  <p className="sv-hint" style={{ marginTop: 0 }}>A login is created automatically and a welcome email with the default password is sent to the student.</p>
                  <form onSubmit={handleAddStudent} className="ap-form">
                    <div className="ap-field"><label>Full Name</label><input placeholder="e.g. Arjun Menon" value={studentForm.name} className="ap-input" required onChange={e => setStudentForm({ ...studentForm, name: e.target.value })}/></div>
                    <div className="ap-form-row">
                      <div className="ap-field"><label>Register Number</label><input placeholder="e.g. 2301131001" value={studentForm.registerNumber} className="ap-input" required onChange={e => setStudentForm({ ...studentForm, registerNumber: e.target.value })}/></div>
                      <div className="ap-field"><label>Email</label><input type="email" placeholder="student@example.com" value={studentForm.email} className="ap-input" required onChange={e => setStudentForm({ ...studentForm, email: e.target.value })}/></div>
                    </div>
                    <div className="ap-form-row">
                      <div className="ap-field">
                        <label>Batch *</label>
                        <select className="ap-select" value={studentForm.batchId} required onChange={e => setStudentForm({ ...studentForm, batchId: e.target.value })}>
                          <option value="">Select batch</option>
                          {batches.map(b => <option key={b._id} value={b._id}>{b.name}</option>)}
                        </select>
                      </div>
                      <div className="ap-field">
                        <label>Branch *</label>
                        <select className="ap-select" value={studentForm.branchId} required onChange={e => setStudentForm({ ...studentForm, branchId: e.target.value })}>
                          <option value="">Select branch</option>
                          {branches.map(br => <option key={br._id} value={br._id}>{br.name}</option>)}
                        </select>
                      </div>
                    </div>
                    <label className="sv-check">
                      <input type="checkbox" checked={studentForm.isLateralEntry} onChange={e => setStudentForm({ ...studentForm, isLateralEntry: e.target.checked })}/>
                      Lateral Entry student (40 pts required instead of 60)
                    </label>
                    <button className="btn-primary ap-btn" type="submit"><UserPlus size={15}/> Add Student</button>
                  </form>
                  {createdStudentPassword && (
                    <div className={`sv-notice ${studentWelcomeEmailSent ? "ok" : "warn"}`}>
                      {studentWelcomeEmailSent
                        ? "✓ Student added. Welcome email sent with their login details."
                        : <>Student added, but the welcome email could not be sent. Temporary password: <strong>{createdStudentPassword}</strong></>}
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* ───── 3. DELETE ───── */}
            {studentView === "delete" && (
              <div>
                <div className="ap-card" id="sf-delete-student" style={{ borderColor: "#fecaca" }}>
                  <div className="ap-card-header">
                    <div className="ap-card-icon" style={{ background: "#fef2f2", color: "#dc2626" }}><Trash2 size={16}/></div>
                    <h3>Delete a single student</h3>
                  </div>
                  <div className="ap-card-body">
                    <p className="sv-hint" style={{ marginTop: 0 }}>Search for the student, then delete them. Their certificates and profile photo are permanently removed too.</p>
                    <form className="ap-form" onSubmit={handleDeleteSearch}>
                      <div className="sv-searchbar">
                        <Search size={16}/>
                        <input className="ap-input" placeholder="Name, register number or email…" value={deleteQuery} onChange={e => setDeleteQuery(e.target.value)} required/>
                        <button type="submit" className="btn ap-btn">Find</button>
                      </div>
                    </form>
                    {deleteSearched && (
                      <div className="sv-results" style={{ marginTop: "0.75rem" }}>
                        {deleteResults.length === 0 ? <div className="ap-empty">No matching students.</div> : deleteResults.map(s => (
                          <div className="sv-student" key={s._id}>
                            <AvatarThumb src={s.profilePhoto} name={s.name} onClick={() => setViewerPhoto({ src: s.profilePhoto, name: s.name })}/>
                            <div className="sv-student-info">
                              <div className="sv-student-name">{s.name}</div>
                              <div className="sv-student-sub">{s.registerNumber} · {s.batch?.name || "—"} · {s.branch?.name || "—"}</div>
                            </div>
                            <div className="sv-student-actions">
                              <button onClick={() => handleDeleteStudentFromTab(s._id)} className="btn ap-btn sm danger"><Trash2 size={13}/> Delete</button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>

                {/* Batch delete — clear out an entire passed-out batch (optionally scoped to one branch) */}
                <div className="ap-card" id="sf-batch-delete" style={{ marginTop: "1rem", borderColor: "#fecaca" }}>
                  <div className="ap-card-header">
                    <div className="ap-card-icon" style={{ background: "#fef2f2", color: "#dc2626" }}><Layers size={16}/></div>
                    <h3>Delete an entire batch</h3>
                  </div>
                  <div className="ap-card-body">
                    <p className="sv-hint" style={{ marginTop: 0 }}>
                      Removes every student in a batch at once — meant for batches that have passed out. This deletes accounts,
                      certificates, profile photos and the batch's certificate folder(s). Optionally limit it to one branch.
                    </p>
                    <div className="ap-form-row">
                      <div className="ap-field">
                        <label>Batch *</label>
                        <select className="ap-select" value={batchDeleteBatchId} onChange={e => setBatchDeleteBatchId(e.target.value)}>
                          <option value="">Select batch</option>
                          {batches.map(b => (
                            <option key={b._id} value={b._id}>
                              {b.name}{isBatchPassedOut(b.name) ? " — passed out" : ""}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div className="ap-field">
                        <label>Branch</label>
                        <select className="ap-select" value={batchDeleteBranchId} onChange={e => setBatchDeleteBranchId(e.target.value)}>
                          <option value="">All branches</option>
                          {branches.map(br => <option key={br._id} value={br._id}>{br.name}</option>)}
                        </select>
                      </div>
                      <button
                        type="button" className="btn ap-btn sm danger"
                        disabled={!batchDeleteBatchId || batchDeleting || batchDeletePreviewCount === 0}
                        onClick={handleBatchDeleteStudents}
                      >
                        <Trash2 size={13}/> {batchDeleting ? "Deleting…" : "Delete Batch"}
                      </button>
                    </div>
                    {batchDeleteBatchId && (
                      <p className="sv-hint">
                        {batchDeletePreviewCount === null ? "Checking matching students…" :
                          batchDeletePreviewCount === 0 ? "No students match this selection." :
                          `${batchDeletePreviewCount} student(s) will be permanently deleted.`}
                      </p>
                    )}
                  </div>
                </div>
              </div>
            )}
          </div>
        )}

        {/* ══════════════ TUTORS ══════════════ */}
        {tab === "tutors" && (
          <div>
            <div className="ap-grid-2">
              {/* Add tutor */}
              <div className="ap-card" id="sf-add-tutor">
                <div className="ap-card-header">
                  <div className="ap-card-icon blue"><UserPlus size={16}/></div>
                  <h3>Add Tutor</h3>
                </div>
                <div className="ap-card-body">
                  <form onSubmit={handleTutorCreate} className="ap-form">
                    <div className="ap-field"><label>Full Name</label><input placeholder="e.g. Dr. Ravi Kumar" value={tutorForm.name} className="ap-input" required onChange={e => setTutorForm({ ...tutorForm, name: e.target.value })}/></div>
                    <div className="ap-field"><label>Email</label><input type="email" placeholder="tutor@college.edu" value={tutorForm.email} className="ap-input" required onChange={e => setTutorForm({ ...tutorForm, email: e.target.value })}/></div>
                    <div className="ap-field"><label>Password</label><input type="password" placeholder="Set a password" value={tutorForm.password} className="ap-input" required onChange={e => setTutorForm({ ...tutorForm, password: e.target.value })}/></div>
                    <div className="ap-field">
                      <label>Role</label>
                      <select className="ap-select" value={tutorForm.role} onChange={e => setTutorForm({ ...tutorForm, role: e.target.value })}>
                        <option value="tutor">Tutor (own batch + branch)</option>
                        <option value="hod">HOD (whole department)</option>
                        <option value="principal">Principal (everything)</option>
                      </select>
                    </div>
                    <div className="ap-field">
                      <label>Batch{tutorForm.role === "tutor" && " *"}</label>
                      <select className="ap-select" value={tutorForm.batchId} onChange={e => setTutorForm({ ...tutorForm, batchId: e.target.value })} disabled={tutorForm.role === "hod" || tutorForm.role === "principal"} required={tutorForm.role === "tutor"}>
                        <option value="">Select batch</option>
                        {batches.map(b => <option key={b._id} value={b._id}>{b.name}</option>)}
                      </select>
                    </div>
                    <div className="ap-field">
                      <label>Branch{tutorForm.role !== "principal" && " *"}</label>
                      <select className="ap-select" value={tutorForm.branchId} onChange={e => setTutorForm({ ...tutorForm, branchId: e.target.value })} disabled={tutorForm.role === "principal"} required={tutorForm.role !== "principal"}>
                        <option value="">Select branch</option>
                        {branches.map(br => <option key={br._id} value={br._id}>{br.name}</option>)}
                      </select>
                    </div>
                    {(tutorForm.role === "hod" || tutorForm.role === "principal") && (
                      <p style={{ fontSize: "0.8rem", color: "var(--ap-muted)", margin: "-0.25rem 0 0.5rem" }}>
                        {tutorForm.role === "hod"
                          ? "HOD sees every batch within the branch you pick above."
                          : "Principal sees every batch and branch — nothing to pick here."}
                      </p>
                    )}
                    <button className="btn-primary ap-btn" type="submit"><UserPlus size={15}/> Create Tutor</button>
                  </form>
                </div>
              </div>

              {/* CSV upload */}
              <div className="ap-card" id="sf-bulk-upload">
                <div className="ap-card-header">
                  <div className="ap-card-icon green"><FilePlus size={16}/></div>
                  <h3>Bulk Upload (CSV)</h3>
                </div>
                <div className="ap-card-body">
                  <p style={{ fontSize: "0.85rem", color: "var(--ap-muted)", marginBottom: "1rem" }}>
                    CSV columns: <strong>name, email, password, role, batch, branch</strong><br/>
                    <span style={{ fontSize: "0.78rem" }}>
                      role is <code>tutor</code>, <code>hod</code>, or <code>principal</code>. batch/branch are the exact <strong>names</strong> (not IDs) — leave batch blank for hod/principal, leave both blank for principal.
                    </span>
                  </p>
                  <form onSubmit={handleCsvUpload} className="ap-form">
                    <input ref={tutorCsvRef} type="file" accept=".csv" style={{ fontSize: "0.875rem" }}/>
                    <button className="btn ap-btn" type="submit"><FilePlus size={15}/> Upload CSV</button>
                  </form>
                </div>
              </div>
            </div>

            {/* Assign batch/branch/role */}
            <div className="ap-assign-panel" id="sf-assign-tutor">
              <h3><Link2 size={16}/> Assign Batch, Branch &amp; Role to Tutor</h3>
              <form onSubmit={handleAssign} className="ap-form-row">
                <div className="ap-field">
                  <label>Tutor *</label>
                  <select className="ap-select" value={assignTutorId} onChange={e => setAssignTutorId(e.target.value)} required>
                    <option value="">Select tutor</option>
                    {tutors.map(t => <option key={t._id} value={t._id}>{t.name}</option>)}
                  </select>
                </div>
                <div className="ap-field">
                  <label>Role</label>
                  <select className="ap-select" value={assignRole} onChange={e => setAssignRole(e.target.value)}>
                    <option value="">No change</option>
                    <option value="tutor">Tutor (own batch + branch)</option>
                    <option value="hod">HOD (whole department)</option>
                    <option value="principal">Principal (everything)</option>
                  </select>
                </div>
                <div className="ap-field">
                  <label>Batch</label>
                  <select className="ap-select" value={assignBatchId} onChange={e => setAssignBatchId(e.target.value)} disabled={assignRole === "hod" || assignRole === "principal"}>
                    <option value="">No change</option>
                    {batches.map(b => <option key={b._id} value={b._id}>{b.name}</option>)}
                  </select>
                </div>
                <div className="ap-field">
                  <label>Branch</label>
                  <select className="ap-select" value={assignBranchId} onChange={e => setAssignBranchId(e.target.value)} disabled={assignRole === "principal"}>
                    <option value="">No change</option>
                    {branches.map(br => <option key={br._id} value={br._id}>{br.name}</option>)}
                  </select>
                </div>
                <div className="ap-field">
                  <label>&nbsp;</label>
                  <button className="btn-primary ap-btn" type="submit">Assign</button>
                </div>
              </form>
              {(assignRole === "hod" || assignRole === "principal") && (
                <p style={{ fontSize: "0.8rem", color: "var(--ap-muted)", marginTop: "0.5rem" }}>
                  {assignRole === "hod"
                    ? "HOD sees every batch within the branch you pick above — batch is cleared automatically."
                    : "Principal sees every batch and branch — both are cleared automatically."}
                </p>
              )}
            </div>

            {/* Tutor table */}
            <div className="ap-card" id="sf-all-tutors">
              <div className="ap-card-header">
                <div className="ap-card-icon blue"><Users size={16}/></div>
                <h3>All Tutors <span style={{ color: "var(--ap-muted)", fontWeight: 400 }}>({tutors.length})</span></h3>
              </div>
              <div className="ap-table-wrap">
                {tutors.length === 0 ? <div className="ap-empty">No tutors yet. Add one above.</div> : (
                  <table className="ap-table">
                    <thead><tr>
                      <th>Photo</th><th>Name</th><th>Email</th><th>Role</th><th>Batch</th><th>Branch</th><th>Actions</th>
                    </tr></thead>
                    <tbody>
                      {tutors.map(t => (
                        <tr key={t._id}>
                          <td><AvatarThumb src={t.profilePhoto} name={t.name} onClick={() => setViewerPhoto({ src: t.profilePhoto, name: t.name })}/></td>
                          <td style={{ fontWeight: 600 }}>
                            {editingTutorId === t._id ? (
                              <input
                                className="ap-input"
                                value={editTutorName}
                                autoFocus
                                maxLength={100}
                                style={{ minWidth: 160 }}
                                onChange={e => setEditTutorName(e.target.value)}
                                onKeyDown={e => {
                                  if (e.key === "Enter") handleTutorRename(t._id);
                                  if (e.key === "Escape") { setEditingTutorId(null); setEditTutorName(""); }
                                }}
                              />
                            ) : t.name}
                          </td>
                          <td style={{ color: "var(--ap-muted)" }}>{t.email}</td>
                          <td>
                            {t.role === "principal" ? <span className="ap-badge assigned" style={{ background: "#fdf2f8", color: "#be185d" }}>Principal</span>
                              : t.role === "hod" ? <span className="ap-badge assigned" style={{ background: "#fff7ed", color: "#ea580c" }}>HOD</span>
                              : <span className="ap-badge none">Tutor</span>}
                          </td>
                          <td>{t.batch?.name  ? <span className="ap-badge assigned">{t.batch.name}</span>  : <span className="ap-badge none">—</span>}</td>
                          <td>{t.branch?.name ? <span className="ap-badge assigned">{t.branch.name}</span> : <span className="ap-badge none">—</span>}</td>
                          <td>
                            <div className="ap-table-actions">
                              {editingTutorId === t._id ? (
                                <>
                                  <button onClick={() => handleTutorRename(t._id)} className="btn-primary ap-btn sm">Save</button>
                                  <button onClick={() => { setEditingTutorId(null); setEditTutorName(""); }} className="btn ap-btn sm">Cancel</button>
                                </>
                              ) : (
                                <button onClick={() => { setEditingTutorId(t._id); setEditTutorName(t.name); }} className="btn ap-btn sm"><Edit2 size={13}/> Edit Name</button>
                              )}
                              <button onClick={() => navigator.clipboard.writeText(t.email)} className="btn ap-btn sm">Copy Email</button>
                              <button onClick={() => handleDeleteTutor(t._id)} className="btn ap-btn sm danger"><Trash2 size={13}/> Delete</button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </div>
          </div>
        )}

        {/* ══════════════ BATCHES ══════════════ */}
        {tab === "batches" && (
          <div>
            <div className="ap-card" id="sf-add-batch" style={{ maxWidth: 480, marginBottom: "1.5rem" }}>
              <div className="ap-card-header">
                <div className="ap-card-icon green"><Layers size={16}/></div>
                <h3>Add New Batch</h3>
              </div>
              <div className="ap-card-body">
                <form onSubmit={handleAddBatch} className="ap-form ap-inline-add-form">
                  <div className="ap-field ap-inline-add-field">
                    <label>Batch Name</label>
                    <input value={batchName} onChange={e => setBatchName(e.target.value)} className="ap-input" placeholder="e.g. 2022-2026" required/>
                  </div>
                  <button className="btn-primary ap-btn" type="submit"><Plus size={15}/> Add</button>
                </form>
              </div>
            </div>

            <div className="ap-card" id="sf-all-batches">
              <div className="ap-card-header">
                <div className="ap-card-icon green"><Layers size={16}/></div>
                <h3>All Batches <span style={{ color: "var(--ap-muted)", fontWeight: 400 }}>({batches.length})</span></h3>
              </div>
              <div className="ap-table-wrap">
                {batches.length === 0 ? <div className="ap-empty">No batches yet.</div> : (
                  <table className="ap-table">
                    <thead><tr><th>Batch Name</th><th>Action</th></tr></thead>
                    <tbody>
                      {batches.map(b => (
                        <tr key={b._id}>
                          <td style={{ fontWeight: 600 }}>{b.name}</td>
                          <td><button onClick={() => handleDeleteBatch(b._id)} className="btn ap-btn sm danger"><Trash2 size={13}/> Delete</button></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </div>
          </div>
        )}

        {/* ══════════════ BRANCHES ══════════════ */}
        {tab === "branches" && (
          <div>
            <div className="ap-card" id="sf-add-branch" style={{ maxWidth: 480, marginBottom: "1.5rem" }}>
              <div className="ap-card-header">
                <div className="ap-card-icon orange"><GitBranch size={16}/></div>
                <h3>Add New Branch</h3>
              </div>
              <div className="ap-card-body">
                <form onSubmit={handleAddBranch} className="ap-form ap-inline-add-form">
                  <div className="ap-field ap-inline-add-field">
                    <label>Branch Name</label>
                    <input value={branchName} onChange={e => setBranchName(e.target.value)} className="ap-input" placeholder="e.g. Computer Science" required/>
                  </div>
                  <button className="btn-primary ap-btn" type="submit"><Plus size={15}/> Add</button>
                </form>
              </div>
            </div>

            <div className="ap-card" id="sf-all-branches">
              <div className="ap-card-header">
                <div className="ap-card-icon orange"><GitBranch size={16}/></div>
                <h3>All Branches <span style={{ color: "var(--ap-muted)", fontWeight: 400 }}>({branches.length})</span></h3>
              </div>
              <div className="ap-table-wrap">
                {branches.length === 0 ? <div className="ap-empty">No branches yet.</div> : (
                  <table className="ap-table">
                    <thead><tr><th>Branch Name</th><th>Action</th></tr></thead>
                    <tbody>
                      {branches.map(br => (
                        <tr key={br._id}>
                          <td style={{ fontWeight: 600 }}>{br.name}</td>
                          <td><button onClick={() => handleDeleteBranch(br._id)} className="btn ap-btn sm danger"><Trash2 size={13}/> Delete</button></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </div>
          </div>
        )}

        {/* ══════════════ CATEGORIES ══════════════ */}
        {tab === "categories" && (
          <div>
            <div className="ap-grid-2" style={{ marginBottom: "1.5rem" }}>
              {/* Category form */}
              <div className="ap-card" id="sf-add-category">
                <div className="ap-card-header">
                  <div className="ap-card-icon purple"><Tag size={16}/></div>
                  <h3>{editingCat ? "Edit Category" : "Add Category"}</h3>
                </div>
                <div className="ap-card-body">
                  <form onSubmit={handleSaveCategory} className="ap-form">
                    <div className="ap-field"><label>Category Name</label><input placeholder="e.g. Online Courses" value={categoryForm.name} className="ap-input" required onChange={e => setCategoryForm({ ...categoryForm, name: e.target.value })}/></div>
                    <div className="ap-field"><label>Description</label><input placeholder="Optional description" value={categoryForm.description} className="ap-input" onChange={e => setCategoryForm({ ...categoryForm, description: e.target.value })}/></div>
                    <div className="ap-field"><label>Max Points Cap</label><input placeholder="Default: 40" type="number" value={categoryForm.maxPoints} className="ap-input" onChange={e => setCategoryForm({ ...categoryForm, maxPoints: e.target.value })}/></div>
                    <div className="ap-field"><label>Min Duration (optional)</label><input placeholder="e.g. 30 hours" value={categoryForm.minDuration} className="ap-input" onChange={e => setCategoryForm({ ...categoryForm, minDuration: e.target.value })}/></div>
                    <div style={{ display: "flex", gap: "0.5rem" }}>
                      <button className="btn-primary ap-btn" type="submit">{editingCat ? "Save Changes" : "Create Category"}</button>
                      {editingCat && <button type="button" className="btn ap-btn" onClick={() => { setEditingCat(null); setCategoryForm({ name: "", description: "", maxPoints: "", minDuration: "" }); }}>Cancel</button>}
                    </div>
                  </form>
                </div>
              </div>

              {/* Subcategory hint */}
              <div className="ap-card" id="sf-add-subcategory">
                <div className="ap-card-header">
                  <div className="ap-card-icon purple"><Plus size={16}/></div>
                  <h3>Add Subcategory</h3>
                </div>
                <div className="ap-card-body">
                  <p style={{ fontSize: "0.85rem", color: "var(--ap-muted)" }}>
                    To add a subcategory, click <strong>"+ Sub"</strong> on the category you want it added to, below.
                    A small form will open right there for the name and points.
                  </p>
                </div>
              </div>
            </div>

            {/* Category list */}
            <p className="ap-section-title" id="sf-category-list"><Tag size={14}/> All Categories ({categories.length})</p>
            <div className="ap-cat-list">
              {categories.length === 0 ? <div className="ap-empty">No categories yet.</div> : categories.map(cat => (
                <div key={cat._id} className="ap-cat-card">
                  <div className="ap-cat-card-header">
                    <div>
                      <div className="ap-cat-name">{cat.name}</div>
                      <div className="ap-cat-meta">
                        {cat.description && <span>{cat.description} · </span>}
                        Max {cat.maxPoints || 40} pts · {cat.subcategories?.length || 0} subcategories
                      </div>
                    </div>
                    <div className="ap-cat-actions">
                      <button className="btn ap-btn sm" onClick={() => { setEditingCat(cat); setCategoryForm({ name: cat.name, description: cat.description || "", maxPoints: cat.maxPoints || "", minDuration: cat.minDuration || "" }); window.scrollTo({ top: 0, behavior: "smooth" }); }}>
                        <Edit2 size={13}/> Edit
                      </button>
                      <button className="btn ap-btn sm" onClick={() => handleOpenAddSub(cat._id)}>
                        <Plus size={13}/> Sub
                      </button>
                      <button className="btn ap-btn sm danger" onClick={() => handleDeleteCategory(cat._id)}>
                        <Trash2 size={13}/> Delete
                      </button>
                    </div>
                  </div>

                  {addingSubCatId === cat._id && (
                    <div className="ap-add-level-form" style={{ margin: "0 1.25rem 0.75rem" }}>
                      <strong style={{ fontSize: "0.82rem" }}>Add Subcategory to "{cat.name}"</strong>
                      <div className="ap-sub-edit-row" style={{ marginTop: "0.5rem" }}>
                        <input
                          className="ap-input ap-sub-edit-input"
                          placeholder="e.g. NPTEL Course"
                          value={newSub.name}
                          onChange={e => setNewSub({ ...newSub, name: e.target.value })}
                          autoFocus
                        />
                        <input
                          className="ap-input ap-sub-edit-input"
                          type="number"
                          placeholder="Points e.g. 10"
                          value={newSub.points}
                          onChange={e => setNewSub({ ...newSub, points: e.target.value })}
                        />
                        <button className="btn-primary ap-btn sm" onClick={() => handleAddSub(cat._id)}><Plus size={12}/> Add</button>
                        <button className="btn ap-btn sm" onClick={() => { setAddingSubCatId(null); setNewSub({ name: "", points: "" }); }}>Cancel</button>
                      </div>
                    </div>
                  )}

                  {cat.subcategories?.length > 0 && (
                    <div className="ap-sub-list">
                      {cat.subcategories.map(s => (
                        <div key={s._id} className="ap-sub-item">
                          {editingSub?.catId === cat._id && editingSub?.subId === s._id ? (
                            <div className="ap-sub-edit-row">
                              <input className="ap-input ap-sub-edit-input" value={editSubForm.name} onChange={e => setEditSubForm({ ...editSubForm, name: e.target.value })} placeholder="Name"/>
                              <input className="ap-input ap-sub-edit-input" type="number" value={editSubForm.points} onChange={e => setEditSubForm({ ...editSubForm, points: e.target.value })} placeholder="Points (blank=level-based)"/>
                              <button className="btn ap-btn sm" onClick={handleEditSubSave}><Edit2 size={12}/> Save</button>
                              <button className="btn ap-btn sm" onClick={() => setEditingSub(null)}>Cancel</button>
                            </div>
                          ) : (
                            <div>
                              <span className="ap-sub-name">{s.name}</span>
                              <span className="ap-sub-pts">{s.fixedPoints != null ? `${s.fixedPoints} pts` : "level-based"}</span>
                              {s.maxPoints && <span className="ap-sub-pts" style={{ background: "#fff7ed", color: "#ea580c" }}>cap {s.maxPoints}</span>}
                              {s.levels?.length > 0 && <span className="ap-sub-pts" style={{ background: "#f0fdf4", color: "#16a34a" }}>{s.levels.length} level{s.levels.length > 1 ? "s" : ""}</span>}
                            </div>
                          )}
                          <div style={{ display: "flex", gap: "0.3rem", flexShrink: 0 }}>
                            {!(editingSub?.catId === cat._id && editingSub?.subId === s._id) && (
                              <>
                                <button className="btn ap-btn sm" onClick={() => handleEditSubOpen(cat, s)} title="Edit subcategory"><Edit2 size={12}/></button>
                                <button className="btn ap-btn sm" style={{ background: "#f0fdf4", color: "#16a34a", border: "1px solid #bbf7d0" }}
                                  onClick={() => { setManagingLevelsCat(cat._id); setManagingLevelsSub(s._id); }}
                                  title="Manage levels"
                                >Levels</button>
                              </>
                            )}
                            <button className="btn ap-btn sm danger" onClick={() => handleDeleteSub(cat._id, s._id)}><Trash2 size={12}/></button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Levels management panel */}
                  {managingLevelsCat === cat._id && (
                    (() => {
                      const subForLevels = cat.subcategories.find(s => s._id === managingLevelsSub);
                      return (
                        <div className="ap-levels-panel">
                          <div className="ap-levels-header">
                            <span>Levels for: <strong>{subForLevels?.name || "Subcategory"}</strong></span>
                            <button className="btn ap-btn sm" onClick={() => { setManagingLevelsCat(null); setManagingLevelsSub(null); }}>Close ✕</button>
                          </div>

                          {subForLevels?.levels?.length > 0 ? (
                            <div className="ap-levels-list">
                              {subForLevels.levels.map(lvl => (
                                editingLevelName === lvl.name ? (
                                  <div key={lvl.name} className="ap-add-level-form" style={{ marginBottom: "0.5rem" }}>
                                    <strong style={{ fontSize: "0.82rem" }}>Edit Level</strong>
                                    <input
                                      className="ap-input"
                                      placeholder="Level name"
                                      value={editLevelForm.name}
                                      onChange={e => setEditLevelForm({ ...editLevelForm, name: e.target.value })}
                                    />
                                    <div className="ap-prizes-grid">
                                      {editLevelForm.prizes.map((p, i) => (
                                        <div key={p.type} className="ap-prize-input">
                                          <label>{p.type}</label>
                                          <input
                                            className="ap-input"
                                            type="number"
                                            placeholder="pts"
                                            value={p.points}
                                            onChange={e => {
                                              const updated = [...editLevelForm.prizes];
                                              updated[i] = { ...updated[i], points: e.target.value };
                                              setEditLevelForm({ ...editLevelForm, prizes: updated });
                                            }}
                                          />
                                        </div>
                                      ))}
                                    </div>
                                    <div style={{ display: "flex", gap: "0.4rem", marginTop: "0.5rem" }}>
                                      <button className="btn-primary ap-btn sm" onClick={() => handleEditLevelSave(cat._id, managingLevelsSub)}><Edit2 size={12}/> Save</button>
                                      <button className="btn ap-btn sm" onClick={() => setEditingLevelName(null)}>Cancel</button>
                                    </div>
                                  </div>
                                ) : (
                                  <div key={lvl.name} className="ap-level-row">
                                    <span className="ap-level-name">{lvl.name}</span>
                                    <div className="ap-level-prizes">
                                      {lvl.prizes.map(p => (
                                        <span key={p.type} className="ap-prize-badge">{p.type}: {p.points}pts</span>
                                      ))}
                                    </div>
                                    <button className="btn ap-btn sm" onClick={() => handleEditLevelOpen(lvl)} title="Edit level"><Edit2 size={11}/></button>
                                    <button className="btn ap-btn sm danger" onClick={() => handleDeleteLevel(cat._id, managingLevelsSub, lvl.name)}><Trash2 size={11}/></button>
                                  </div>
                                )
                              ))}
                            </div>
                          ) : <p className="ap-levels-empty">No levels yet.</p>}

                          <div className="ap-add-level-form">
                            <strong style={{ fontSize: "0.82rem" }}>Add Level</strong>
                            <input className="ap-input" placeholder="Level name (e.g. College Level)" value={newLevel.name} onChange={e => setNewLevel({ ...newLevel, name: e.target.value })}/>
                            <div className="ap-prizes-grid">
                              {newLevel.prizes.map((p, i) => (
                                <div key={p.type} className="ap-prize-input">
                                  <label>{p.type}</label>
                                  <input className="ap-input" type="number" placeholder="pts" value={p.points}
                                    onChange={e => {
                                      const updated = [...newLevel.prizes];
                                      updated[i] = { ...updated[i], points: e.target.value };
                                      setNewLevel({ ...newLevel, prizes: updated });
                                    }}/>
                                </div>
                              ))}
                            </div>
                            <button className="btn-primary ap-btn" style={{ marginTop: "0.5rem" }} onClick={handleAddLevel}><Plus size={13}/> Add Level</button>
                          </div>
                        </div>
                      );
                    })()
                  )}
                </div>
              ))}
            </div>
          </div>
        )}

        {/* ══════════════ ADMINS ══════════════ */}
        {tab === "admins" && (
          <div>
            <div className="ap-card" id="sf-add-admin" style={{ maxWidth: 480, marginBottom: "1.5rem" }}>
              <div className="ap-card-header">
                <div className="ap-card-icon purple"><Shield size={16}/></div>
                <h3>Add Admin</h3>
              </div>
              <div className="ap-card-body">
                <p style={{ fontSize: "0.85rem", color: "var(--ap-muted)", marginBottom: "1rem" }}>
                  Admins have full access to this panel — only add people you trust with that.
                </p>
                <form onSubmit={handleAdminCreate} className="ap-form">
                  <div className="ap-field"><label>Email</label><input type="email" placeholder="admin@college.edu" value={adminForm.email} className="ap-input" required onChange={e => setAdminForm({ ...adminForm, email: e.target.value })}/></div>
                  <div className="ap-field"><label>Password</label><input type="password" placeholder="At least 8 characters" value={adminForm.password} className="ap-input" required minLength={8} onChange={e => setAdminForm({ ...adminForm, password: e.target.value })}/></div>
                  <button className="btn-primary ap-btn" type="submit"><Shield size={15}/> Create Admin</button>
                </form>
              </div>
            </div>

            <div className="ap-card" id="sf-all-admins">
              <div className="ap-card-header">
                <div className="ap-card-icon purple"><Shield size={16}/></div>
                <h3>All Admins <span style={{ color: "var(--ap-muted)", fontWeight: 400 }}>({admins.length})</span></h3>
              </div>
              <div className="ap-table-wrap">
                {admins.length === 0 ? <div className="ap-empty">No admins found.</div> : (
                  <table className="ap-table">
                    <thead><tr><th>Photo</th><th>Email</th><th>Actions</th></tr></thead>
                    <tbody>
                      {admins.map(a => (
                        <tr key={a._id}>
                          <td><AvatarThumb src={a.profilePhoto} name={a.email} onClick={() => setViewerPhoto({ src: a.profilePhoto, name: a.email })}/></td>
                          <td style={{ fontWeight: 600 }}>
                            {a.email}{a._id === currentAdminId && <span className="ap-badge assigned" style={{ marginLeft: "0.5rem" }}>You</span>}
                          </td>
                          <td>
                            <div className="ap-table-actions">
                              <button
                                onClick={() => handleDeleteAdmin(a._id, a.email)}
                                className="btn ap-btn sm danger"
                                disabled={admins.length <= 1}
                                title={admins.length <= 1 ? "Can't delete the last remaining admin" : "Delete admin"}
                              >
                                <Trash2 size={13}/> Delete
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </div>
          </div>
        )}

        {/* ══════════════ ACTIVITY LOG ══════════════ */}
        {tab === "logs" && (
          <div>
            <div className="ap-card" id="sf-activity-log" style={{ marginBottom: "1.5rem" }}>
              <div className="ap-card-header">
                <div className="ap-card-icon blue"><History size={16}/></div>
                <h3>Activity Log <span style={{ color: "var(--ap-muted)", fontWeight: 400 }}>({logTotal})</span></h3>
              </div>
              <div className="ap-card-body">
                <p style={{ fontSize: "0.85rem", color: "var(--ap-muted)", marginBottom: "1rem" }}>
                  Every login and change made by students, tutors, and admins — who did it and when. This log is
                  read-only: nothing here can be edited or deleted from within the app.
                </p>

                <form onSubmit={applyLogFilters} className="ap-log-filters">
                  <div className="ap-field">
                    <label>Who</label>
                    <select
                      className="ap-select"
                      value={logFilters.actorType}
                      onChange={e => {
                        const actorType = e.target.value;
                        // Drop the chosen action if it's not something this
                        // actor type can actually do (e.g. switching to
                        // "Students" while "Admin Login" was selected).
                        const stillValid = !logFilters.action || !actorType ||
                          (ACTIONS_BY_ACTOR[actorType] || []).includes(logFilters.action);
                        setLogFilters({ ...logFilters, actorType, action: stillValid ? logFilters.action : "" });
                      }}
                    >
                      <option value="">Everyone</option>
                      <option value="admin">Admins</option>
                      <option value="tutor">Tutors</option>
                      <option value="student">Students</option>
                      <option value="system">System</option>
                    </select>
                  </div>

                  <div className="ap-field">
                    <label>Action</label>
                    <select
                      className="ap-select"
                      value={logFilters.action}
                      onChange={e => setLogFilters({ ...logFilters, action: e.target.value })}
                    >
                      <option value="">All actions</option>
                      {logActions
                        .filter(a => !logFilters.actorType || (ACTIONS_BY_ACTOR[logFilters.actorType] || []).includes(a))
                        .map(a => (
                          <option key={a} value={a}>{a.replace(/_/g, " ")}</option>
                        ))}
                    </select>
                  </div>

                  <div className="ap-field">
                    <label>From</label>
                    <input type="date" className="ap-input" value={logFilters.from}
                      onChange={e => setLogFilters({ ...logFilters, from: e.target.value })}/>
                  </div>

                  <div className="ap-field">
                    <label>To</label>
                    <input type="date" className="ap-input" value={logFilters.to}
                      onChange={e => setLogFilters({ ...logFilters, to: e.target.value })}/>
                  </div>

                  <div className="ap-field" style={{ flex: "1 1 220px" }}>
                    <label>Search</label>
                    <input type="text" className="ap-input" placeholder="Name, email, description…"
                      value={logFilters.search}
                      onChange={e => setLogFilters({ ...logFilters, search: e.target.value })}/>
                  </div>

                  <div className="ap-log-filter-actions">
                    <button type="submit" className="btn-primary ap-btn sm"><Filter size={13}/> Apply</button>
                    <button type="button" className="ap-btn sm" onClick={clearLogFilters}>Clear</button>
                    <button type="button" className="ap-btn sm" onClick={exportLogsCsv}><Download size={13}/> Export CSV</button>
                  </div>
                </form>
              </div>
            </div>

            <div className="ap-card">
              <div className="ap-table-wrap">
                {logsLoading ? (
                  <div className="ap-empty">Loading…</div>
                ) : !logsEverLoaded ? (
                  <div className="ap-empty">Set any filters you want above, then tap <strong>Apply</strong> to load the activity log.</div>
                ) : logs.length === 0 ? (
                  <div className="ap-empty">No matching activity found.</div>
                ) : (
                  <table className="ap-table">
                    <thead>
                      <tr>
                        <th>Time</th>
                        <th>Who</th>
                        <th>Action</th>
                        <th>Details</th>
                        <th>Target</th>
                      </tr>
                    </thead>
                    <tbody>
                      {logs.map(l => (
                        <tr key={l._id}>
                          <td style={{ whiteSpace: "nowrap", fontSize: "0.8rem", color: "var(--ap-muted)" }}>
                            {new Date(l.createdAt).toLocaleString()}
                          </td>
                          <td>
                            <span className={`ap-badge ${actorBadgeClass(l.actorType)}`}>{l.actorType}</span>
                            <div style={{ fontSize: "0.8rem", marginTop: "0.25rem" }}>
                              {l.actorName || l.actorEmail || "—"}
                            </div>
                          </td>
                          <td style={{ fontSize: "0.8rem" }}>{l.action.replace(/_/g, " ")}</td>
                          <td style={{ maxWidth: 360 }}>{l.description}</td>
                          <td style={{ fontSize: "0.8rem", color: "var(--ap-muted)" }}>
                            {l.targetName ? `${l.targetType || ""}: ${l.targetName}` : "—"}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>

              {logPages > 1 && (
                <div className="ap-log-pagination">
                  <button
                    className="ap-btn sm"
                    disabled={logPage <= 1}
                    onClick={() => fetchLogs({ page: logPage - 1 })}
                  >
                    <ChevronLeft size={14}/> Prev
                  </button>
                  <span>Page {logPage} of {logPages}</span>
                  <button
                    className="ap-btn sm"
                    disabled={logPage >= logPages}
                    onClick={() => fetchLogs({ page: logPage + 1 })}
                  >
                    Next <ChevronRight size={14}/>
                  </button>
                </div>
              )}
            </div>
          </div>
        )}

        {/* ══════════════ TICKETS ══════════════ */}
        {tab === "tickets" && (
          <AdminTickets
            flash={flash}
            focusTicketId={focusTicketId}
            onFocusHandled={() => setFocusTicketId(null)}
            onSeenChange={refreshTicketNotifications}
          />
        )}

        {/* ══════════════ APPEARANCE ══════════════ */}
        {tab === "appearance" && (
          <AppearanceSettings onBack={goToDashboard} hideHeader />
        )}

      </div>

      {/* Blocking progress overlay for slow actions (delete, re-sync, …) */}
      {busyTask && (
        <div className="ap-busy-overlay" role="status" aria-live="polite" aria-busy="true">
          <div className="ap-busy-card">
            <Loader2 size={32} className="icon-spin ap-progress-icon" />
            <strong>{busyTask.title}</strong>
            <span className="ap-progress-stage">
              {(busyTask.stages.find(st => busyElapsed < st.until) || busyTask.stages[busyTask.stages.length - 1]).text}
            </span>
            <div className="ap-progress-bar"><span /></div>
            <span className="ap-progress-note">Please keep this screen open · {busyElapsed}s</span>
          </div>
        </div>
      )}

      {/* Crop tool shown before confirming a newly picked admin photo */}
      <PhotoCropModal
        file={pendingAdminPhoto}
        uploading={photoUploading}
        error={photoError}
        onCancel={() => setPendingAdminPhoto(null)}
        onConfirm={confirmAdminPhotoUpload}
      />

      {/* Tap-to-enlarge viewer, shared by the top bar avatar and every
          photo thumbnail in the students/tutors/admins tables */}
      {viewerPhoto && (
        <div className="ap-avatar-lightbox" onClick={() => setViewerPhoto(null)} role="dialog" aria-modal="true">
          <button className="ap-avatar-lightbox-close" onClick={() => setViewerPhoto(null)} aria-label="Close" type="button">
            <X size={22}/>
          </button>
          <div
            className={`ap-avatar-lightbox-content${viewerPhoto.src ? ' ap-avatar-lightbox-content-photo' : ''}`}
            onClick={e => e.stopPropagation()}
          >
            {viewerPhoto.src ? (
              <img src={viewerPhoto.src} alt={viewerPhoto.name || "Profile"} className="no-img-callout" {...noImgCallout}/>
            ) : (
              <span className="ap-avatar-fallback-lg">{getInitials(viewerPhoto.name)}</span>
            )}
          </div>
          {viewerPhoto.name && <p className="ap-avatar-lightbox-label">{viewerPhoto.name}</p>}
        </div>
      )}
    </div>
  );
}
