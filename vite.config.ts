import { defineConfig } from "vite";
import tailwindcss from "@tailwindcss/vite";
export default defineConfig({
  plugins: [tailwindcss()],
  server: {
    strictPort: true,
    watch: { ignored: ["**/.local/**", "**/src-tauri/**"] },
  },
  build: { target: "es2022" },
});
