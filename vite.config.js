import { defineConfig } from 'vite';

// Local only. GitHub Pages keeps serving the files at the repo root.
// `npm run dev` is how VITE_DATA_BACKEND and VITE_SUPABASE_* get into the page.
export default defineConfig({
  root: '.',
  appType: 'mpa',
  envPrefix: 'VITE_',
  server: { port: 5173 }
});
