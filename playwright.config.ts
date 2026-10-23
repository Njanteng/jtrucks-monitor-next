import { defineConfig } from "@playwright/test";

// Nécessite un build préalable (npm test s'en charge).
export default defineConfig({
  testDir: "./tests",
  timeout: 30_000,
  workers: 1,
  reporter: [["list"]],
  use: { baseURL: "http://localhost:3200" },
  webServer: [
    { command: "node tests/mock-formsolution.mjs", port: 9444, reuseExistingServer: false },
    {
      command: "npx next start -p 3200",
      port: 3200,
      reuseExistingServer: false,
      env: { FORMSOLUTION_HOST: "localhost:9444", FORMSOLUTION_PROTOCOL: "http" },
    },
  ],
});
