/**
 * Copyright 2026 Veyra
 * SPDX-License-Identifier: Apache-2.0
 */

import type { Metadata } from "next";
import { NovaClient } from "./nova-client";

export const metadata: Metadata = {
  title: "Nova, your monitoring agent on Arc",
  description: "Your personal monitoring agent on Arc that watches sources daily and asks before spending.",
};

export default function NovaPage() {
  return <NovaClient />;
}
