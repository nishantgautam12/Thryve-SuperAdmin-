import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { BrowserRouter, Link, Navigate, Route, Routes, useNavigate, useParams } from "react-router-dom";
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
  const signature = await api(`/salons/${salonId}/media/upload-signature`, {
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
        if (xhr.status >= 200 && xhr.status < 300) resolve({ url: String(uploaded.secure_url), publicId: String(uploaded.public_id) });
        else reject(new Error("Image upload failed"));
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
        <div className="brand-mark">T</div>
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
  async function logout() {
    try { await api("/auth/logout", { method: "POST" }); } catch { /* local logout remains safe */ }
    localStorage.removeItem("thryve_super_admin_access");
    localStorage.removeItem("thryve_super_admin_refresh");
    navigate("/login");
  }
  return (
    <div className="app-shell">
      <aside className="sidebar">
        <Link className="brand" to="/"><div className="brand-mark">T</div><div><strong>Thryve</strong><span>Super Admin</span></div></Link>
        <nav>
          <Link className="nav-item active" to="/">Overview</Link>
          <Link className="nav-item" to="/salons/new">Create salon</Link>
        </nav>
        <button className="logout" type="button" onClick={logout}>Sign out</button>
      </aside>
      <main className="content">{children}</main>
    </div>
  );
}

interface DashboardData {
  totalSalons: number;
  activeSalons: number;
  inactiveSalons: number;
  totalSalonAdmins: number;
  recentSalons: Array<JsonRecord>;
}

function Dashboard() {
  const [data, setData] = useState<DashboardData | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    api("/admin/dashboard").then((value) => setData(value as unknown as DashboardData)).catch((caught) => setError(caught.message));
  }, []);
  return (
    <Shell>
      <header className="page-header"><div><p className="eyebrow">NETWORK OVERVIEW</p><h1>Super Admin Dashboard</h1></div><Link className="primary" to="/salons/new">+ Create New Salon</Link></header>
      {error && <div className="alert error">{error}</div>}
      <section className="stats">
        <Stat label="Total salons" value={data?.totalSalons} />
        <Stat label="Active salons" value={data?.activeSalons} />
        <Stat label="Inactive salons" value={data?.inactiveSalons} />
        <Stat label="Salon admins" value={data?.totalSalonAdmins} />
      </section>
      <section className="panel">
        <div className="panel-heading"><div><p className="eyebrow">SALON NETWORK</p><h2>Recently created salons</h2></div></div>
        <div className="table-wrap">
          <table>
            <thead><tr><th>Salon</th><th>Address</th><th>Admin email</th><th>Status</th><th>Created</th><th>QR</th><th></th></tr></thead>
            <tbody>
              {data?.recentSalons.map((salon) => (
                <tr key={String(salon.id)}>
                  <td><strong>{String(salon.name)}</strong></td>
                  <td>{formatAddress(salon.address)}</td>
                  <td>{String(salon.adminEmail ?? "-")}</td>
                  <td><span className={`status ${String(salon.status).toLowerCase()}`}>{String(salon.status)}</span></td>
                  <td>{new Date(String(salon.createdAt)).toLocaleDateString()}</td>
                  <td>{salon.qrAvailable ? "Available" : "Missing"}</td>
                  <td><Link className="text-link" to={`/salons/${String(salon.id)}`}>View details</Link></td>
                </tr>
              ))}
              {!data?.recentSalons.length && <tr><td colSpan={7} className="empty">No salons created yet.</td></tr>}
            </tbody>
          </table>
        </div>
      </section>
    </Shell>
  );
}

function Stat({ label, value }: { label: string; value?: number }) {
  return <article className="stat-card"><span>{label}</span><strong>{value ?? "-"}</strong></article>;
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
  onFile: (file: File) => void;
  onClear?: () => void;
  disabled?: boolean;
  aspect?: "square" | "wide";
}) {
  const [preview, setPreview] = useState(value);
  useEffect(() => setPreview(value), [value]);
  return (
    <div className="image-uploader">
      <span className="image-uploader-label">{label}</span>
      <div className={`image-uploader-drop ${aspect === "square" ? "is-square" : ""}`}>
        <label className="image-uploader-trigger">
          {preview ? <img src={preview} alt="" /> : <span><strong>Drop image or browse</strong><small>JPEG, PNG, WebP or AVIF · 5 MB max</small></span>}
          <input
            type="file"
            accept="image/jpeg,image/png,image/webp,image/avif"
            disabled={disabled}
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (!file) return;
              setPreview(URL.createObjectURL(file));
              onFile(file);
            }}
          />
        </label>
        {preview && onClear && !disabled && (
          <button
            type="button"
            className="image-uploader-clear"
            onClick={() => {
              setPreview("");
              onClear();
            }}
          >
            Remove
          </button>
        )}
      </div>
    </div>
  );
}

