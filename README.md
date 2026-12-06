# Thryve Super Admin

Standalone Super Admin portal for the existing Thryve backend.

```powershell
Copy-Item .env.example .env
npm install
npm run dev
```

Set `VITE_API_BASE_URL` to the existing backend `/api/v1` URL. Do not put Super Admin credentials in frontend environment variables.
