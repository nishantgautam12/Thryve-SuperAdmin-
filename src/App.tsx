import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { BrowserRouter, Link, Navigate, Route, Routes, useLocation, useNavigate, useParams } from "react-router-dom";
import { NotificationBell } from "./NotificationBell";
import "./App.css";

const API_BASE = (import.meta.env.VITE_API_BASE_URL as string | undefined)?.replace(/\/+$/, "") ?? "http://localhost:3000/api/v1";

type JsonRecord = Record<string, unknown>;

let refreshPromise: Promise<string> | null = null;

async function refreshAccessToken(): Promise<string> {
  if (!refreshPromise) {
    const storedRefresh = localStorage.getItem("thryve_super_admin_refresh");
    refreshPromise = fetch(`${API_BASE}/auth/refresh`, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(storedRefresh ? { refreshToken: storedRefresh } : {}),
    })
      .then(async (res) => {
        if (!res.ok) throw new Error("Session expired");
        const body = (await res.json()) as { data?: { accessToken?: string; refreshToken?: string } };
        const nextToken = body.data?.accessToken;
        if (!nextToken) throw new Error("Session expired");
        localStorage.setItem("thryve_super_admin_access", nextToken);
        if (body.data?.refreshToken) {
          localStorage.setItem("thryve_super_admin_refresh", body.data.refreshToken);
        }
        return nextToken;
      })
      .catch((err) => {
        localStorage.removeItem("thryve_super_admin_access");
        localStorage.removeItem("thryve_super_admin_refresh");
        throw err;
      })
      .finally(() => {
        refreshPromise = null;
      });
  }
  return refreshPromise;
}

async function api(path: string, options: RequestInit = {}, retried = false): Promise<JsonRecord> {
  const token = localStorage.getItem("thryve_super_admin_access");
  const response = await fetch(`${API_BASE}${path}`, {
    ...options,
    credentials: "include",
    cache: options.cache ?? "no-store",
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(options.headers ?? {}),
    },
  });
  if (response.status === 401 && !retried && !/\/auth\/(login|refresh)$/.test(path)) {
    await refreshAccessToken();
    return api(path, options, true);
  }
  const body = await response.json().catch(() => ({ success: false, error: { message: "Invalid server response" } })) as JsonRecord;
  if (!response.ok) {
    const error = body.error as JsonRecord | undefined;
    const details = Array.isArray(error?.details)
      ? error.details.map((detail) => {
        const issue = detail as JsonRecord;
        const path = Array.isArray(issue.path) ? issue.path.join(".") : "";
        return `${path ? `${path}: ` : ""}${String(issue.message ?? "Invalid value")}`;
      }).join("; ")
      : "";
    throw new Error(`${String(error?.message ?? "Request failed")}${details ? `: ${details}` : ""}`);
  }
  return body.data as JsonRecord;
}

async function uploadImage(
  salonId: string,
  resourceType: "salon-logo" | "salon-cover" | "salon-gallery" | "service" | "barber-avatar",
  file: File,
  onProgress?: (progress: number) => void,
) {
  if (!["image/jpeg", "image/png", "image/webp", "image/avif"].includes(file.type)) throw new Error("Only JPEG, PNG, WebP, or AVIF images are allowed.");
  if (file.size > 5 * 1024 * 1024) throw new Error("Image must be 5 MB or smaller.");
  onProgress?.(0);
  const signature = await api(`/admin/salons/${salonId}/media/upload-signature`, {
    method: "POST",
    body: JSON.stringify({ resourceType, contentType: file.type, fileSizeBytes: file.size }),
  });
  const form = new FormData();
  form.append("file", file);
  form.append("api_key", String(signature.apiKey));
  form.append("timestamp", String(signature.timestamp));
  form.append("signature", String(signature.signature));
  form.append("folder", String(signature.folder));
  form.append("allowed_formats", (signature.allowedFormats as string[]).join(","));
  return await new Promise<{ url: string; publicId: string }>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", String(signature.uploadUrl));
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress?.(Math.round((event.loaded / event.total) * 100));
    };
    xhr.onload = () => {
      try {
        const uploaded = JSON.parse(xhr.responseText) as JsonRecord;
        if (xhr.status >= 200 && xhr.status < 300) {
          if (
            typeof uploaded.secure_url !== "string" ||
            !uploaded.secure_url.startsWith("https://") ||
            typeof uploaded.public_id !== "string" ||
            !uploaded.public_id
          ) {
            reject(new Error("Cloudinary returned an incomplete upload response."));
            return;
          }
          resolve({ url: uploaded.secure_url, publicId: uploaded.public_id });
        } else {
          const error = uploaded.error as JsonRecord | undefined;
          reject(new Error(String(error?.message ?? "Image upload failed")));
        }
      } catch { reject(new Error("Image upload failed")); }
    };
    xhr.onerror = () => reject(new Error("Unable to connect to the image uploader"));
    xhr.send(form);
  });
}

function LoginPage() {
  const navigate = useNavigate();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError("");
    setLoading(true);
    try {
      const data = await api("/auth/login", { method: "POST", body: JSON.stringify({ email, password }) });
      localStorage.setItem("thryve_super_admin_access", String(data.accessToken));
      if (typeof data.refreshToken === "string") {
        localStorage.setItem("thryve_super_admin_refresh", data.refreshToken);
      }
      navigate("/");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Login failed");
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="login-page">
      <section className="login-brand">
        <div className="brand-mark"><img src="/thryve-logo.png" alt="Thryve" /></div>
        <div>
          <strong>Thryve</strong>
          <span>Super Admin</span>
        </div>
      </section>
      <form className="login-card" onSubmit={submit}>
        <p className="eyebrow">SECURE PORTAL</p>
        <h1>Welcome back</h1>
        <p className="muted">Sign in to manage the Thryve salon network.</p>
        {error && <div className="alert error">{error}</div>}
        <label>Email address<input type="email" value={email} onChange={(event) => setEmail(event.target.value)} required autoComplete="username" /></label>
        <label>Password<input type="password" value={password} onChange={(event) => setPassword(event.target.value)} required autoComplete="current-password" /></label>
        <button className="primary" type="submit" disabled={loading}>{loading ? "Signing in..." : "Sign in"}</button>
      </form>
    </main>
  );
}