function CreateSalon() {
  const navigate = useNavigate();
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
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
      let logoUrl = salon.logoUrl;
      let logoPublicId: string | undefined;
      let coverImageUrl = salon.coverImageUrl;
      let coverImagePublicId: string | undefined;
      const galleryImages: Array<{ url: string; publicId: string }> = [];

      if (logoFile) {
        const uploaded = await uploadImage(salonId, "salon-logo", logoFile);
        logoUrl = uploaded.url;
        logoPublicId = uploaded.publicId;
      }
      if (coverFile) {
        const uploaded = await uploadImage(salonId, "salon-cover", coverFile);
        coverImageUrl = uploaded.url;
        coverImagePublicId = uploaded.publicId;
      }
      for (const file of galleryFiles) {
        const uploaded = await uploadImage(salonId, "salon-gallery", file);
        galleryImages.push({ url: uploaded.url, publicId: uploaded.publicId });
      }
      if (logoUrl || coverImageUrl || galleryImages.length > 0) {
        await api(`/admin/salons/${salonId}`, {
          method: "PATCH",
          body: JSON.stringify({
            ...(logoUrl ? { logoUrl } : {}),
            ...(logoPublicId ? { logoPublicId } : {}),
            ...(coverImageUrl ? { coverImageUrl } : {}),
            ...(coverImagePublicId ? { coverImagePublicId } : {}),
            ...(galleryImages.length > 0 ? { galleryImages } : {}),
          }),
        });
      }

      const createdBarbers = (createdSalon.barbers as JsonRecord[] | undefined) ?? [];
      if (barberFile && typeof createdBarbers[0]?.id === "string") {
        const uploadedBarber = await uploadImage(salonId, "barber-avatar", barberFile);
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
          const uploadedService = await uploadImage(salonId, "service", service.imageFile);
          await api(`/salons/${salonId}/services/${match.id}`, {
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
        <div className="form-footer"><button className="primary" type="submit" disabled={saving}>{saving ? "Creating salon..." : "Create Salon"}</button></div>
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
  const [copied, setCopied] = useState(false);
  const [updatingBarberId, setUpdatingBarberId] = useState<string | null>(null);
  const [uploadingMedia, setUploadingMedia] = useState(false);
  useEffect(() => {
    if (salonId) api(`/admin/salons/${salonId}`).then((value) => setSalon(value.salon as JsonRecord)).catch((caught) => setError(caught.message));
  }, [salonId]);
  const qr = salon?.qr as JsonRecord | null;
  const barbers = (salon?.barbers as JsonRecord[] | undefined) ?? [];
  const gallery = (salon?.galleryImages as Array<{ url: string; publicId: string }> | undefined) ?? [];

  async function refreshSalon() {
    if (!salonId) return;
    const refreshed = await api(`/admin/salons/${salonId}`);
    setSalon(refreshed.salon as JsonRecord);
  }

  async function uploadSalonMedia(type: "salon-logo" | "salon-cover" | "salon-gallery", file: File) {
    if (!salonId) return;
    setError("");
    setUploadingMedia(true);
    try {
      const uploaded = await uploadImage(salonId, type, file);
      if (type === "salon-logo") {
        await api(`/admin/salons/${salonId}`, { method: "PATCH", body: JSON.stringify({ logoUrl: uploaded.url, logoPublicId: uploaded.publicId }) });
      } else if (type === "salon-cover") {
        await api(`/admin/salons/${salonId}`, { method: "PATCH", body: JSON.stringify({ coverImageUrl: uploaded.url, coverImagePublicId: uploaded.publicId }) });
      } else {
        await api(`/admin/salons/${salonId}`, { method: "PATCH", body: JSON.stringify({ galleryImages: [...gallery, { url: uploaded.url, publicId: uploaded.publicId }] }) });
      }
      await refreshSalon();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Image upload failed");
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
  const address = formatAddress(salon?.address);
  return (
    <Shell>
      <header className="page-header"><div><p className="eyebrow">SALON DETAILS</p><h1>{String(salon?.name ?? "Loading salon")}</h1></div><Link className="secondary" to="/">Back to overview</Link></header>
      {error && <div className="alert error">{error}</div>}
      {salon && <div className="details-grid">
        <section className="panel info-panel">
          <div className="panel-heading"><div><p className="eyebrow">PROFILE</p><h2>Salon information</h2></div><span className={`status ${String(salon.status).toLowerCase()}`}>{String(salon.status)}</span></div>
          <dl><dt>Address</dt><dd>{address}</dd><dt>Admin email</dt><dd>{String(salon.adminEmail ?? "-")}</dd><dt>Phone</dt><dd>{String(salon.phone ?? "-")}</dd></dl>
          <h3>Salon Media &amp; Gallery</h3>
          <div className="details-media-box">
            <div className="grid two">
              <ImageUploader label="Salon logo" aspect="square" value={String(salon.logoUrl ?? "")} disabled={uploadingMedia} onFile={(file) => void uploadSalonMedia("salon-logo", file)} />
              <ImageUploader label="Cover photo" value={String(salon.coverImageUrl ?? "")} disabled={uploadingMedia} onFile={(file) => void uploadSalonMedia("salon-cover", file)} />
            </div>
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
          {(salon.services as JsonRecord[]).map((service) => <div className="detail-row" key={String(service.id)}><strong>{String(service.name)}</strong><span>{String(service.estimatedDuration)} min · ₹{String(service.price)} · {service.active ? "Active" : "Inactive"}</span></div>)}
        </section>
        <section className="panel qr-panel">
          <p className="eyebrow">PUBLIC ENTRY QR</p><h2>Customer landing page</h2>
          {qr && <>
            <img className="qr-image" src={String(qr.qrImageDataUrl)} alt={`QR code for ${String(salon.name)}`} />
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
        <Route path="/" element={<RequireAuth><Dashboard /></RequireAuth>} />
        <Route path="/salons/new" element={<RequireAuth><CreateSalon /></RequireAuth>} />
        <Route path="/salons/:salonId" element={<RequireAuth><SalonDetails /></RequireAuth>} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </BrowserRouter>
  );
}
