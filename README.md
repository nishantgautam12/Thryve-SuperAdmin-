# Thryve Super Admin

Standalone Super Admin portal for the existing Thryve backend.

```powershell
Copy-Item .env.example .env
npm install
npm run dev
```

Set `VITE_API_BASE_URL` to the existing backend `/api/v1` URL. Do not put Super Admin credentials in frontend environment variables.

The home page is the salon directory. Open a salon to view its profile, staff, services, setup status, and salon-scoped operational analytics; date filters apply to the selected salon only.

Salon image uploads use server-generated Cloudinary signatures. Configure `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, and `CLOUDINARY_API_SECRET` in the backend environment only. Never add the API secret to this frontend's `VITE_` variables.