function RequireAuth({ children }: { children: React.ReactNode }) {
  return localStorage.getItem("thryve_super_admin_access") ? children : <Navigate to="/login" replace />;
}

function Shell({ children }: { children: React.ReactNode }) {
  const navigate = useNavigate();
  const location = useLocation();
  const isDirectory = location.pathname === "/" || (location.pathname.startsWith("/salons/") && location.pathname !== "/salons/new");
  const isCreate = location.pathname === "/salons/new";

  async function logout() {
    try { await api("/auth/logout", { method: "POST" }); } catch { /* local logout remains safe */ }
    localStorage.removeItem("thryve_super_admin_access");
    localStorage.removeItem("thryve_super_admin_refresh");
    navigate("/login");
  }
  return (
    <div className="app-shell">
      <aside className="sidebar">
        <Link className="brand" to="/"><div className="brand-mark"><img src="/thryve-logo.png" alt="Thryve" /></div><div><strong>Thryve</strong><span>Super Admin</span></div></Link>
        <nav>
          <Link className={`nav-item ${isDirectory ? "active" : ""}`} to="/">Salon directory</Link>
          <Link className={`nav-item ${isCreate ? "active" : ""}`} to="/salons/new">Create salon</Link>
        </nav>
        <button className="logout" type="button" onClick={logout}>Sign out</button>
      </aside>
      <div className="content-column">
        <header className="topbar">
          <div className="topbar-status"><span className="topbar-dot" />Platform Console</div>
          <NotificationBell apiFetch={(path, opts) => api(path, opts)} />
        </header>
        <main className="content">{children}</main>
      </div>
    </div>
  );
}

type SalonDirectoryRecord = JsonRecord & {
  id: string;
  name: string;
  status: string;
  ownerName?: string | null;
  logoUrl?: string | null;
  staffCount?: number;
  serviceCount?: number;
  onboarding?: JsonRecord;
};

