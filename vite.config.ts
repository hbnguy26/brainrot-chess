import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// base './' so the build works on GitHub Pages / any static host subpath
export default defineConfig({ plugins: [react()], base: './' });
