import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    strictPort: true,
    // En WSL con el proyecto en /mnt/c los eventos de archivos no llegan; se usa sondeo.
    watch: process.cwd().startsWith("/mnt/") ? { usePolling: true, interval: 300 } : undefined
  },
  preview: {
    port: 5173,
    strictPort: true
  },
  build: {
    sourcemap: false,
    chunkSizeWarningLimit: 900,
    rollupOptions: {
      output: {
        manualChunks: {
          react: ["react", "react-dom", "react-router-dom"],
          charts: ["recharts"],
          query: ["@tanstack/react-query", "zod"]
        }
      }
    }
  },
  test: {
    environment: "node",
    include: ["src/**/*.test.js"]
  }
});