function SalonDirectory() {
  const [salons, setSalons] = useState<SalonDirectoryRecord[]>([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [page, setPage] = useState(1);
  const pageSize = 10;

  useEffect(() => {
    let active = true;
    api("/admin/salons")
      .then((value) => {
        if (active) setSalons((value.salons as SalonDirectoryRecord[] | undefined) ?? []);
      })
      .catch((caught) => {
        if (active) setError(caught instanceof Error ? caught.message : "Unable to load salons.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, []);

  const query = search.trim().toLowerCase();
  const filteredSalons = salons.filter((salon) => {
    const matchesText = !query ||
      salon.name.toLowerCase().includes(query) ||
      String(salon.ownerName ?? "").toLowerCase().includes(query);
    return matchesText && (statusFilter === "ALL" || salon.status === statusFilter);
  });
  const pageCount = Math.max(1, Math.ceil(filteredSalons.length / pageSize));
  const visibleSalons = filteredSalons.slice((page - 1) * pageSize, page * pageSize);

  const activeCount = salons.filter((s) => s.status === "ACTIVE").length;
  const suspendedCount = salons.filter((s) => s.status === "SUSPENDED").length;
  const totalStaff = salons.reduce((sum, s) => sum + Number(s.staffCount ?? 0), 0);
  const completedOnboarding = salons.filter(
    (s) => Number(s.onboarding?.completedSteps ?? 0) >= Number(s.onboarding?.totalSteps ?? 4),
  ).length;

  return (
    <Shell>
      <header className="page-header"><div><p className="eyebrow">SALON NETWORK</p><h1>Salon Directory</h1></div><Link className="primary" to="/salons/new">+ Create New Salon</Link></header>
      {error && <div className="alert error" role="alert">{error}</div>}
      <section className="stats" aria-label="Platform overview">
        <article className="stat-card"><span>Total salons</span><strong>{loading ? "—" : salons.length}</strong></article>
        <article className="stat-card"><span>Active salons</span><strong className="stat-green">{loading ? "—" : activeCount}</strong></article>
        <article className="stat-card"><span>Suspended</span><strong className={suspendedCount > 0 ? "stat-rose" : ""}>{loading ? "—" : suspendedCount}</strong></article>
        <article className="stat-card"><span>Total staff · Ready</span><strong>{loading ? "—" : `${totalStaff} · ${completedOnboarding}/${salons.length}`}</strong></article>
      </section>
      <section className="panel">
        <div className="directory-toolbar">
          <label className="directory-search">
            <span className="sr-only">Search salons or owners</span>
            <input
              type="search"
              placeholder="Search salon or owner"
              value={search}
              onChange={(event) => { setSearch(event.target.value); setPage(1); }}
            />
          </label>
          <label className="directory-status">
            <span className="sr-only">Filter by salon status</span>
            <select value={statusFilter} onChange={(event) => { setStatusFilter(event.target.value); setPage(1); }}>
              <option value="ALL">All statuses</option>
              <option value="ACTIVE">Active</option>
              <option value="SUSPENDED">Suspended</option>
            </select>
          </label>
        </div>
        <div className="table-wrap">
          <table>
            <thead><tr><th>Salon</th><th>Owner &amp; contact</th><th>Location</th><th>Staff / services</th><th>Setup</th><th>Status</th><th></th></tr></thead>
            <tbody>
              {visibleSalons.map((salon) => (
                <tr key={salon.id}>
                  <td>
                    <div className="directory-salon">
                      {salon.logoUrl
                        ? <img className="salon-logo-thumb" src={salon.logoUrl} alt="" />
                        : <span className="salon-logo-thumb salon-logo-fallback">{salon.name.slice(0, 1).toUpperCase()}</span>}
                      <strong>{salon.name}</strong>
                    </div>
                  </td>
                  <td>
                    <strong>{String(salon.ownerName ?? "Owner unavailable")}</strong>
                    <span className="cell-secondary">{String(salon.adminEmail ?? "Owner email unavailable")}</span>
                    <span className="cell-secondary">{String(salon.contactEmail ?? salon.phone ?? salon.adminPhone ?? "Salon contact unavailable")}</span>
                  </td>
                  <td>{formatAddress(salon.address)}</td>
                  <td>{Number(salon.staffCount ?? 0)} staff · {Number(salon.serviceCount ?? 0)} services</td>
                  <td>
                    {Number(salon.onboarding?.completedSteps ?? 0)}/{Number(salon.onboarding?.totalSteps ?? 4)} complete
                  </td>
                  <td><span className={`status ${String(salon.status).toLowerCase()}`}>{String(salon.status)}</span></td>
                  <td><Link className="text-link" to={`/salons/${salon.id}`}>Open salon</Link></td>
                </tr>
              ))}
              {!loading && !error && visibleSalons.length === 0 && (
                <tr><td colSpan={7} className="empty">{salons.length ? "No salons match your search." : "No salons onboarded yet."}</td></tr>
              )}
              {loading && <tr><td colSpan={7} className="empty">Loading salons…</td></tr>}
            </tbody>
          </table>
        </div>
        {pageCount > 1 && (
          <div className="directory-pagination">
            <span>{filteredSalons.length} salons · Page {page} of {pageCount}</span>
            <div>
              <button className="secondary" type="button" disabled={page === 1} onClick={() => setPage((current) => current - 1)}>Previous</button>
              <button className="secondary" type="button" disabled={page === pageCount} onClick={() => setPage((current) => current + 1)}>Next</button>
            </div>
          </div>
        )}
      </section>
    </Shell>
  );
}

function MetricCard({ label, value }: { label: string; value: unknown }) {
  return <article className="analytics-metric"><span>{label}</span><strong>{String(value ?? 0)}</strong></article>;
}

function formatInr(value: unknown) {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 0,
  }).format(Number(value ?? 0));
}

function formatAddress(address: unknown) {
  if (!address || typeof address !== "object") return "-";
  const value = address as JsonRecord;
  return [value.line1, value.city, value.state, value.postalCode].filter(Boolean).join(", ") || "-";
}

type ServiceDraft = { name: string; description: string; price: string; estimatedDuration: string; active: boolean; imageFile?: File | null };

function ImageUploader({
  label,
  value,
  onFile,
  onClear,
  disabled,
  aspect = "wide",
}: {
  label: string;
  value: string;
  onFile: (file: File, onProgress?: (progress: number) => void) => void | Promise<void>;
  onClear?: () => void;
  disabled?: boolean;
  aspect?: "square" | "wide";
}) {
  const [previewSelection, setPreviewSelection] = useState<{ value: string; url: string } | null>(null);
  const [fileError, setFileError] = useState("");
  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState(0);
  const previewUrl = useRef<string | null>(null);
  const preview = previewSelection?.value === value ? previewSelection.url : value;
  useEffect(() => {
    if (previewUrl.current && previewSelection?.value !== value) {
      URL.revokeObjectURL(previewUrl.current);
      previewUrl.current = null;
    }
  }, [previewSelection, value]);
  useEffect(() => () => {
    if (previewUrl.current) URL.revokeObjectURL(previewUrl.current);
  }, []);

  async function selectFile(file: File) {
    setFileError("");
    if (!["image/jpeg", "image/png", "image/webp", "image/avif"].includes(file.type)) {
      setFileError("Only JPEG, PNG, WebP, or AVIF images are allowed.");
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setFileError("Image must be 5 MB or smaller.");
      return;
    }
    if (previewUrl.current) URL.revokeObjectURL(previewUrl.current);
    previewUrl.current = URL.createObjectURL(file);
    setPreviewSelection({ value, url: previewUrl.current });
    setProgress(0);
    setUploading(true);
    try {
      await onFile(file, setProgress);
    } catch (caught) {
      setFileError(caught instanceof Error ? caught.message : "Image upload failed.");
      if (previewUrl.current) URL.revokeObjectURL(previewUrl.current);
      previewUrl.current = null;
      setPreviewSelection(null);
    } finally {
      setUploading(false);
    }
  }

  return (
    <div className="image-uploader">
      <span className="image-uploader-label">{label}</span>
      <div className={`image-uploader-drop ${aspect === "square" ? "is-square" : ""}`}>
        <label className="image-uploader-trigger" aria-disabled={disabled || uploading}>
          {preview ? <img src={preview} alt="" /> : <span><strong>Drop image or browse</strong><small>JPEG, PNG, WebP or AVIF · 5 MB max</small></span>}
          <input
            type="file"
            accept="image/jpeg,image/png,image/webp,image/avif"
            disabled={disabled || uploading}
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (file) void selectFile(file);
            }}
          />
        </label>
        {preview && onClear && !disabled && !uploading && (
          <button
            type="button"
            className="image-uploader-clear"
            onClick={() => {
              if (previewUrl.current) URL.revokeObjectURL(previewUrl.current);
              previewUrl.current = null;
              setPreviewSelection({ value, url: "" });
              onClear();
            }}
          >
            Remove
          </button>
        )}
        {uploading && <div className="image-upload-progress"><span style={{ width: `${progress}%` }} /></div>}
      </div>
      {uploading && <span className="cell-secondary">Uploading… {progress}%</span>}
      {fileError && <span className="upload-error" role="alert">{fileError}</span>}
    </div>
  );
}

function CreateSalon() {
  const navigate = useNavigate();
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [salon, setSalon] = useState({ name: "", description: "", phone: "", contactEmail: "", line1: "", city: "", state: "", postalCode: "", logoUrl: "", coverImageUrl: "", timezone: "Asia/Kolkata" });
  const [logoFile, setLogoFile] = useState<File | null>(null);
  const [coverFile, setCoverFile] = useState<File | null>(null);
  const [galleryFiles, setGalleryFiles] = useState<File[]>([]);
  const [barber, setBarber] = useState({
    name: "",
    phone: "",
    email: "",
    password: "",
    profileImageUrl: "",
    availability: "AVAILABLE" as "AVAILABLE" | "OFFLINE",
  });
  const [barberFile, setBarberFile] = useState<File | null>(null);
  const [services, setServices] = useState<ServiceDraft[]>([{ name: "", description: "", price: "", estimatedDuration: "30", active: true, imageFile: null }]);
  const [admin, setAdmin] = useState({ name: "", email: "", password: "", confirmPassword: "" });

  function updateService(index: number, field: keyof ServiceDraft, value: string | boolean | File | null) {
    setServices((current) => current.map((service, itemIndex) => itemIndex === index ? { ...service, [field]: value } : service));
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError("");
    if (!barber.email.trim()) { setError("Initial barber email is required."); return; }
    if (barber.password.length < 8) { setError("Initial barber password must be at least 8 characters."); return; }
    if (barber.email.trim().toLowerCase() === admin.email.trim().toLowerCase()) { setError("Salon owner and initial barber must use different emails."); return; }
    if (admin.password !== admin.confirmPassword) { setError("Passwords must match"); return; }
    if (admin.password.length < 8) { setError("Salon admin password must be at least 8 characters."); return; }
    setSaving(true);
    try {
      const data = await api("/admin/salons", {
        method: "POST",
        body: JSON.stringify({
          name: salon.name,
          description: salon.description || undefined,
          phone: salon.phone || undefined,
          contactEmail: salon.contactEmail || undefined,
          logoUrl: salon.logoUrl || undefined,
          coverImageUrl: salon.coverImageUrl || undefined,
          timezone: salon.timezone,
          address: { line1: salon.line1, city: salon.city, state: salon.state, postalCode: salon.postalCode },
          barber: {
            name: barber.name,
            phone: barber.phone || undefined,
            email: barber.email.trim(),
            password: barber.password,
            profileImageUrl: barber.profileImageUrl || undefined,
            availability: barber.availability,
          },
          services: services.map((service) => ({
            name: service.name,
            description: service.description || undefined,
            price: Number(service.price),
            estimatedDuration: Number(service.estimatedDuration),
            active: service.active,
          })),
          admin,
        }),
      });
      const createdSalon = data.salon as JsonRecord | undefined;
      if (typeof createdSalon?.id !== "string") {
        throw new Error("Salon was created, but the server returned no salon ID.");
      }
      const salonId = createdSalon.id;
      setUploadProgress(0);
      const galleryImages: Array<{ url: string; publicId: string }> = [];

      if (logoFile) {
        const uploaded = await uploadImage(salonId, "salon-logo", logoFile, setUploadProgress);
        await api(`/admin/salons/${salonId}`, {
          method: "PATCH",
          body: JSON.stringify({ logoUrl: uploaded.url, logoPublicId: uploaded.publicId }),
        });
      }
      if (coverFile) {
        const uploaded = await uploadImage(salonId, "salon-cover", coverFile, setUploadProgress);
        await api(`/admin/salons/${salonId}`, {
          method: "PATCH",
          body: JSON.stringify({ coverImageUrl: uploaded.url, coverImagePublicId: uploaded.publicId }),
        });
      }
      for (const file of galleryFiles) {
        const uploaded = await uploadImage(salonId, "salon-gallery", file, setUploadProgress);
        galleryImages.push({ url: uploaded.url, publicId: uploaded.publicId });
      }
      if (galleryImages.length > 0) {
        await api(`/admin/salons/${salonId}`, {
          method: "PATCH",
          body: JSON.stringify({
            ...(galleryImages.length > 0 ? { galleryImages } : {}),
          }),
        });
      }

      const createdBarbers = (createdSalon.barbers as JsonRecord[] | undefined) ?? [];
      if (barberFile && typeof createdBarbers[0]?.id === "string") {
        const uploadedBarber = await uploadImage(salonId, "barber-avatar", barberFile, setUploadProgress);
        await api(`/admin/salons/${salonId}/barbers/${createdBarbers[0].id}`, {
          method: "PATCH",
          body: JSON.stringify({
            profileImageUrl: uploadedBarber.url,
            profileImagePublicId: uploadedBarber.publicId,
          }),
        });
      }

      const createdServices = (createdSalon.services as JsonRecord[] | undefined) ?? [];
      for (const service of services) {
        if (!service.imageFile) continue;
        const match = createdServices.find((item) => String(item.name).toLowerCase() === service.name.trim().toLowerCase());
        if (typeof match?.id === "string") {
          const uploadedService = await uploadImage(salonId, "service", service.imageFile, setUploadProgress);
          await api(`/admin/salons/${salonId}/services/${match.id}`, {
            method: "PATCH",
            body: JSON.stringify({
              imageUrl: uploadedService.url,
              imagePublicId: uploadedService.publicId,
            }),
          });
        }
      }

      navigate(`/salons/${salonId}`);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Salon creation failed");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Shell>
      <header className="page-header"><div><p className="eyebrow">SALON NETWORK</p><h1>Create New Salon</h1></div><Link className="secondary" to="/">Cancel</Link></header>
      {error && <div className="alert error">{error}</div>}
      <form className="create-form" onSubmit={submit}>
        <FormSection title="Salon information" subtitle="Core profile, photos, and contact details">
          <div className="grid two"><Field label="Salon name" value={salon.name} required onChange={(value) => setSalon({ ...salon, name: value })} /><Field label="Phone number" value={salon.phone} onChange={(value) => setSalon({ ...salon, phone: value })} /></div>
          <Field label="Salon description" value={salon.description} textarea onChange={(value) => setSalon({ ...salon, description: value })} />
          <div className="grid two"><Field label="Email" type="email" value={salon.contactEmail} onChange={(value) => setSalon({ ...salon, contactEmail: value })} /><Field label="Timezone" value={salon.timezone} required onChange={(value) => setSalon({ ...salon, timezone: value })} /></div>
          <div className="grid two">
            <ImageUploader label="Salon logo" aspect="square" value={salon.logoUrl} onFile={(file) => setLogoFile(file)} onClear={() => setLogoFile(null)} />
            <ImageUploader label="Cover image" value={salon.coverImageUrl} onFile={(file) => setCoverFile(file)} onClear={() => setCoverFile(null)} />
          </div>
          <div className="image-uploader">
            <span className="image-uploader-label">Salon gallery photos (for 3D landing deck)</span>
            <label className="image-uploader-drop">
              <span><strong>Choose salon gallery photos</strong><small>{galleryFiles.length ? `${galleryFiles.length} photo(s) selected` : "Select multiple JPEG, PNG, WebP or AVIF images"}</small></span>
              <input
                type="file"
                multiple
                accept="image/jpeg,image/png,image/webp,image/avif"
                onChange={(event) => {
                  const files = Array.from(event.target.files ?? []);
                  if (files.length) setGalleryFiles((current) => [...current, ...files].slice(0, 12));
                }}
              />
            </label>
            {galleryFiles.length > 0 && (
              <div className="gallery-preview-grid">
                {galleryFiles.map((file, idx) => (
                  <div className="gallery-preview-chip" key={`${file.name}-${idx}`}>
                    <img src={URL.createObjectURL(file)} alt="" />
                    <button type="button" onClick={() => setGalleryFiles((curr) => curr.filter((_, i) => i !== idx))}>Remove</button>
                  </div>
                ))}
              </div>
            )}
          </div>
          <Field label="Full address" value={salon.line1} onChange={(value) => setSalon({ ...salon, line1: value })} />
          <div className="grid three"><Field label="City" value={salon.city} onChange={(value) => setSalon({ ...salon, city: value })} /><Field label="State" value={salon.state} onChange={(value) => setSalon({ ...salon, state: value })} /><Field label="Postal code" value={salon.postalCode} onChange={(value) => setSalon({ ...salon, postalCode: value })} /></div>
        </FormSection>
        <FormSection title="Initial barber" subtitle="Mandatory first barber login credentials for this salon">
          <div className="grid two"><Field label="Barber name" value={barber.name} required onChange={(value) => setBarber({ ...barber, name: value })} /><Field label="Phone number (optional)" value={barber.phone} onChange={(value) => setBarber({ ...barber, phone: value })} /></div>
          <div className="grid two"><Field label="Barber email (required)" type="email" required value={barber.email} onChange={(value) => setBarber({ ...barber, email: value })} /><Field label="Barber password (8+ characters)" type="password" required minLength={8} maxLength={128} value={barber.password} onChange={(value) => setBarber({ ...barber, password: value })} /></div>
          <div className="grid two">
            <ImageUploader label="Barber profile photo (optional)" aspect="square" value={barber.profileImageUrl} onFile={(file) => setBarberFile(file)} onClear={() => setBarberFile(null)} />
            <label className="field">Initial availability<select value={barber.availability} onChange={(event) => setBarber({ ...barber, availability: event.target.value as "AVAILABLE" | "OFFLINE" })}><option value="AVAILABLE">Available for customers</option><option value="OFFLINE">Offline</option></select></label>
          </div>
        </FormSection>
        <FormSection title="Services" subtitle="Add the services customers can select">
          {services.map((service, index) => (
            <div className="service-row" key={index}>
              <div className="grid three"><Field label="Service name" value={service.name} required onChange={(value) => updateService(index, "name", value)} /><Field label="Price" type="number" min={0} step="0.01" value={service.price} required onChange={(value) => updateService(index, "price", value)} /><Field label="Duration (minutes)" type="number" min={1} max={720} step={1} value={service.estimatedDuration} required onChange={(value) => updateService(index, "estimatedDuration", value)} /></div>
              <Field label="Description (optional)" value={service.description} onChange={(value) => updateService(index, "description", value)} />
              <ImageUploader label="Service image (optional)" value="" onFile={(file) => updateService(index, "imageFile", file)} onClear={() => updateService(index, "imageFile", null)} />
              <div className="service-actions"><label className="checkbox"><input type="checkbox" checked={service.active} onChange={(event) => updateService(index, "active", event.target.checked)} /> Active</label>{services.length > 1 && <button type="button" className="danger-link" onClick={() => setServices((current) => current.filter((_, itemIndex) => itemIndex !== index))}>Remove</button>}</div>
            </div>
          ))}
          <button type="button" className="secondary" onClick={() => setServices((current) => [...current, { name: "", description: "", price: "", estimatedDuration: "30", active: true, imageFile: null }])}>+ Add service</button>
        </FormSection>
        <FormSection title="Salon admin account" subtitle="Credentials for the salon owner">
          <div className="grid two"><Field label="Admin name" value={admin.name} required onChange={(value) => setAdmin({ ...admin, name: value })} /><Field label="Admin email" type="email" value={admin.email} required onChange={(value) => setAdmin({ ...admin, email: value })} /></div>
          <div className="grid two"><Field label="Password (at least 8 characters)" type="password" value={admin.password} required minLength={8} maxLength={128} onChange={(value) => setAdmin({ ...admin, password: value })} /><Field label="Confirm password" type="password" value={admin.confirmPassword} required minLength={8} maxLength={128} onChange={(value) => setAdmin({ ...admin, confirmPassword: value })} /></div>
        </FormSection>
        <div className="form-footer">
          {saving && Boolean(logoFile || coverFile || galleryFiles.length || barberFile || services.some((service) => service.imageFile)) && (
            <span className="cell-secondary">Uploading image… {uploadProgress}%</span>
          )}
          <button className="primary" type="submit" disabled={saving}>{saving ? "Creating salon..." : "Create Salon"}</button>
        </div>
      </form>
    </Shell>
  );
}

function FormSection({ title, subtitle, children }: { title: string; subtitle: string; children: React.ReactNode }) {
  return <section className="form-section"><div className="section-heading"><h2>{title}</h2><p>{subtitle}</p></div><div className="section-fields">{children}</div></section>;
}

function Field({ label, value, onChange, type = "text", required, textarea, min, max, minLength, maxLength, step }: { label: string; value: string; onChange: (value: string) => void; type?: string; required?: boolean; textarea?: boolean; min?: number; max?: number; minLength?: number; maxLength?: number; step?: number | string }) {
  return <label className="field">{label}{textarea ? <textarea value={value} required={required} onChange={(event) => onChange(event.target.value)} /> : <input type={type} value={value} required={required} min={min} max={max} minLength={minLength} maxLength={maxLength} step={step} onChange={(event) => onChange(event.target.value)} />}</label>;
}

function SalonDetails() {
  const { salonId } = useParams();
  const [salon, setSalon] = useState<JsonRecord | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [copied, setCopied] = useState(false);
  const [updatingBarberId, setUpdatingBarberId] = useState<string | null>(null);
  const [uploadingMedia, setUploadingMedia] = useState(false);
  const [mediaNotice, setMediaNotice] = useState("");
  const [analyticsFrom, setAnalyticsFrom] = useState("");
  const [analyticsTo, setAnalyticsTo] = useState("");
  const [analyticsResult, setAnalyticsResult] = useState<{ key: string; data: JsonRecord } | null>(null);
  const [analyticsFailure, setAnalyticsFailure] = useState<{ key: string; message: string } | null>(null);

  useEffect(() => {
    if (!salonId) return;
    let active = true;
    api(`/admin/salons/${salonId}`)
      .then((value) => {
        if (active) {
          setSalon(value.salon as JsonRecord);
          setError("");
        }
      })
      .catch((caught) => { if (active) setError(caught instanceof Error ? caught.message : "Unable to load salon details."); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [salonId]);

  const analyticsRequestKey = `${salonId ?? ""}:${analyticsFrom}:${analyticsTo}`;
  const analytics = analyticsResult?.key === analyticsRequestKey ? analyticsResult.data : null;
  const analyticsError = analyticsFailure?.key === analyticsRequestKey ? analyticsFailure.message : "";
  const analyticsLoading = !analytics && !analyticsError;

  useEffect(() => {
    if (!salonId) return;
    let active = true;
    const dateQuery = analyticsFrom && analyticsTo
      ? `?from=${encodeURIComponent(analyticsFrom)}&to=${encodeURIComponent(analyticsTo)}`
      : "";
    api(`/admin/salons/${salonId}/analytics${dateQuery}`)
      .then((value) => {
        if (active) setAnalyticsResult({ key: analyticsRequestKey, data: value.analytics as JsonRecord });
      })
      .catch((caught) => {
        if (active) {
          setAnalyticsFailure({
            key: analyticsRequestKey,
            message: caught instanceof Error ? caught.message : "Unable to load salon analytics.",
          });
        }
      });
    return () => { active = false; };
  }, [salonId, analyticsFrom, analyticsTo, analyticsRequestKey]);

  const visibleSalon = salon?.id === salonId ? salon : null;
  const profileLoading = loading || !visibleSalon;
  const qr = visibleSalon?.qr as JsonRecord | null;
  const barbers = (visibleSalon?.barbers as JsonRecord[] | undefined) ?? [];
  const gallery = (visibleSalon?.galleryImages as Array<{ url: string; publicId: string }> | undefined) ?? [];
  const analyticsRange = analytics?.range as JsonRecord | undefined;
  const selectedFrom = analyticsFrom || String(analyticsRange?.from ?? "");
  const selectedTo = analyticsTo || String(analyticsRange?.to ?? "");

  async function refreshSalon() {
    if (!salonId) return;
    const refreshed = await api(`/admin/salons/${salonId}`);
    setSalon(refreshed.salon as JsonRecord);
  }

  async function uploadSalonMedia(
    type: "salon-logo" | "salon-cover" | "salon-gallery",
    file: File,
    onProgress?: (progress: number) => void,
  ) {
    if (!salonId) return;
    setError("");
    setMediaNotice("");
    setUploadingMedia(true);
    try {
      const uploaded = await uploadImage(salonId, type, file, onProgress);
      if (type === "salon-logo") {
        await api(`/admin/salons/${salonId}`, { method: "PATCH", body: JSON.stringify({ logoUrl: uploaded.url, logoPublicId: uploaded.publicId }) });
        setMediaNotice("Salon logo uploaded and saved.");
      } else if (type === "salon-cover") {
        await api(`/admin/salons/${salonId}`, { method: "PATCH", body: JSON.stringify({ coverImageUrl: uploaded.url, coverImagePublicId: uploaded.publicId }) });
        setMediaNotice("Cover photo uploaded and saved.");
      } else {
        await api(`/admin/salons/${salonId}`, { method: "PATCH", body: JSON.stringify({ galleryImages: [...gallery, { url: uploaded.url, publicId: uploaded.publicId }] }) });
        setMediaNotice("Gallery image uploaded and saved.");
      }
      await refreshSalon();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Image upload failed");
      throw caught;
    } finally {
      setUploadingMedia(false);
    }
  }

  async function removeGalleryPhoto(index: number) {
    if (!salonId) return;
    setUploadingMedia(true);
    try {
      const next = gallery.filter((_, i) => i !== index);
      await api(`/admin/salons/${salonId}`, { method: "PATCH", body: JSON.stringify({ galleryImages: next }) });
      await refreshSalon();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to update gallery");
    } finally {
      setUploadingMedia(false);
    }
  }

  async function updateBarberAvailability(barberId: string, availability: "AVAILABLE" | "OFFLINE") {
    if (!salonId) return;
    setError("");
    setUpdatingBarberId(barberId);
    try {
      await api(`/admin/salons/${salonId}/barbers/${barberId}/availability`, {
        method: "PATCH",
        body: JSON.stringify({ availability }),
      });
      const refreshed = await api(`/admin/salons/${salonId}`);
      setSalon(refreshed.salon as JsonRecord);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to update barber availability");
    } finally {
      setUpdatingBarberId(null);
    }
  }
  async function copyUrl() {
    if (!qr) return;
    await navigator.clipboard.writeText(String(qr.customerEntryUrl));
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  }
  function downloadQr() {
    if (!qr) return;
    const link = document.createElement("a");
    link.href = String(qr.qrImageDataUrl);
    link.download = `${String(salon?.name).toLowerCase().replace(/[^a-z0-9]+/g, "-")}-qr.png`;
    link.click();
  }
  const address = formatAddress(visibleSalon?.address);
  return (
    <Shell>
      <header className="page-header"><div><p className="eyebrow">SALON DETAILS</p><h1>{String(visibleSalon?.name ?? (profileLoading ? "Loading salon" : "Salon unavailable"))}</h1></div><Link className="secondary" to="/">Back to Salons</Link></header>
      {error && <div className="alert error" role="alert">{error}</div>}
      {profileLoading && <section className="panel detail-loading">Loading salon profile…</section>}
      {visibleSalon && (
        <section className="panel analytics-panel">
          <div className="analytics-heading">
            <div><p className="eyebrow">SALON OPERATIONS</p><h2>{String(visibleSalon.name)}</h2></div>
            <div className="analytics-dates">
              <label>From <input type="date" value={selectedFrom} max={selectedTo || undefined} disabled={!analytics} onChange={(event) => {
                setAnalyticsFrom(event.target.value);
                setAnalyticsTo(analyticsTo || selectedTo);
              }} /></label>
              <label>To <input type="date" value={selectedTo} min={selectedFrom || undefined} disabled={!analytics} onChange={(event) => {
                setAnalyticsFrom(analyticsFrom || selectedFrom);
                setAnalyticsTo(event.target.value);
              }} /></label>
            </div>
          </div>
          {analyticsError && <div className="alert error" role="alert">{analyticsError}</div>}
          {analyticsLoading ? <p className="analytics-state">Loading salon analytics…</p> : analytics ? (
            <>
              <div className="analytics-cards">
                <MetricCard label="Today's visits" value={analytics.visitsToday} />
                <MetricCard label="Waiting now" value={analytics.waitingCustomers} />
                <MetricCard label="In service now" value={analytics.inServiceCustomers} />
                <MetricCard label="Completed today" value={analytics.completedVisitsToday} />
                <MetricCard label="Skipped today" value={analytics.skippedVisitsToday} />
                <MetricCard label="Staff active" value={`${Number((analytics.staffActivity as JsonRecord | undefined)?.available ?? 0) + Number((analytics.staffActivity as JsonRecord | undefined)?.busy ?? 0)} / ${Number((analytics.staffActivity as JsonRecord | undefined)?.total ?? 0)}`} />
              </div>
              <div className="analytics-value">
                <span>Completed service value today</span>
                <strong>{formatInr(analytics.completedServiceValueToday)}</strong>
                <span>{formatInr((analytics.range as JsonRecord | undefined)?.completedServiceValue)} completed service value for selected dates ({String((analytics.range as JsonRecord | undefined)?.from ?? "")} – {String((analytics.range as JsonRecord | undefined)?.to ?? "")})</span>
              </div>
              <p className="analytics-disclaimer">{String(analytics.valueDisclaimer ?? "")} Staff availability: {Number((analytics.staffActivity as JsonRecord | undefined)?.available ?? 0)} available · {Number((analytics.staffActivity as JsonRecord | undefined)?.busy ?? 0)} busy · {Number((analytics.staffActivity as JsonRecord | undefined)?.offline ?? 0)} offline.</p>
            </>
          ) : null}
        </section>
      )}
      {visibleSalon && <div className="details-grid">
        <section className="panel info-panel">
          <div className="panel-heading"><div><p className="eyebrow">PROFILE</p><h2>Salon information</h2></div><span className={`status ${String(visibleSalon.status).toLowerCase()}`}>{String(visibleSalon.status)}</span></div>
          {Boolean(visibleSalon.logoUrl) && <img className="detail-salon-logo" src={String(visibleSalon.logoUrl)} alt={`${String(visibleSalon.name)} logo`} />}
          <dl>
            <dt>Owner</dt><dd>{String(visibleSalon.ownerName ?? "Owner unavailable")}</dd>
            <dt>Address</dt><dd>{address}</dd>
            <dt>Salon email</dt><dd>{String(visibleSalon.email ?? "-")}</dd>
            <dt>Owner email</dt><dd>{String(visibleSalon.adminEmail ?? "-")}</dd>
            <dt>Phone</dt><dd>{String(visibleSalon.phone ?? "-")}</dd>
            <dt>Setup</dt><dd>{Number((visibleSalon.onboarding as JsonRecord | undefined)?.completedSteps ?? 0)}/{Number((visibleSalon.onboarding as JsonRecord | undefined)?.totalSteps ?? 4)} steps complete</dd>
          </dl>
          <h3>Salon Media &amp; Gallery</h3>
          <div className="details-media-box">
            <div className="grid two">
              <ImageUploader label="Salon logo" aspect="square" value={String(visibleSalon.logoUrl ?? "")} disabled={uploadingMedia} onFile={(file, onProgress) => uploadSalonMedia("salon-logo", file, onProgress)} />
              <ImageUploader label="Cover photo" value={String(visibleSalon.coverImageUrl ?? "")} disabled={uploadingMedia} onFile={(file, onProgress) => uploadSalonMedia("salon-cover", file, onProgress)} />
            </div>
            {mediaNotice && <p className="upload-success" role="status">{mediaNotice}</p>}
            <div className="image-uploader">
              <span className="image-uploader-label">Salon gallery photos ({gallery.length}/12)</span>
              <label className="image-uploader-drop">
                <span><strong>{uploadingMedia ? "Uploading..." : "Add gallery photo"}</strong><small>Shown in the 3D sliding deck on the customer landing page</small></span>
                <input type="file" accept="image/jpeg,image/png,image/webp,image/avif" disabled={uploadingMedia || gallery.length >= 12} onChange={(e) => { const f = e.target.files?.[0]; if (f) void uploadSalonMedia("salon-gallery", f); }} />
              </label>
              {gallery.length > 0 && (
                <div className="gallery-preview-grid">
                  {gallery.map((item, idx) => (
                    <div className="gallery-preview-chip" key={`${item.publicId}-${idx}`}>
                      <img src={item.url} alt="" />
                      <button type="button" onClick={() => void removeGalleryPhoto(idx)}>Remove</button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
          <h3>Barbers</h3>
          {barbers.map((barber) => {
            const barberId = String(barber.id);
            const availability = barber.availability === "AVAILABLE" || barber.availability === "BUSY"
              ? barber.availability
              : "OFFLINE";
            return (
              <div className="detail-row" key={barberId}>
                <strong>{String(barber.name ?? "Barber")}</strong>
                <span>
                  {String(barber.email ?? barber.phone ?? "-")} · Account {String(barber.accountStatus ?? "UNKNOWN")} · Membership {String(barber.membershipStatus ?? "UNKNOWN")}
                  <select
                    aria-label={`${String(barber.name ?? "Barber")} availability`}
                    value={availability}
                    disabled={updatingBarberId === barberId || availability === "BUSY"}
                    onChange={(event) => {
                      if (event.target.value === "AVAILABLE" || event.target.value === "OFFLINE") {
                        void updateBarberAvailability(barberId, event.target.value);
                      }
                    }}
                  >
                    <option value="AVAILABLE">Available</option>
                    <option value="BUSY" disabled>Busy</option>
                    <option value="OFFLINE">Offline</option>
                  </select>
                </span>
              </div>
            );
          })}
          <h3>Services</h3>
          {(visibleSalon.services as JsonRecord[]).map((service) => <div className="detail-row" key={String(service.id)}><strong>{String(service.name)}</strong><span>{String(service.estimatedDuration)} min · ₹{String(service.price)} · {service.active ? "Active" : "Inactive"}</span></div>)}
        </section>
        <section className="panel qr-panel">
          <p className="eyebrow">PUBLIC ENTRY QR</p><h2>Customer landing page</h2>
          {qr && <>
            <img className="qr-image" src={String(qr.qrImageDataUrl)} alt={`QR code for ${String(visibleSalon.name)}`} />
            <div className="url-box"><span>{String(qr.customerEntryUrl)}</span></div>
            <div className="qr-actions"><button className="primary" type="button" onClick={downloadQr}>Download PNG</button><button className="secondary" type="button" onClick={copyUrl}>{copied ? "Copied" : "Copy URL"}</button></div>
            <a className="text-link customer-link" href={String(qr.customerEntryUrl)} target="_blank" rel="noreferrer">View customer landing page</a>
          </>}
        </section>
      </div>}
    </Shell>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/" element={<RequireAuth><SalonDirectory /></RequireAuth>} />
        <Route path="/salons/new" element={<RequireAuth><CreateSalon /></RequireAuth>} />
        <Route path="/salons/:salonId" element={<RequireAuth><SalonDetails /></RequireAuth>} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </BrowserRouter>
  );
}
