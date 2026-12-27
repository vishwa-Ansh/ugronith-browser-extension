import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { copyFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  publicDir: false,
  build: {
    outDir: "dist",
    emptyOutDir: true,
    rollupOptions: {
      input: {
          popup: resolve(root, "popup.html"),
          options: resolve(root, "options.html"),
          background: resolve(root, "src/background/index.ts"),
      },
      output: {
        entryFileNames: (chunk) => chunk.name === "background" ? "background.js" : "assets/[name]-[hash].js",
      },
    },
  },
  plugins: [react(), {
    name: "copy-mv3-manifest",
    async closeBundle() { await copyFile(resolve(root, "manifest.json"), resolve(root, "dist/manifest.json")); },
  }],
});
