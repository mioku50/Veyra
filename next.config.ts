/**
 * Copyright 2026 Veyra
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 *
 * SPDX-License-Identifier: Apache-2.0
 */

import type { NextConfig } from "next";

/* The browser test suites drive the dev server over 127.0.0.1, which Next treats
   as a cross-origin request and answers with 403 for every asset -- the page
   renders its server markup, never hydrates, and the suites time out waiting
   for a client-rendered heading. That looks exactly like a broken page and is
   not one, so the origin is allowed here rather than being rediscovered from
   console noise every time someone runs them. Development only. */
const nextConfig: NextConfig = {
  allowedDevOrigins: ["127.0.0.1", "localhost"],
  poweredByHeader: false,
  /* Next 16.3 caches Turbopack's work for `next build` in .next/cache, and
     Vercel restores that directory before every build. Twice the deployed
     build has compiled new pages against the OLD app/globals.css from that
     cache: on 2026-09-13 (2f312d8), and on 2026-12-01, when the Instrument
     stylesheet added through @import never shipped. Every cold build had it:
     CI, the release gate and local clones. So production builds cold too,
     the same way the release gate verifies it. */
  experimental: {
    turbopackFileSystemCacheForBuild: false,
  },
  async redirects() {
    return [
      {
        source: "/openapi/agent-commerce-v1.json",
        destination: "/openapi/veyra-agent-api-v1.json",
        permanent: true,
      },
    ];
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          {
            key: "Content-Security-Policy",
            value: "frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'",
          },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
        ],
      },
    ];
  },
};

export default nextConfig;
